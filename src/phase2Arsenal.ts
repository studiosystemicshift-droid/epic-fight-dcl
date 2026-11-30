import {
  ColliderLayer, engine, Entity, GltfNodeModifiers, InputAction, inputSystem, PointerEventType, Transform,
  VisibilityComponent
} from '@dcl/sdk/ecs'
import { Quaternion, Vector3 } from '@dcl/sdk/math'
import { gameAudio } from './audio'
import { model } from './arena'
import { createGroundFlashes, groundDisk } from './bossGround'
import type { RecordShot } from './combatStats'
import { DRAFT_WEAPONS, PLAYER } from './config'
import {
  examWeapons, eyeRadius, type createPhase2Boss, type ExamWeapon
} from './phase2Boss'
import { COLISEUM_POSITION } from './phase2Coliseum'
import { traceColiseum } from './coliseumCollision'
import { contactFraction, flat } from './phase2MineGeometry'
import { createPlayerLaser } from './playerLaser'
import { createMineGuide } from './playerMineGuide'
import { createMortarSight, mortarBlastRadius, MortarPlan, mortarPosition, mortarSurfaceRotation } from './playerMortar'
import {
  beamRotation, createPlayerMineVisual, mineProbeHeight, mineSpawnClearance, mineSpawnOffset, mineSpeed,
  mineWindUp, playerMineWindupScale
} from './playerShots'

export const phase2WeaponBindings = [
  [InputAction.IA_ACTION_3, 'laser', '1'],
  [InputAction.IA_ACTION_4, 'mine', '2'],
  [InputAction.IA_ACTION_5, 'mortar', '3']
] as const
const floor = COLISEUM_POSITION.y
const range = PLAYER.shoot.range
const mineBlastRadius = 1.2
const mineFuseSampleDistance = .2
const prefix = 'Phase2_Player'
const laserTickDamage = examWeapons.laser.damage * DRAFT_WEAPONS.laser.tickInterval / DRAFT_WEAPONS.laser.duration
const bodyId = 1
const barrierId = 2
const pressed = (action: InputAction) => inputSystem.isTriggered(action, PointerEventType.PET_DOWN)

type ArsenalTarget = Pick<ReturnType<typeof createPhase2Boss>, 'center' | 'hit' | 'blocked' | 'traceBarrier' | 'running'>

interface Mine {
  entity: Entity
  trail: Entity
  start: Vector3
  direction: Vector3
  placedAt: number
  distance: number
  arming: boolean
  markHit: () => void
}

