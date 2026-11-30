import { Vector3 } from '@dcl/sdk/math'
import { createMineAttack } from './bossMines'
import type { GroundFlash } from './bossGround'
import { BOSS_ATTACKS } from './config'
import { coliseumWallDistance, eyeRadius } from './phase2Boss'
import { COLISEUM_POSITION } from './phase2Coliseum'
import { contactFraction, flat } from './phase2MineGeometry'

const eyeLaneRadius = eyeRadius + 1.5
const eyeBodyClearance = eyeRadius + BOSS_ATTACKS.mines.meshRadius
const epsilon = 1e-8

function dropPoint(source: Vector3) {
  const outward = Vector3.normalize(flat(Vector3.subtract(source, COLISEUM_POSITION)))
  return { outlet: Vector3.subtract(source, Vector3.scale(outward, 1.9)), right: Vector3.cross(Vector3.Up(), outward) }
}

function crossesCircle(from: Vector3, to: Vector3, center: Vector3, radius: number): boolean {
  const offset = flat(Vector3.subtract(from, center))
  const travel = flat(Vector3.subtract(to, from))
  const lengthSquared = Vector3.lengthSquared(travel)
  const fraction = lengthSquared > epsilon ? Math.max(0, Math.min(1, -Vector3.dot(offset, travel) / lengthSquared)) : 0
  return Vector3.lengthSquared(Vector3.add(offset, Vector3.scale(travel, fraction))) <= radius ** 2
}

export function clearMineLane(source: Vector3, player: Vector3, eye: Vector3): boolean {
  if (crossesCircle(source, player, eye, eyeLaneRadius)) return false
  const { outlet, right } = dropPoint(source)
  return [-.65, .65].every(side => !crossesCircle(Vector3.add(outlet, Vector3.scale(right, side)), player, eye, eyeLaneRadius))
}

function avoidEye(center: () => Vector3) {
  let side: -1 | 1 | undefined
  return {
    aim(at: Vector3, target: Vector3): Vector3 {
      const eye = center()
      const offset = flat(Vector3.subtract(at, eye))
      const distance = Vector3.length(offset)
      const towardTarget = flat(Vector3.subtract(target, at))
      if (distance <= epsilon || Vector3.lengthSquared(towardTarget) <= epsilon) return target
      const outward = Vector3.scale(offset, 1 / distance)
      const radius = Math.min(eyeLaneRadius, Math.max(eyeBodyClearance + .1, Vector3.length(flat(Vector3.subtract(target, eye)))))
      if (!crossesCircle(at, target, eye, radius) || Vector3.dot(outward, towardTarget) > 0) {
        side = undefined
        return target
      }

      const tangent = Vector3.cross(Vector3.Up(), outward)
      side ??= Vector3.dot(towardTarget, tangent) < 0 ? -1 : 1
      // Approach a tangent to the buffer, then follow it until the path opens again.
      const lateral = Math.min(1, radius / distance)
      const radial = distance > radius ? -Math.sqrt(1 - lateral ** 2) : Math.min(1, (radius - distance) / radius)
      return Vector3.add(at, Vector3.add(Vector3.scale(outward, radial), Vector3.scale(tangent, side * lateral)))
    },
    limitTravel(at: Vector3, dx: number, dz: number, travel: number): number {
      const offset = flat(Vector3.subtract(at, center()))
      const direction = Vector3.create(dx, 0, dz)
      if (travel <= 0 || Vector3.dot(offset, direction) >= 0) return travel
      // A bounded steering turn may still point inward for one step.
      const impact = contactFraction(offset, Vector3.scale(direction, travel), eyeBodyClearance)
      return travel * Math.min(1, impact)
    }
  }
}

export function createPhase2EnemyMines(target: {
  center(): Vector3
  running(): boolean
  takeDamage(damage: number): void
  blocksFrom(source: Vector3): boolean
}, flash: GroundFlash) {
  const mines = createMineAttack({
    ...target, flash, floor: COLISEUM_POSITION.y, prefix: 'Phase2_Enemy',
    createAvoidance: () => avoidEye(target.center),
    distanceToWall: (at, dx, dz) => Math.max(0,
      coliseumWallDistance(at, Vector3.create(dx, 0, dz), BOSS_ATTACKS.mines.meshRadius))
  })

  return {
    ...mines,
    launch(source: Vector3, now: number) {
      const { outlet, right } = dropPoint(source)
      mines.spawn(outlet, right, now)
    }
  }
}
