import {
  ColliderLayer, engine, Material, MeshCollider, MeshRenderer, Name, Transform, VisibilityComponent
} from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { showVisual, visual as glbVisual } from './modelVisuals'
import { eyeVisualHull } from './eyeVisualBounds'
import { coliseumFloorWallDistance } from './coliseumCollision'
import { PLAYER, PLAYER_MOVEMENT } from './config'
import { COLISEUM_POSITION } from './phase2Coliseum'
import { createPhase2Barriers } from './phase2Barriers'
import type { HealPlayer } from './healFeedback'

export const eyeRadius = 2.65
// Fit the visual inside the existing gameplay radius for every roll angle.
const hullScale = eyeRadius / Math.max(...eyeVisualHull.map(([x, y, z]) => Math.hypot(x, y, z)))
export const roundCount = 4
export const segmentHp = 100
export const auraRadius = 5.5
export const pursuitSpeed = 2.2
const pursuitStopDistance = 5
const auraDps = 15
const roundHealFraction = .5
const victoryHeal = 35
const roundRespite = 2
const roundWarmup = 2

type RoundPhase = 'inactive' | 'returning' | 'respite' | 'warmup' | 'combat'
const rollRadius = 20.5
const epsilon = 1e-8
const eyeCenter = Vector3.add(COLISEUM_POSITION, Vector3.create(0, eyeRadius, 0))
const degrees = 180 / Math.PI
export const examWeapons = {
  laser: { title: 'LASER', hint: 'Shield weak to laser [1]', damage: 52, cooldown: .6, color: '#42DCFF' },
  mine: { title: 'MINE', hint: 'Shield weak to mine [2]', damage: 25, cooldown: 1.75, color: '#39FF8B' },
  mortar: { title: 'MORTAR', hint: 'Shield weak to mortar [3]', damage: 30, cooldown: 3.3, color: '#FF963A' }
} as const
export type ExamWeapon = keyof typeof examWeapons
const vulnerabilities: readonly (ExamWeapon | undefined)[] = [undefined, 'laser', 'mine', 'mortar']
const visualClearance = eyeRadius + 0.16

function flatBetween(target: Vector3, from: Vector3): Vector3 {
  return Vector3.create(target.x - from.x, 0, target.z - from.z)
}

function rollDistance(start: Vector3, direction: Vector3): number {
  const offset = flatBetween(start, eyeCenter)
  const along = Vector3.dot(offset, direction)
  const toBoundary = -along + Math.sqrt(Math.max(0, along * along + rollRadius ** 2 - Vector3.lengthSquared(offset)))
  return Math.min(Math.max(0, toBoundary), coliseumFloorWallDistance(offset, direction, visualClearance))
}

export function coliseumWallDistance(start: Vector3, direction: Vector3, clearance = 0): number {
  return coliseumFloorWallDistance(flatBetween(start, eyeCenter), direction, clearance)
}

// Return the fraction of the frame spent within the contact circle, including fast crossings.
function contactWindow(eyeFrom: Vector3, eyeTo: Vector3, playerFrom: Vector3, playerTo: Vector3) {
  const from = flatBetween(eyeFrom, playerFrom)
  const to = flatBetween(eyeTo, playerTo)
  const delta = Vector3.subtract(to, from)
  const a = Vector3.lengthSquared(delta)
  const b = Vector3.dot(from, delta)
  const c = Vector3.lengthSquared(from) - auraRadius ** 2
  if (a <= epsilon) return c <= 0 ? [0, 1] : undefined
  const discriminant = b * b - a * c
  if (discriminant <= 0) return
  const root = Math.sqrt(discriminant)
  const start = Math.max(0, (-b - root) / a)
  const end = Math.min(1, (-b + root) / a)
  if (start < end) return [start, end]
}

