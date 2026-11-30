import { ColliderLayer, engine, Entity, Transform } from '@dcl/sdk/ecs'
import { Quaternion, Vector3 } from '@dcl/sdk/math'
import { gameAudio } from './audio'
import { model } from './arena'
import { ARENA_PLACEMENT } from './arenaAssets'
import { groundDisk, GroundFlash, mainHall } from './bossGround'
import { BOSS_ATTACKS, PLAYER_MOVEMENT } from './config'
import { Fight, FightPhase } from './state'

interface MineAvoidance {
  aim(at: Vector3, target: Vector3): Vector3
  limitTravel(at: Vector3, dx: number, dz: number, travel: number): number
}

interface Mine {
  entity: Entity
  start: Vector3
  phase: 'drop' | 'lock' | 'charge' | 'overshot'
  phaseAt: number
  yaw: number
  lockMarker?: Entity
  avoidance?: MineAvoidance
}

const { mines } = BOSS_ATTACKS
export const mineJumpClearance = 0.65
const { floorY } = ARENA_PLACEMENT
const epsilon = 1e-9
const maxMovementStep = 0.025

function rotation(yaw: number): Quaternion {
  return Quaternion.fromEulerDegrees(0, yaw * 180 / Math.PI, 0)
}

function turnToward(mine: Mine, at: Vector3, target: Vector3, maxTurn: number): void {
  const x = target.x - at.x
  const z = target.z - at.z
  if (Math.hypot(x, z) < 0.001) return
  const angle = Math.atan2(-x, -z) - mine.yaw
  const change = Math.atan2(Math.sin(angle), Math.cos(angle))
  mine.yaw += Math.max(-maxTurn, Math.min(maxTurn, change))
  Transform.getMutable(mine.entity).rotation = rotation(mine.yaw)
}

function distanceToWall(at: Vector3, dx: number, dz: number): number {
  const radius = mines.meshRadius
  const x = Math.abs(dx) < epsilon ? Infinity : ((dx > 0 ? mainHall.maxX - radius : mainHall.minX + radius) - at.x) / dx
  const z = Math.abs(dz) < epsilon ? Infinity : ((dz > 0 ? mainHall.maxZ - radius : mainHall.minZ + radius) - at.z) / dz
  return Math.max(0, Math.min(x, z))
}

// First intersection of the mine's horizontal path with the player's contact circle.
function crossing(at: Vector3, player: Vector3, dx: number, dz: number, travel: number, radius: number): number | undefined {
  const x = player.x - at.x
  const z = player.z - at.z
  const centerSquared = x * x + z * z
  if (centerSquared <= radius * radius + epsilon) return 0
  const projection = x * dx + z * dz
  if (projection <= 0) return undefined
  const discriminant = radius * radius - (centerSquared - projection * projection)
  if (discriminant < -epsilon) return undefined
  const distance = projection - Math.sqrt(Math.max(0, discriminant))
  return distance <= travel + epsilon ? Math.min(distance, travel) : undefined
}

export function createMines(fight: Fight, blocksFrom: (source: Vector3) => boolean, flash: GroundFlash) {
  return createMineAttack({
    floor: floorY, prefix: 'Boss', distanceToWall,
    running: () => fight.state.phase === FightPhase.ACTIVE, takeDamage: fight.applyPlayerDamage,
    blocksFrom, flash
  })
}

interface MineAttackEnvironment {
  floor: number
  prefix: string
  distanceToWall(at: Vector3, dx: number, dz: number): number
  running(): boolean
  takeDamage(damage: number): void
  blocksFrom(source: Vector3): boolean
  flash: GroundFlash
  createAvoidance?(): MineAvoidance
  pauseDistance?(): number | undefined
  onPause?(): void
  onJump?(): void
}

