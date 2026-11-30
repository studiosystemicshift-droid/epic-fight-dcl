import { ColliderLayer, engine, Entity, Transform } from '@dcl/sdk/ecs'
import { Quaternion, Vector3 } from '@dcl/sdk/math'
import { gameAudio } from './audio'
import { model } from './arena'
import { ARENA_PLACEMENT } from './arenaAssets'
import { GroundFlash, groundDisk, groundDiskScale, mainHall } from './bossGround'
import { BOSS_ATTACKS, mortarFlightTime, PLAYER_MOVEMENT } from './config'
import { Fight, FightPhase } from './state'

interface Shell {
  entity: Entity
  marker: Entity
  contact: Entity
  start: Vector3
  target: Vector3
  launchedAt: number
}

const { mortar } = BOSS_ATTACKS
const { floorY } = ARENA_PLACEMENT
const markerMeshRadius = 2 // Verified from the vertices of telegraph_zone.glb.
const markerScale = mortar.blastRadius / markerMeshRadius
const minX = mainHall.minX + mortar.blastRadius
const maxX = mainHall.maxX - mortar.blastRadius
const minZ = mainHall.minZ + mortar.blastRadius
const maxZ = mainHall.maxZ - mortar.blastRadius
const initialDiameter = 0.2

function clampTarget(x: number, z: number): Vector3 {
  return Vector3.create(Math.min(maxX, Math.max(minX, x)), floorY, Math.min(maxZ, Math.max(minZ, z)))
}

function faceFlight(x: number, y: number, z: number): Quaternion {
  return Quaternion.fromEulerDegrees(Math.atan2(y, Math.hypot(x, z)) * 180 / Math.PI, Math.atan2(-x, -z) * 180 / Math.PI, 0)
}

export function createMortar(fight: Fight, flash: GroundFlash) {
  return createMortarAttack({
    prefix: 'Boss', clampTarget, center: Vector3.create((minX + maxX) / 2, floorY, (minZ + maxZ) / 2),
    maxApex: ARENA_PLACEMENT.roofUndersideY - .5,
    running: () => fight.state.phase === FightPhase.ACTIVE, takeDamage: fight.applyPlayerDamage, flash
  })
}

interface MortarAttackEnvironment {
  prefix: string
  center: Vector3
  maxApex?: number
  clampTarget(x: number, z: number): Vector3
  running(): boolean
  takeDamage(damage: number): void
  flash: GroundFlash
  onImpact?(hit: boolean): void
}

