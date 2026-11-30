import {
  ColliderLayer, engine, Entity, GltfNodeModifiers, Name, Raycast, RaycastHit, RaycastQueryType,
  RaycastResult, Transform, VisibilityComponent
} from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { gameAudio } from './audio'
import { model } from './arena'
import { ARENA_PLACEMENT } from './arenaAssets'
import { traceHall } from './hallCollision'
import type { RecordShot } from './combatStats'
import { createGroundFlashes, groundDisk } from './bossGround'
import { DRAFT_WEAPONS, PLAYER, PlayerWeapon } from './config'
import { createPlayerLaser } from './playerLaser'
import { createMineGuide } from './playerMineGuide'
import { createMortarSight, mortarBlastRadius, MortarPlan, mortarPosition, mortarSurfaceRotation } from './playerMortar'
import { combatProbeTimeout, nearestRayHit, ShotTrace } from './shotTrace'

export interface ShotTarget {
  canShoot(): boolean
  weapon(): PlayerWeapon
  recordShot: RecordShot
  hit(entityId: number, damage: number, weapon: PlayerWeapon, from: Vector3, at: Vector3): boolean
  isArmor(entityId: number): boolean
  traceBoss(from: Vector3, to: Vector3): RaycastHit | undefined
  isVulnerableBossPart(entityId: number): boolean
  isCorePart(entityId: number): boolean
  traceCore(from: Vector3, to: Vector3, weapon: PlayerWeapon): RaycastHit | undefined
  blastCore(weapon: 'mines' | 'mortar', at: Vector3, approach: Vector3, radius: number):
    { entity: Entity; end: Vector3 } | undefined
}

type RayReply = (hit: RaycastHit | undefined, timedOut: boolean) => void
interface PendingRay {
  from: Vector3
  to: Vector3
  trace: ShotTrace
  timestamp: number
  deadline: number
  reply: RayReply
}
interface MineProjectile {
  entity: Entity
  trail: Entity
  start: Vector3
  direction: Vector3
  armedAt: number
  arming: boolean
  distance: number
  checkedDistance: number
  hit?: RaycastHit
  sweeping: boolean
  markHit: () => void
}

const floor = ARENA_PLACEMENT.floorY
export const mineProbeHeight = 0.25
export const mineSpeed = 30
export const mineWindUp = 0.40
export const mineSpawnOffset = 0.85
export const mineSpawnClearance = 0.7
const mineProbeLeadTime = 0.05
const mineBlastRadius = 1.2

interface MortarProjectile {
  entity: Entity
  started: number
  plan: MortarPlan
  markHit: () => void
}

export function beamRotation(from: Vector3, to: Vector3, direction: Vector3): Quaternion {
  const up = Math.abs(direction.y) > 0.999 ? Vector3.create(1, 0, 0) : Vector3.Up()
  return Quaternion.fromLookAt(to, from, up)
}

function glow(entity: Entity, hex: string): void {
  const color = Color3.fromHexString(hex)
  GltfNodeModifiers.create(entity, { modifiers: [{
    path: '',
    material: { material: { $case: 'pbr', pbr: {
      albedoColor: Color4.create(color.r, color.g, color.b, 1), emissiveColor: color, emissiveIntensity: 3
    } } }
  }] })
}

export function createPlayerMineVisual(prefix: string, start: Vector3, direction: Vector3, ground: number) {
  const entity = model(prefix + '_Mine_Projectile', 'mineVisual', Vector3.create(start.x, ground, start.z), {
    rotation: beamRotation(Vector3.Zero(), direction, direction),
    scale: Vector3.One(), collisionMask: ColliderLayer.CL_NONE
  })
  const shell = entity
  glow(shell, DRAFT_WEAPONS.mines.color)
  const trail = model(prefix + '_Mine_Trail', 'beamLaser', Vector3.Zero(), {
    scale: Vector3.One(), collisionMask: ColliderLayer.CL_NONE, visible: false
  })
  glow(trail, DRAFT_WEAPONS.mines.color)
  return { entity, trail }
}