export function createPhase2Boss(healPlayer: HealPlayer,
  recordDamage?: (amount: number, died: boolean) => void) {
  const root = engine.addEntity()
  Name.create(root, { value: 'Phase2_Eye' })
  Transform.create(root, { position: eyeCenter, rotation: Quaternion.Identity(), scale: Vector3.One() })

  const visual = engine.addEntity()
  Transform.create(visual, { parent: root, scale: Vector3.One() })
  const shell = glbVisual('Phase2_Eye_Hull', 'phase2BossHull', Vector3.Zero(), {
    parent: visual, scale: Vector3.create(hullScale, hullScale, hullScale), visible: false
  })

  const body = engine.addEntity()
  Name.create(body, { value: 'Phase2_Eye_Collider' })
  Transform.create(body, { parent: root, scale: Vector3.create(2 * eyeRadius, 2 * eyeRadius, 2 * eyeRadius) })
  const hurtbox = engine.addEntity()
  Name.create(hurtbox, { value: 'Phase2_Eye_Hurtbox' })
  Transform.create(hurtbox, { parent: root, position: Vector3.Zero(), scale: Vector3.create(3.6, 3.6, 3.6) })
  const barriers = createPhase2Barriers(root, eyeRadius)

  const aura = engine.addEntity()
  Name.create(aura, { value: 'Phase2_Eye_Aura' })
  Transform.create(aura, { position: Vector3.add(COLISEUM_POSITION, Vector3.create(0, .05, 0)), scale: Vector3.One() })
  const rim = Array.from({ length: 48 }, (_, i) => {
    const angle = (i + .5) * Math.PI / 24
    const radius = auraRadius * Math.cos(Math.PI / 48)
    const entity = engine.addEntity()
    Transform.create(entity, {
      parent: aura, position: Vector3.create(radius * Math.sin(angle), 0, radius * Math.cos(angle)),
      rotation: Quaternion.fromEulerDegrees(0, angle * degrees, 0),
      scale: Vector3.create(2 * auraRadius * Math.sin(Math.PI / 48) + .025, .025, .12)
    })
    MeshRenderer.setBox(entity)
    Material.setPbrMaterial(entity, {
      albedoColor: Color4.create(1, .13, .10, 1), emissiveColor: Color3.fromHexString('#FF211A'),
      emissiveIntensity: 3, castShadows: false
    })
    VisibilityComponent.create(entity, { visible: false })
    return entity
  })

  let active = false
  let hp = PLAYER.maxHp
  let bossHp = roundCount * segmentHp
  let hintLeft = 0
  let phase: RoundPhase = 'inactive'
  let phaseLeft = 0
  let rollAngle = 0
  let previousPlayer: Vector3 | undefined
  const remaining = () => Math.ceil(bossHp / segmentHp)
  const round = () => Math.min(roundCount, roundCount + 1 - remaining())
  const running = () => hp > 0 && bossHp > 0
  const canStartPattern = () => phase === 'warmup' || phase === 'combat'

  function showRim(visible: boolean): void {
    for (const entity of rim) VisibilityComponent.getMutable(entity).visible = visible
  }

  function syncColliders(): void {
    const present = active && running()
    showVisual(shell, present)
    if (present) {
      MeshCollider.setSphere(body, ColliderLayer.CL_PHYSICS)
      MeshCollider.setSphere(hurtbox, ColliderLayer.CL_POINTER)
    } else {
      MeshCollider.deleteFrom(body)
      MeshCollider.deleteFrom(hurtbox)
    }
    barriers.setActive(present ? vulnerabilities[round() - 1] : undefined)
  }

  function blocked(weapon: ExamWeapon): void {
    barriers.ricochet()
    const required = vulnerabilities[round() - 1]
    if (required && weapon !== required) hintLeft = 1.8
  }

  function floorOffset(rotation: Quaternion): number {
    const up = Vector3.rotate(Vector3.Up(), Quaternion.create(-rotation.x, -rotation.y, -rotation.z, rotation.w))
    let reach = 0
    for (const [x, y, z] of eyeVisualHull) {
      reach = Math.max(reach, -(x * up.x + y * up.y + z * up.z))
    }
    return reach * hullScale - eyeRadius
  }

  function orient(rotation: Quaternion, offset = floorOffset(rotation)): void {
    const transform = Transform.getMutable(visual)
    transform.rotation = rotation
    transform.position = Vector3.create(0, offset, 0)
  }

  function reset(playerHp = PLAYER.maxHp): void {
    hp = playerHp
    bossHp = roundCount * segmentHp
    hintLeft = 0
    phase = active ? 'warmup' : 'inactive'
    phaseLeft = active ? roundWarmup : 0
    previousPlayer = undefined
    rollAngle = 0
    Transform.getMutable(root).position = eyeCenter
    orient(Quaternion.Identity())
    showRim(active)
    syncColliders()
  }

  function restart(): void {
    reset(healPlayer(hp, PLAYER.maxHp))
  }

  function endFight(): void {
    phase = 'inactive'
    phaseLeft = 0
    showRim(false)
    syncColliders()
  }

  function takeDamage(damage: number): void {
    if (!running()) return
    const oldHp = hp
    hp = Math.max(0, oldHp - damage)
    if (hp < oldHp) recordDamage?.(oldHp - hp, hp === 0)
    if (!running()) endFight()
  }

  function hit(weapon: ExamWeapon, damage: number = examWeapons[weapon].damage): boolean {
    if (phase !== 'combat') return false
    const required = vulnerabilities[round() - 1]
    if (required && weapon !== required) {
      blocked(weapon)
      return false
    }
    const floor = (remaining() - 1) * segmentHp
    const oldBossHp = bossHp
    bossHp = Math.max(floor, bossHp - damage)
    if (bossHp === floor) {
      hintLeft = 0
      hp = healPlayer(hp, hp + (bossHp > 0 ? PLAYER.maxHp * roundHealFraction : victoryHeal))
      if (bossHp === 0) endFight()
      else {
        phase = 'returning'
        syncColliders()
      }
    }
    return bossHp < oldBossHp
  }

  function roll(from: Vector3, direction: Vector3, travel: number): void {
    if (travel <= 0) return
    Transform.getMutable(root).position = Vector3.add(from, Vector3.scale(direction, travel))
    rollAngle = (rollAngle + travel / eyeRadius * degrees) % 360
  }

  function facePlayer(player: Vector3): void {
    const center = Transform.get(root).position
    const offset = Vector3.subtract(Vector3.add(player, Vector3.create(0, 1.3, 0)), center)
    const horizontal = Math.hypot(offset.x, offset.z)
    if (horizontal <= epsilon) return
    // Roll about the optical axis so the armored hull moves without turning its pupil away.
    const roll = Quaternion.fromAngleAxis(rollAngle, Vector3.Forward())
    const yaw = Math.atan2(offset.x, offset.z) * degrees
    let ground = 0
    let rotation = Quaternion.Identity()
    // The floor support shifts the visual pivot. Solve pitch from that pivot.
    for (let i = 0; i < 4; i++) {
      const pitch = -Math.atan2(offset.y - ground, horizontal) * degrees
      rotation = Quaternion.multiply(Quaternion.fromEulerDegrees(pitch, yaw, 0), roll)
      ground = floorOffset(rotation)
    }
    orient(rotation, ground)
  }

  function update(dt: number, player: Vector3 | undefined): number {
    if (!player) {
      if (active) {
        active = false
        reset()
      }
      return 0
    }
    if (!active) {
      active = true
      reset()
    }
    if (!running()) return 0
    hintLeft = Math.max(0, hintLeft - dt)
    const prior = previousPlayer &&
      Vector3.length(flatBetween(previousPlayer, player)) <= PLAYER_MOVEMENT.runSpeed * dt + .1
      ? previousPlayer : player
    previousPlayer = player

    let left = dt
    let holdTurrets = 0
    while (left > epsilon && running()) {
      const from = Transform.get(root).position
      const before = Vector3.lerp(prior, player, 1 - left / dt)
      let slice = left
      if (phase === 'returning') {
        const offset = flatBetween(eyeCenter, from)
        const distance = Vector3.length(offset)
        slice = Math.min(left, distance / pursuitSpeed)
        if (distance > epsilon) roll(from, Vector3.scale(offset, 1 / distance), slice * pursuitSpeed)
        holdTurrets += slice
        if (slice * pursuitSpeed + epsilon >= distance) {
          Transform.getMutable(root).position = eyeCenter
          phase = 'respite'
          phaseLeft = roundRespite
        }
      } else if (phase === 'respite' || phase === 'warmup') {
        slice = Math.min(left, phaseLeft)
        if (phase === 'respite') holdTurrets += slice
        phaseLeft -= slice
        if (phaseLeft <= epsilon) {
          // Warmup is reserved for entry and restart. A round respite leads straight to combat.
          phase = 'combat'
          phaseLeft = 0
        }
      } else {
        const offset = flatBetween(player, from)
        const distance = Vector3.length(offset)
        if (distance > pursuitStopDistance) {
          const direction = Vector3.scale(offset, 1 / distance)
          roll(from, direction, Math.min(distance - pursuitStopDistance, slice * pursuitSpeed, rollDistance(from, direction)))
        }
      }

      left -= slice
      const to = Transform.get(root).position
      const after = Vector3.lerp(prior, player, 1 - left / dt)
      const contact = contactWindow(from, to, before, after)
      if (contact) takeDamage(auraDps * slice * (contact[1] - contact[0]))
    }

    if (running()) {
      facePlayer(player)
      barriers.update(dt)
    }
    const to = Transform.get(root).position
    Transform.getMutable(aura).position = Vector3.create(to.x, COLISEUM_POSITION.y + .05, to.z)
    return holdTurrets
  }

  function status() {
    const required = vulnerabilities[round() - 1]
    return {
      hp, bossHp, round: round(), remaining: remaining(), required, phase, phaseLeft,
      hint: hintLeft > 0 && required ? examWeapons[required].hint : undefined,
      outcome: bossHp === 0 ? 'victory' as const : hp === 0 ? 'defeat' as const : undefined
    }
  }

  const center = () => Transform.get(root).position
  const traceBarrier = (from: Vector3, to: Vector3) =>
    barriers.trace(center(), from, to)
  return { update, restart, takeDamage, hit, blocked, running, status, center, traceBarrier, canStartPattern }
}

export type Phase2BossStatus = ReturnType<ReturnType<typeof createPhase2Boss>['status']>