export function createPhase2Arsenal({ center: eye, hit, blocked, traceBarrier, running }: ArsenalTarget, recordShot: RecordShot) {
  const flashes = createGroundFlashes(floor)
  const mines = new Set<Mine>()
  const mortars = new Map<Entity, { plan: MortarPlan; started: number; markHit: () => void }>()
  const mortarFlashes = new Map<Entity, number>()
  const wallBuffers = new Set<number>()
  const ready = { mine: 0, mortar: 0 }
  let weapon: ExamWeapon = 'laser'
  let now = 0

  function firstHit(gun: 'laser' | 'mine', from: Vector3, to: Vector3) {
    const delta = Vector3.subtract(to, from)
    const offset = Vector3.subtract(from, eye())
    const body = contactFraction(gun === 'mine' ? flat(offset) : offset, delta, eyeRadius)
    const barrier = traceBarrier(from, to)
    const wall = traceColiseum(Vector3.subtract(from, COLISEUM_POSITION),
      Vector3.subtract(to, COLISEUM_POSITION))?.fraction ?? Infinity
    const fraction = Math.min(body, barrier, wall)
    const entityId = fraction > 1 || wall < Math.min(body, barrier) ? undefined : barrier <= body ? barrierId : bodyId
    return { fraction, entityId }
  }

  function blastSurface(at: Vector3, radius: number): Vector3 | undefined {
    const toEye = Vector3.subtract(eye(), at)
    const distance = Vector3.length(toEye)
    const gap = distance - eyeRadius
    if (gap <= 0) return at
    if (gap <= radius + 1e-8) return Vector3.add(at, Vector3.scale(toEye, gap / distance))
  }

  function mineFuse(from: Vector3, to: Vector3, end: number): number | undefined {
    const delta = Vector3.subtract(to, from)
    const entry = contactFraction(Vector3.subtract(from, eye()), delta, eyeRadius + mineBlastRadius)
    if (entry > end) return
    // An occluded proximity entry must not consume a mine that is still approaching an opening.
    const step = mineFuseSampleDistance / Vector3.length(delta)
    for (let fraction = entry; ; fraction = Math.min(end, fraction + step)) {
      const at = Vector3.lerp(from, to, fraction)
      const surface = blastSurface(at, mineBlastRadius)
      if (surface && traceBarrier(at, surface) > 1) return fraction
      if (fraction >= end) return
    }
  }

  const laser = createPlayerLaser(wallBuffers, (id, _from, _at, markHit) => {
    if (id === barrierId) blocked('laser')
    else if (id === bodyId && hit('laser', laserTickDamage)) markHit?.()
    return running()
  }, {
    prefix, cooldown: examWeapons.laser.cooldown,
    trace(origin, direction, limit) {
      const result = firstHit('laser', origin, Vector3.add(origin, Vector3.scale(direction, limit)))
      return { distance: Math.min(1, result.fraction) * limit, hit: result.fraction <= 1, entityId: result.entityId }
    }
  }, undefined, recordShot)

  const guide = createMineGuide(wallBuffers, {
    prefix, height: floor + .12,
    measure(origin, direction, limit) {
      const end = Vector3.add(origin, Vector3.scale(direction, limit))
      const stop = Math.min(1, firstHit('mine', origin, end).fraction)
      return (mineFuse(origin, end, stop) ?? stop) * limit
    }
  })

  const sight = createMortarSight(wallBuffers, {
    prefix, ground: floor,
    previewTrace(from, to) {
      const fraction = traceBarrier(from, to)
      if (fraction <= 1) return { fraction, normal: Vector3.Up() }
    },
    trace(from, to) {
      return traceColiseum(Vector3.subtract(from, COLISEUM_POSITION), Vector3.subtract(to, COLISEUM_POSITION))
    }
  })

  function clearMines(): void {
    for (const { entity, trail } of mines) {
      engine.removeEntity(entity)
      engine.removeEntity(trail)
    }
    mines.clear()
    guide.clear()
  }

  function clear(): void {
    clearMines()
    laser.reset()
    sight.cancel()
    for (const entity of mortars.keys()) engine.removeEntity(entity)
    for (const entity of mortarFlashes.keys()) engine.removeEntity(entity)
    mortars.clear()
    mortarFlashes.clear()
    flashes.clear()
  }

  function reset(): void {
    clear()
    weapon = 'laser'
    now = ready.mine = ready.mortar = 0
  }

  function advanceMines(): void {
    for (const mine of mines) {
      const elapsed = now - mine.placedAt - mineWindUp
      const transform = Transform.getMutable(mine.entity)
      if (elapsed < -1e-9) {
        transform.scale = playerMineWindupScale(1 + elapsed / mineWindUp)
        continue
      }
      if (mine.arming) {
        mine.arming = false
        transform.scale = Vector3.One()
        GltfNodeModifiers.deleteFrom(mine.entity)
      }
      const travel = Math.min(range, Math.max(0, elapsed) * mineSpeed)
      if (travel <= mine.distance) continue
      const from = Vector3.add(mine.start, Vector3.scale(mine.direction, mine.distance))
      const to = Vector3.add(mine.start, Vector3.scale(mine.direction, travel))
      const contact = firstHit('mine', from, to)
      const stop = Math.min(1, contact.fraction)
      const proximity = mineFuse(from, to, stop)
      if (proximity !== undefined || contact.fraction <= 1 || travel >= range) {
        const at = Vector3.lerp(from, to, proximity ?? stop)
        gameAudio.play('explosion')
        flashes.flash(prefix + '_Mine_Blast', at, mineBlastRadius, now, .25)
        engine.removeEntity(mine.entity)
        engine.removeEntity(mine.trail)
        mines.delete(mine)
        if (proximity !== undefined || contact.entityId === bodyId) {
          if (hit('mine')) mine.markHit()
        } else if (contact.entityId === barrierId) blocked('mine')
        continue
      }
      transform.position = Vector3.create(to.x, floor, to.z)
      const trail = Transform.getMutable(mine.trail)
      trail.position = from
      trail.rotation = beamRotation(from, to, mine.direction)
      trail.scale = Vector3.create(.22, .22, travel - mine.distance)
      VisibilityComponent.getMutable(mine.trail).visible = true
      mine.distance = travel
    }
  }

  function advanceMortars(): void {
    for (const [entity, { plan, started, markHit }] of mortars) {
      const time = now - started
      if (time + 1e-9 < plan.duration) {
        const transform = Transform.getMutable(entity)
        const next = mortarPosition(plan, time)
        const delta = Vector3.subtract(next, transform.position)
        if (Vector3.lengthSquared(delta) > 1e-12) transform.rotation = beamRotation(transform.position, next, Vector3.normalize(delta))
        transform.position = next
        continue
      }
      engine.removeEntity(entity)
      mortars.delete(entity)
      let at = plan.impact
      let normal = plan.normal
      const overhead = Vector3.create(at.x, eye().y + 5, at.z)
      const barrier = traceBarrier(overhead, at)
      if (barrier <= 1) {
        at = Vector3.lerp(overhead, at, barrier)
        normal = Vector3.Up()
        blocked('mortar')
      } else {
        const surface = blastSurface(at, mortarBlastRadius)
        if (surface) {
          if (traceBarrier(at, surface) <= 1) blocked('mortar')
          else if (hit('mortar')) markHit()
        }
      }
      gameAudio.play('explosion')
      const flash = groundDisk(prefix + '_Mortar_Blast', at, 2 * mortarBlastRadius, .7, 3)
      Transform.getMutable(flash).rotation = mortarSurfaceRotation(normal)
      mortarFlashes.set(flash, now + .25)
    }
  }

  function update(dt: number, player: Vector3): void {
    if (!running()) return clear()
    now += dt
    for (const [entity, expires] of mortarFlashes) {
      if (now < expires) continue
      engine.removeEntity(entity)
      mortarFlashes.delete(entity)
    }
    flashes.update(now)
    advanceMines()
    advanceMortars()
    if (!running()) return clear()

    for (const [action, gun] of phase2WeaponBindings) {
      if (!pressed(action) || weapon === gun) continue
      if (weapon === 'laser') laser.interrupt(now)
      if (weapon === 'mine') clearMines()
      if (weapon === 'mortar') sight.cancel()
      weapon = gun
    }
    const camera = Transform.getOrNull(engine.CameraEntity)
    const rotation = (camera ?? Transform.getOrNull(engine.PlayerEntity))?.rotation ?? Quaternion.Identity()
    const direction = Vector3.normalize(Vector3.rotate(Vector3.Forward(), rotation))
    const origin = Vector3.add(player, Vector3.create(0, PLAYER.shoot.eyeHeight, 0))
    const down = pressed(InputAction.IA_POINTER)
    if (weapon === 'laser') {
      laser.update(now, camera?.position ?? origin, direction, down)
    } else if (weapon === 'mine') {
      const horizontal = flat(direction)
      const right = Vector3.rotate(Vector3.Right(), rotation)
      const heading = Vector3.normalize(Vector3.lengthSquared(horizontal) > 1e-8 ? horizontal : Vector3.create(-right.z, 0, right.x))
      const muzzle = Vector3.create(player.x, floor + mineProbeHeight, player.z)
      const clearance = guide.update(muzzle, heading, now)
      if (!down || now + 1e-9 < ready.mine || clearance === undefined) return
      ready.mine = now + examWeapons.mine.cooldown
      const offset = Math.min(mineSpawnOffset, Math.max(0, clearance - mineSpawnClearance))
      const start = Vector3.add(muzzle, Vector3.scale(heading, offset))
      gameAudio.play('shoot')
      const visuals = createPlayerMineVisual(prefix, start, heading, floor)
      mines.add({ ...visuals, start, direction: heading, placedAt: now, distance: 0, arming: true, markHit: recordShot() })
    } else {
      const up = inputSystem.isTriggered(InputAction.IA_POINTER, PointerEventType.PET_UP)
      const plan = sight.update(origin, camera?.position ?? origin, rotation, now, down, up, now + 1e-9 >= ready.mortar)
      if (!plan) return
      const entity = model(prefix + '_Mortar_Projectile', 'mortarVisual', plan.points[0], {
        scale: Vector3.One(), collisionMask: ColliderLayer.CL_NONE
      })
      gameAudio.play('mortar', plan.duration)
      mortars.set(entity, { plan, started: now, markHit: recordShot() })
      ready.mortar = now + examWeapons.mortar.cooldown
    }
  }

  function status() {
    const cooldowns = {
      laser: laser.cooldown(now),
      mine: Math.max(0, ready.mine - now),
      mortar: Math.max(0, ready.mortar - now)
    }
    return { weapon, streaming: weapon === 'laser' && laser.active(), cooldown: cooldowns[weapon], cooldowns }
  }

  return { update, clear, reset, status }
}

export type Phase2ArsenalStatus = ReturnType<ReturnType<typeof createPhase2Arsenal>['status']>