export function playerMineWindupScale(progress: number): Vector3 {
  const scale = 1 + 0.35 * progress + 0.14 * Math.abs(Math.sin(3 * Math.PI * progress))
  return Vector3.create(scale, scale, scale)
}

export function createPlayerShots(wallBuffers: ReadonlySet<number>, target: ShotTarget, shield: Entity) {
  const traceScenery: ShotTrace = (from, to, hits) => nearestRayHit(
    hits.filter(hit => hit.entityId === undefined || !target.isCorePart(hit.entityId)),
    Vector3.distance(from, to), wallBuffers, shield)
  function traceShot(weapon: PlayerWeapon): ShotTrace {
    return (from, to, hits) => {
      const obstacle = traceScenery(from, to, hits)
      const core = target.traceCore(from, to, weapon)
      return core && (!obstacle || core.length < obstacle.length) ? core : obstacle
    }
  }
  const traceBasicScenery = traceShot('basic')
  const traceBasic: ShotTrace = (from, to, hits) => {
    const nearest = traceBasicScenery(from, to, hits)
    let bossContact = nearest?.entityId !== undefined && target.isVulnerableBossPart(nearest.entityId) ? nearest : undefined
    if (!bossContact) {
      bossContact = target.traceBoss(from, to)
      if (!bossContact || (nearest && nearest.length <= bossContact.length)) return nearest
    }

    // Renderer misses, timeouts and hits on the detailed hull all use the same arena occlusion.
    const delta = Vector3.subtract(to, from)
    const end = Vector3.add(from, Vector3.scale(Vector3.normalize(delta), bossContact.length))
    return traceHall(from, end) ?? bossContact
  }
  const traceLaser = traceShot('laser')
  const traceMine = traceShot('mines')
  const traceMortar = traceShot('mortar')
  const tracer = model('Player_Tracer', 'beamLaser', Vector3.Zero(), {
    scale: Vector3.One(), collisionMask: ColliderLayer.CL_NONE, visible: false
  })
  const laser = createPlayerLaser(wallBuffers, (entityId, from, at, markHit) => {
    if (target.isCorePart(entityId) && target.hit(entityId, DRAFT_WEAPONS.laser.damage, 'laser', from, at)) markHit?.()
    return ready('laser')
  }, undefined, traceLaser, target.recordShot)
  const flashes = createGroundFlashes()
  const pending = new Map<Entity, PendingRay>()
  const mines = new Set<MineProjectile>()
  const mineRays = new Set<Entity>()
  const mineGuide = createMineGuide(wallBuffers, undefined, traceMine)
  const mortars = new Set<MortarProjectile>()
  const mortarBlasts = new Map<Entity, number>()
  const sight = createMortarSight(wallBuffers, undefined, traceMortar)
  const tracers = new Map<Entity, number>()
  let now = 0
  let nextShot = 0
  let queryTimestamp = 0
  let equipped = target.weapon()

  function query(name: string, origin: Vector3, direction: Vector3, length: number, reply: RayReply,
    trace = traceBasic): Entity {
    const ray = engine.addEntity()
    Name.create(ray, { value: name })
    Transform.create(ray, { position: origin, scale: Vector3.One() })
    const timestamp = ++queryTimestamp
    Raycast.create(ray, {
      timestamp,
      direction: { $case: 'globalDirection', globalDirection: direction },
      maxDistance: length, queryType: RaycastQueryType.RQT_QUERY_ALL,
      collisionMask: ColliderLayer.CL_PHYSICS | ColliderLayer.CL_POINTER, continuous: false
    })
    pending.set(ray, { from: origin, to: Vector3.add(origin, Vector3.scale(direction, length)),
      trace, timestamp, deadline: now + combatProbeTimeout, reply })
    return ray
  }

  function queryMine(name: string, origin: Vector3, direction: Vector3, length: number, reply: RayReply, trace = traceMine): void {
    const ray = query(name, origin, direction, length, (hit, timedOut) => {
      mineRays.delete(ray)
      if (ready('mines')) reply(hit, timedOut)
    }, trace)
    mineRays.add(ray)
  }

  function beam(entity: Entity, from: Vector3, direction: Vector3, distance: number, width: number): void {
    if (distance <= 0.001) return
    const to = Vector3.add(from, Vector3.scale(direction, distance))
    const transform = Transform.getMutable(entity)
    transform.position = from
    transform.rotation = beamRotation(from, to, direction)
    transform.scale = Vector3.create(width, width, distance)
    VisibilityComponent.getMutable(entity).visible = true
  }

  function ready(weapon: PlayerWeapon): boolean {
    return target.canShoot() && target.weapon() === weapon
  }

  function removeMine(projectile: MineProjectile): void {
    engine.removeEntity(projectile.entity)
    engine.removeEntity(projectile.trail)
    mines.delete(projectile)
  }

  function impact(weapon: 'mortar' | 'mines', at: Vector3, from: Vector3, markHit: () => void,
    targetEntity?: number, normal = Vector3.Up()): void {
    const damage = DRAFT_WEAPONS[weapon].damage
    if (!ready(weapon)) return
    gameAudio.play('explosion')
    if (weapon === 'mortar') {
      const flash = groundDisk('Player_Mortar_Blast', at, 2 * mortarBlastRadius, 0.7, 3)
      Transform.getMutable(flash).rotation = mortarSurfaceRotation(normal)
      mortarBlasts.set(flash, now + 0.25)
    } else {
      flashes.flash('Player_Mine_Blast', at, mineBlastRadius, now, 0.25)
    }
    if (targetEntity !== undefined && target.isCorePart(targetEntity)) {
      if (target.hit(targetEntity, damage, weapon, from, at)) markHit()
      return
    }
    const radius = weapon === 'mortar' ? mortarBlastRadius : mineBlastRadius
    const hit = target.blastCore(weapon, at, from, radius)
    if (!hit) return
    if (target.isArmor(hit.entity)) {
      target.hit(hit.entity, damage, weapon, from, at)
      return
    }
    const back = Vector3.normalize(Vector3.subtract(from, at))
    const origin = Vector3.add(at, Vector3.scale(back, .025))
    const delta = Vector3.subtract(hit.end, origin)
    const length = Vector3.length(delta)
    if (length <= 1e-6) {
      if (target.hit(hit.entity, damage, weapon, from, at)) markHit()
      return
    }
    query(weapon === 'mortar' ? 'Player_Mortar_Splash' : 'Player_Mines_Splash',
      origin, Vector3.scale(delta, 1 / length), length, obstacle => {
        if (ready(weapon) && !obstacle && target.hit(hit.entity, damage, weapon, from, at)) markHit()
      }, traceScenery)
  }

  function aimMortar(position: Vector3, camera: Vector3 | undefined, rotation: Quaternion, down: boolean, up: boolean): void {
    if (!ready('mortar')) return
    const origin = Vector3.add(position, Vector3.create(0, PLAYER.shoot.eyeHeight, 0))
    const plan = sight.update(origin, camera ?? origin, rotation, now, down, up, now + 1e-9 >= nextShot)
    if (!plan) return
    const entity = model('Player_Mortar_Projectile', 'mortarVisual', plan.points[0], {
      scale: Vector3.One(), collisionMask: ColliderLayer.CL_NONE
    })
    gameAudio.play('mortar', plan.duration)
    mortars.add({ entity, started: now, plan, markHit: target.recordShot() })
    nextShot = now + DRAFT_WEAPONS.mortar.cooldown
  }

  function advanceMortar(projectile: MortarProjectile): void {
    const { entity, plan, started } = projectile
    const time = now - started
    if (time + 1e-9 >= plan.duration) {
      engine.removeEntity(entity)
      mortars.delete(projectile)
      impact('mortar', plan.impact, plan.approach, projectile.markHit, plan.entityId, plan.normal)
      sync()
      return
    }
    const transform = Transform.getMutable(entity)
    const next = mortarPosition(plan, time)
    const step = Vector3.subtract(next, transform.position)
    const distance = Vector3.length(step)
    if (distance <= 1e-6) return
    transform.rotation = beamRotation(transform.position, next, Vector3.scale(step, 1 / distance))
    transform.position = next
  }

  function placeMine(origin: Vector3, direction: Vector3, clearance: number, markHit: () => void): void {
    const offset = Math.min(mineSpawnOffset, Math.max(0, clearance - mineSpawnClearance))
    const start = Vector3.add(origin, Vector3.scale(direction, offset))
    gameAudio.play('shoot')
    const { entity, trail } = createPlayerMineVisual('Player', start, direction, floor)
    mines.add({
      entity, trail, start, direction, armedAt: now + mineWindUp, arming: true,
      distance: 0, checkedDistance: 0, sweeping: false, markHit
    })
  }

  function aimMines(position: Vector3, rotation: Quaternion, pressed: boolean): void {
    if (!ready('mines')) return
    const facing = Vector3.rotate(Vector3.Forward(), rotation)
    const horizontal = Vector3.create(facing.x, 0, facing.z)
    const right = Vector3.rotate(Vector3.create(1, 0, 0), rotation)
    const direction = Vector3.normalize(Vector3.lengthSquared(horizontal) > 1e-8
      ? horizontal : Vector3.create(-right.z, 0, right.x))
    const origin = Vector3.create(position.x, floor + mineProbeHeight, position.z)
    const clearance = mineGuide.update(origin, direction, now)
    if (!pressed || now + 1e-9 < nextShot) return
    console.log('[Combat:fire]', 'mines', 'Origin:', origin, 'Direction:', direction)
    nextShot = now + DRAFT_WEAPONS.mines.cooldown
    const markHit = target.recordShot()
    if (clearance !== undefined) {
      placeMine(origin, direction, clearance, markHit)
    } else {
      // A shot on the same frame as an aim change still needs clearance at its new angle.
      const length = mineSpawnOffset + mineSpawnClearance
      queryMine('Player_Mines_Place', origin, direction, length, hit => placeMine(origin, direction, hit?.length ?? length, markHit))
    }
  }

  function advanceMine(projectile: MineProjectile, dt: number): void {
    const { entity, trail, start, direction, armedAt } = projectile
    const range = PLAYER.shoot.range
    const elapsed = now - armedAt
    const transform = Transform.getMutable(entity)
    if (projectile.arming) {
      if (elapsed < -1e-9) {
        const progress = 1 + elapsed / mineWindUp
        transform.scale = playerMineWindupScale(progress)
      } else {
        projectile.arming = false
        transform.scale = Vector3.One()
        GltfNodeModifiers.deleteFrom(entity)
      }
    }

    const from = Vector3.add(start, Vector3.scale(direction, projectile.distance))
    const travel = Math.min(Math.max(0, elapsed) * mineSpeed, range, projectile.checkedDistance)
    const step = travel - projectile.distance
    const next = Vector3.add(from, Vector3.scale(direction, step))
    // Read the rotating dome at contact. Forward probes only check scenery.
    const coreHit = projectile.arming ? undefined : target.traceCore(from, next, 'mines')
    if (!projectile.arming && (coreHit || travel + 1e-9 >= range ||
      (projectile.hit !== undefined && travel + 1e-9 >= projectile.checkedDistance))) {
      removeMine(projectile)
      impact('mines', coreHit?.position ?? next, from, projectile.markHit, coreHit?.entityId ?? projectile.hit?.entityId)
      sync()
      return
    }
    if (step > 1e-7) {
      transform.position = Vector3.create(next.x, floor, next.z)
      beam(trail, from, direction, step, 0.22)
      projectile.distance = travel
    }

    // Probe slightly ahead so the first moving tick can cover its full distance.
    const lookAhead = Math.min(range, (elapsed + Math.max(dt, mineProbeLeadTime)) * mineSpeed)
    const length = lookAhead - projectile.distance
    if (projectile.sweeping || length <= 1e-6) return
    const checkedFrom = projectile.distance
    projectile.sweeping = true
    queryMine('Player_Mines_Sweep', next, direction, length, hit => {
      if (!mines.has(projectile)) return
      projectile.checkedDistance = checkedFrom + (hit?.length ?? length)
      projectile.hit = hit
      projectile.sweeping = false
    }, traceScenery)
  }

  function aimLaser(origin: Vector3, direction: Vector3, pressed: boolean): void {
    if (!ready('laser')) return
    laser.update(now, Vector3.add(origin, Vector3.scale(direction, .8)), direction, pressed)
    sync()
  }

  function shoot(origin: Vector3, aim: Vector3): void {
    if (!ready('basic') || now + 1e-9 < nextShot) return
    const tuning = PLAYER.shoot
    nextShot = now + tuning.cooldown
    const range = tuning.hitscanRange
    gameAudio.play('shoot')
    const markHit = target.recordShot()
    console.log('[Combat:fire]', 'basic', 'Origin:', origin, 'Direction:', aim)
    query('Player_Basic_Ray', origin, aim, range, (hit, timedOut) => {
      if ((timedOut && !hit) || !ready('basic')) return
      const distance = hit?.length ?? range
      beam(tracer, origin, aim, distance, 0.26)
      tracers.set(tracer, now + tuning.tracerDuration)
      if (hit?.entityId !== undefined) {
        const impact = Vector3.add(origin, Vector3.scale(aim, distance))
        if (target.hit(hit.entityId, tuning.damage, 'basic', origin, impact)) markHit()
      }
    })
  }

  function clearMines(): void {
    mineGuide.clear()
    for (const ray of mineRays) {
      engine.removeEntity(ray)
      pending.delete(ray)
    }
    mineRays.clear()
    for (const projectile of mines) removeMine(projectile)
  }

  function clearOrdnance(): void {
    laser.reset()
    clearMines()
    for (const id of pending.keys()) engine.removeEntity(id)
    pending.clear()
    sight.cancel()
    for (const { entity } of mortars) engine.removeEntity(entity)
    mortars.clear()
    nextShot = now
  }

  function reset(): void {
    clearOrdnance()
    for (const id of tracers.keys()) VisibilityComponent.getMutable(id).visible = false
    tracers.clear()
    flashes.clear()
    for (const entity of mortarBlasts.keys()) engine.removeEntity(entity)
    mortarBlasts.clear()
    equipped = target.weapon()
  }

  function sync(): void {
    if (!target.canShoot()) reset()
    else if (equipped !== target.weapon()) {
      clearOrdnance()
      equipped = target.weapon()
    }
  }

  function update(dt: number): void {
    now += dt
    sync()
    for (const [id, ray] of pending) {
      const result = RaycastResult.getOrNull(id)
      const received = result?.timestamp === ray.timestamp
      if (!received && now < ray.deadline) continue
      const nearest = ray.trace(ray.from, ray.to, received ? result.hits : [])
      pending.delete(id)
      engine.removeEntity(id)
      ray.reply(nearest, !received)
      sync()
    }
    for (const projectile of mines) advanceMine(projectile, dt)
    for (const projectile of mortars) advanceMortar(projectile)
    for (const [entity, until] of mortarBlasts) {
      if (now < until) continue
      engine.removeEntity(entity)
      mortarBlasts.delete(entity)
    }
    for (const [id, until] of tracers) {
      if (now < until) continue
      VisibilityComponent.getMutable(id).visible = false
      tracers.delete(id)
    }
    flashes.update(now)
  }

  return {
    shoot, aimMortar, aimMines, aimLaser, clearMines, clearLaser: laser.reset, cancelAim: sight.cancel, update, reset,
    status: () => equipped === 'laser'
      ? { cooldown: laser.cooldown(now), active: laser.active() }
      : { cooldown: Math.max(0, nextShot - now), active: false }
  }
}