export function createMortarAttack({
  prefix, center, maxApex = Infinity, clampTarget: clamp, running, takeDamage, flash, onImpact
}: MortarAttackEnvironment) {
  const shells = new Set<Shell>()
  let shotsLeft = 0
  let nextShot = 0
  let sampledPosition: Vector3 | undefined
  let sampledAt = 0
  let velocity = Vector3.Zero()
  let previousUpdate: { time: number; position: Vector3 } | undefined

  function trackVelocity(player: Vector3, now: number): void {
    if (!sampledPosition) {
      sampledPosition = Vector3.clone(player)
      sampledAt = now
      return
    }

    const elapsed = now - sampledAt
    const dx = player.x - sampledPosition.x
    const dz = player.z - sampledPosition.z
    const distance = Math.hypot(dx, dz)
    if (distance < 0.001 && elapsed < 0.1) return

    // The renderer may repeat the same position on several SDK updates.
    const speed = elapsed > 0 ? Math.min(PLAYER_MOVEMENT.runSpeed, distance / elapsed) : 0
    velocity = distance > 0 ? Vector3.create(dx / distance * speed, 0, dz / distance * speed) : Vector3.Zero()
    sampledPosition = Vector3.clone(player)
    sampledAt = now
  }

  function targetFor(player: Vector3, launchedAt: number): Vector3 {
    const preferred = clamp(player.x + velocity.x * mortar.leadTime, player.z + velocity.z * mortar.leadTime)
    const separate = (candidate: Vector3) => {
      for (const shell of shells) {
        if (launchedAt >= shell.launchedAt + mortarFlightTime) continue
        const { target } = shell
        if (Math.hypot(candidate.x - target.x, candidate.z - target.z) < mortar.minSeparation - 1e-9) return false
      }
      return true
    }
    if (separate(preferred)) return preferred

    const heading = Math.atan2(velocity.z, velocity.x) + Math.PI / 2
    // Try the smallest local adjustment first, with a preference across the player's path.
    for (let radius = 0.125; radius <= mortar.minSeparation * 3; radius += 0.125) {
      for (let i = 0; i < 24; i++) {
        const angle = heading + i * Math.PI / 12
        const candidate = clamp(preferred.x + radius * Math.cos(angle), preferred.z + radius * Math.sin(angle))
        if (separate(candidate)) return candidate
      }
    }

    // In the roomier quadrant, these three points are mutually more than two radii apart.
    const reach = mortar.minSeparation * 3
    const dx = preferred.x < center.x ? reach : -reach
    const dz = preferred.z < center.z ? reach : -reach
    const fallback = [
      clamp(preferred.x + dx, preferred.z),
      clamp(preferred.x, preferred.z + dz),
      clamp(preferred.x + dx / Math.SQRT2, preferred.z + dz / Math.SQRT2)
    ].find(separate)
    if (!fallback) throw new Error('Main hall is too small to separate mortar zones')
    return fallback
  }

  function launch(start: Vector3, target: Vector3, launchedAt: number): void {
    const marker = model(prefix + '_Mortar_Marker', 'telegraphZone', Vector3.add(target, Vector3.create(0, 0.47 - floorY, 0)), {
      scale: Vector3.create(markerScale, 1, markerScale), collisionMask: ColliderLayer.CL_NONE
    })
    const contact = groundDisk(prefix + '_Mortar_Contact', Vector3.add(target, Vector3.create(0, 0.49 - floorY, 0)), initialDiameter, 0.42, 1.3)
    const entity = model(prefix + '_Mortar_Projectile', 'mortarVisual', start, {
      scale: Vector3.One(), rotation: Quaternion.Identity(), collisionMask: ColliderLayer.CL_NONE
    })
    shells.add({ entity, marker, contact, start, target, launchedAt })
  }

  function remove(shell: Shell): void {
    engine.removeEntity(shell.entity)
    engine.removeEntity(shell.marker)
    engine.removeEntity(shell.contact)
    shells.delete(shell)
  }

  function update(now: number, player: Vector3, muzzle: Vector3, beginVolley: boolean, shotCount: number = mortar.volleySize): void {
    const previous = previousUpdate
    previousUpdate = { time: now, position: Vector3.clone(player) }
    trackVelocity(player, now)
    const positionAt = (time: number): Vector3 => {
      if (!previous || now <= previous.time) return player
      const fraction = Math.max(0, Math.min(1, (time - previous.time) / (now - previous.time)))
      return Vector3.lerp(previous.position, player, fraction)
    }
    if (beginVolley) {
      shotsLeft = shotCount
      nextShot = now
    }
    while (shotsLeft > 0 && now + 1e-9 >= nextShot) {
      launch(muzzle, targetFor(positionAt(nextShot), nextShot), nextShot)
      shotsLeft--
      nextShot += mortar.shotInterval
    }

    for (const shell of shells) {
      const t = Math.max(0, Math.min(1, (now - shell.launchedAt) / mortarFlightTime))
      if (t >= 1 - 1e-9) {
        remove(shell)
        gameAudio.play('explosion')
        flash(prefix + '_Mortar_Impact', shell.target, mortar.blastRadius, now, mortar.flashTime)
        // The first update after impact can come late enough for the player to have passed the rim.
        const impactTime = shell.launchedAt + mortarFlightTime
        const impactPosition = positionAt(impactTime)
        const hit = Math.hypot(impactPosition.x - shell.target.x, impactPosition.z - shell.target.z) <= mortar.blastRadius
        if (hit) takeDamage(mortar.damage)
        onImpact?.(hit)
        if (!running()) return
        continue
      }

      const diameter = initialDiameter + (2 * mortar.blastRadius - initialDiameter) * t
      Transform.getMutable(shell.contact).scale = groundDiskScale(diameter)
      const launchHeight = Math.max(shell.start.y, shell.target.y)
      const apex = Math.max(launchHeight, Math.min(launchHeight + mortar.apexHeight, maxApex))
      const rise = Math.sqrt(apex - shell.start.y)
      const curve = rise + Math.sqrt(apex - shell.target.y)
      const height = curve * t - rise
      const dx = shell.target.x - shell.start.x
      const dz = shell.target.z - shell.start.z
      const transform = Transform.getMutable(shell.entity)
      transform.position = Vector3.create(shell.start.x + dx * t, apex - height * height, shell.start.z + dz * t)
      transform.rotation = faceFlight(dx, -2 * curve * height, dz)
    }
  }

  function clear(): void {
    for (const shell of shells) remove(shell)
    shotsLeft = 0
    nextShot = 0
    sampledPosition = undefined
    sampledAt = 0
    velocity = Vector3.Zero()
    previousUpdate = undefined
  }

  return { update, clear }
}