export function createMineAttack({
  floor, prefix, distanceToWall: wallDistance, running, takeDamage, blocksFrom, flash,
  createAvoidance, pauseDistance, onPause, onJump
}: MineAttackEnvironment) {
  const live = new Map<number, Mine>()
  let previousPlayer: Vector3 | undefined

  function spawn(outlet: Vector3, ringRight: Vector3, now: number, single = false): void {
    const offsets = single ? [0] : [-0.65, 0.65]
    if (live.size + offsets.length > mines.limit) return
    const yaw = Math.atan2(-ringRight.z, ringRight.x)
    for (const offset of offsets) {
      const start = Vector3.add(outlet, Vector3.scale(ringRight, offset))
      const entity = model(prefix + '_Crawler_Mine', 'mineVisual', start, {
        scale: Vector3.One(), rotation: rotation(yaw), collisionMask: ColliderLayer.CL_POINTER
      })
      live.set(entity, { entity, start, phase: 'drop', phaseAt: now, yaw, avoidance: createAvoidance?.() })
    }
  }

  function clearLockMarker(mine: Mine): void {
    if (mine.lockMarker === undefined) return
    engine.removeEntity(mine.lockMarker)
    mine.lockMarker = undefined
  }

  function remove(mine: Mine): void {
    clearLockMarker(mine)
    live.delete(mine.entity)
    engine.removeEntity(mine.entity)
  }

  function detonate(mine: Mine, at: Vector3, now: number, contact: boolean): void {
    remove(mine)
    gameAudio.play('explosion')
    flash(prefix + '_Mine_Impact', at, mines.contactRadius, now, mines.flashTime)
    if (contact && !blocksFrom(at)) takeDamage(mines.damage)
  }

  function move(mine: Mine, at: Vector3, dx: number, dz: number, travel: number): Vector3 {
    const next = Vector3.create(at.x + dx * travel, floor, at.z + dz * travel)
    Transform.getMutable(mine.entity).position = next
    return next
  }

  function avoidAhead(mine: Mine, at: Vector3, elapsed: number): void {
    if (!mine.avoidance) return
    const lookAhead = mines.speed * mines.overshotTime
    const ahead = Vector3.create(at.x - Math.sin(mine.yaw) * lookAhead, at.y, at.z - Math.cos(mine.yaw) * lookAhead)
    turnToward(mine, at, mine.avoidance.aim(at, ahead), mines.turnRate * elapsed)
  }

  function updateMine(mine: Mine, dt: number, now: number, player: Vector3): void {
    let from = Math.max(now - dt, mine.phaseAt)
    const airborne = player.y > floor + mineJumpClearance

    if (mine.phase === 'drop') {
      const landingAt = mine.phaseAt + Math.max(0, mine.start.y - floor) / mines.dropSpeed
      const y = now + epsilon >= landingAt ? floor : mine.start.y - mines.dropSpeed * (now - mine.phaseAt)
      Transform.getMutable(mine.entity).position = Vector3.create(mine.start.x, y, mine.start.z)
      if (now + epsilon < landingAt) return
      mine.phase = 'lock'
      mine.phaseAt = landingAt
      from = Math.max(from, mine.phaseAt)
    }

    if (mine.phase === 'lock') {
      const end = mine.phaseAt + mines.lockTime
      const elapsed = Math.max(0, Math.min(now, end) - from)
      const at = Transform.get(mine.entity).position
      turnToward(mine, at, mine.avoidance?.aim(at, player) ?? player, mines.lockTurnRate * elapsed)
      if (now + epsilon < end) {
        if (mine.lockMarker === undefined) {
          mine.lockMarker = groundDisk(prefix + '_Mine_Lock', Vector3.create(at.x, floor + 0.025, at.z), 1.8, 0.52, 1.6)
        }
        return
      }
      clearLockMarker(mine)
      mine.phase = 'charge'
      mine.phaseAt = end
      from = Math.max(from, end)
    }

    if (mine.phase === 'charge') {
      const end = mine.phaseAt + mines.chargeTime
      const elapsed = Math.max(0, Math.min(now, end) - from)
      const at = Transform.get(mine.entity).position
      const jumpingOver = airborne && Math.hypot(player.x - at.x, player.z - at.z) <= mines.jumpRadius
      if (jumpingOver) avoidAhead(mine, at, elapsed)
      else turnToward(mine, at, mine.avoidance?.aim(at, player) ?? player, mines.turnRate * elapsed)
      const dx = -Math.sin(mine.yaw)
      const dz = -Math.cos(mine.yaw)
      const length = Math.min(elapsed * mines.speed, wallDistance(at, dx, dz))
      const travel = mine.avoidance?.limitTravel(at, dx, dz, length) ?? length
      const pauseRadius = pauseDistance?.()
      const pause = pauseRadius === undefined ? undefined : crossing(at, player, dx, dz, travel, pauseRadius)
      if (pause !== undefined && onPause) {
        move(mine, at, dx, dz, pause)
        mine.phaseAt += now - from - pause / mines.speed
        onPause()
        return
      }
      const reach = airborne ? mines.jumpRadius : mines.contactRadius
      const hit = crossing(at, player, dx, dz, travel, reach)
      const next = move(mine, at, dx, dz, hit ?? travel)
      if (hit !== undefined && !airborne) {
        detonate(mine, next, now, true)
        return
      }
      if (hit === undefined && now + epsilon < end) return
      if (hit !== undefined) onJump?.()
      mine.phase = 'overshot'
      mine.phaseAt = hit === undefined ? end : from + hit / mines.speed
      from = mine.phaseAt
    }

    const at = Transform.get(mine.entity).position
    const end = mine.phaseAt + mines.overshotTime
    const elapsed = Math.max(0, Math.min(now, end) - from)
    avoidAhead(mine, at, elapsed)
    const dx = -Math.sin(mine.yaw)
    const dz = -Math.cos(mine.yaw)
    const wall = wallDistance(at, dx, dz)
    const length = Math.min(elapsed * mines.speed, wall)
    const travel = mine.avoidance?.limitTravel(at, dx, dz, length) ?? length
    const hit = airborne ? undefined : crossing(at, player, dx, dz, travel, mines.contactRadius)
    const next = move(mine, at, dx, dz, hit ?? travel)
    if (hit !== undefined || wall <= travel + epsilon || now + epsilon >= end) {
      detonate(mine, next, now, hit !== undefined)
    }
  }

  function update(dt: number, now: number, player: Vector3): void {
    const previous = previousPlayer
    previousPlayer = Vector3.clone(player)
    if (live.size === 0) return

    // Sweep against intermediate avatar positions during a slow update. A teleport
    // is a discontinuity and should not count as a path through the mines.
    const movement = previous ? Vector3.subtract(player, previous) : Vector3.Zero()
    const distance = Math.hypot(movement.x, movement.z)
    const interpolate = previous && dt > maxMovementStep &&
      Vector3.lengthSquared(movement) > epsilon && distance <= PLAYER_MOVEMENT.runSpeed * dt + 0.1
    const steps = interpolate ? Math.ceil(dt / maxMovementStep) : 1
    const stepTime = dt / steps
    for (let step = 1; step <= steps; step++) {
      const sample = interpolate ? Vector3.lerp(previous, player, step / steps) : player
      const time = now - (steps - step) * stepTime
      for (const mine of live.values()) {
        updateMine(mine, stepTime, time, sample)
        if (!running()) return
      }
      if (live.size === 0) return
    }
  }

  function clear(): void {
    for (const mine of live.values()) remove(mine)
    previousPlayer = undefined
  }

  return { spawn, update, clear, hasMine: (entityId: number) => live.has(entityId), hasActiveMines: () => live.size > 0 }
}
