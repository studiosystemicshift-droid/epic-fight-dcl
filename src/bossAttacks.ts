import {
  ColliderLayer,
  engine,
  Entity,
  Name,
  Raycast,
  RaycastQueryType,
  RaycastResult,
  RaycastHit,
  Transform,
  VisibilityComponent
} from '@dcl/sdk/ecs'
import { Quaternion, Vector3 } from '@dcl/sdk/math'
import { gameAudio } from './audio'
import { model } from './arena'
import { createGroundFlashes } from './bossGround'
import { createMines } from './bossMines'
import { createMortar } from './bossMortar'
import { BOSS_ATTACKS, DraftWeapon, getArenaSector, homePosition, MAIN_CORE_IDS, mortarFlightTime, sectorAnchors } from './config'
import { Fight, FightPhase, mainCoresRemaining } from './state'

export type LaserMode = 'idle' | 'telegraph' | 'fire'

interface BeamPose {
  origin: Vector3
  direction: Vector3
  rotation: Quaternion
}

interface WeaponPose {
  laser: BeamPose
  mortar: Vector3
  mines: Vector3
  ringRight: Vector3
}

interface TelegraphQuery {
  entity: Entity
  length: number
  startedAt: number
}

interface FireSample {
  origin: Vector3
  direction: Vector3
  length: number
  at: number
  shieldDistance?: number
}

interface CoverSurface {
  point: Vector3
  normal: Vector3
}

interface SectorProbe {
  entity: Entity
  anchor: Vector3
  length: number
  distanceSquared: number
}

const { laser, mortar, mines, pauseByDestroyedCores, mineClearPause, entryZ } = BOSS_ATTACKS
const attackPhases = {
  laser: [
    { kind: 'laser-select', label: 'Laser — scanning' },
    { kind: 'laser-move', label: 'Laser — moving' },
    { kind: 'laser-aim', duration: laser.telegraph, label: 'Laser — aiming' },
    { kind: 'laser-fire', duration: laser.duration, label: 'Laser' },
    { kind: 'laser-return', label: 'Returning to center' },
    { kind: 'pause', label: 'Pause' }
  ],
  mortar: [
    { kind: 'mortar', duration: (mortar.volleySize - 1) * mortar.shotInterval + mortarFlightTime, label: 'Mortar' },
    { kind: 'pause', label: 'Pause' }
  ],
  mines: [
    { kind: 'mines-move', label: 'Mines — moving' },
    { kind: 'mines', duration: mines.deployWindow, label: 'Mines' },
    { kind: 'mines-pause', label: 'Pause' }
  ]
} as const

type AttackPhase = (typeof attackPhases)[DraftWeapon][number]

export function createBossLaserBeam(name: string) {
  const beam = model(name, 'beamLaser', Vector3.Zero(), {
    collisionMask: ColliderLayer.CL_NONE,
    visible: false,
    rotation: Quaternion.Identity(),
    scale: Vector3.One()
  })
  function setBeamVisible(visible: boolean): void {
    if (VisibilityComponent.get(beam).visible !== visible) VisibilityComponent.getMutable(beam).visible = visible
  }

  function drawBeam(pose: BeamPose, length: number, width: number): void {
    setBeamVisible(length > 0.001)
    if (length <= 0.001) return
    const transform = Transform.getMutable(beam)
    transform.position = pose.origin
    transform.rotation = pose.rotation
    transform.scale = Vector3.create(width, width, length)
  }

  return { drawBeam, setBeamVisible }
}

export function createBossAttacks(
  fight: Fight,
  body: Entity,
  wallBuffers: ReadonlySet<number>,
  blocksFrom: (source: Vector3) => boolean,
  shieldContactDistance: (source: Vector3, target: Vector3) => number | undefined,
  flyTo: (destination: Vector3, dt: number) => boolean,
  probeMuzzle: (anchor: Vector3, target: Vector3) => Vector3
) {
  const { drawBeam, setBeamVisible } = createBossLaserBeam('Boss_Laser_Beam')
  const fireRay = engine.addEntity()
  Name.create(fireRay, { value: 'Boss_Laser_Fire_Ray' })
  Transform.create(fireRay, { position: Vector3.Zero(), scale: Vector3.One() })
  const fireSamples = new Map<number, FireSample>()
  let fireTimestamp = 0
  let fireCover: CoverSurface | undefined
  const flashes = createGroundFlashes()
  const mortarAttack = createMortar(fight, flashes.flash)
  const mineAttack = createMines(fight, blocksFrom, flashes.flash)
  let now = 0
  const phases: AttackPhase[] = []
  let excludedWeapon: DraftWeapon | undefined
  let phaseIndex = -1
  let phaseStarted = 0
  let pauseUntil = 0
  let waitingForMines = false
  let mineDestination = homePosition
  let laserDestination = homePosition
  let probes: SectorProbe[] = []
  let pendingBeam: TelegraphQuery | undefined
  let beamLimit: number | undefined
  let nextQuery = 0
  let nextLaserDamage = 0
  let laserSoundActive = false
  let shieldSoundPlayed = false

  function startLaserSound(): void {
    laserSoundActive = true
    gameAudio.play('bossLaser')
  }

  function clearBeam(): void {
    if (laserSoundActive) gameAudio.stopEffect('bossLaser')
    laserSoundActive = shieldSoundPlayed = false
    if (pendingBeam) engine.removeEntity(pendingBeam.entity)
    pendingBeam = undefined
    if (Raycast.has(fireRay)) Raycast.deleteFrom(fireRay)
    fireSamples.clear()
    fireCover = undefined
    beamLimit = undefined
    nextQuery = 0
    nextLaserDamage = 0
    setBeamVisible(false)
  }

  function firstObstacle(hits: readonly RaycastHit[], length: number): RaycastHit | undefined {
    let nearest: RaycastHit | undefined
    for (const hit of hits) {
      if (hit.entityId === body || (hit.entityId !== undefined && wallBuffers.has(hit.entityId))) continue
      if (!(hit.length >= 0 && hit.length <= length)) continue
      if (!nearest || hit.length < nearest.length) nearest = hit
    }
    return nearest
  }

  function addRay(name: string, origin: Vector3, direction: Vector3, length: number): Entity {
    const entity = engine.addEntity()
    Name.create(entity, { value: name })
    Transform.create(entity, { position: origin, scale: Vector3.One() })
    Raycast.create(entity, {
      maxDistance: length,
      direction: { $case: 'globalDirection', globalDirection: direction },
      collisionMask: ColliderLayer.CL_PHYSICS,
      queryType: RaycastQueryType.RQT_QUERY_ALL,
      continuous: false
    })
    return entity
  }

  function startProbes(target: Vector3): void {
    probes = Object.entries(sectorAnchors).map(([id, anchor]) => {
      const origin = probeMuzzle(anchor, target)
      const delta = Vector3.subtract(target, origin)
      const length = Vector3.length(delta)
      const entity = addRay('Boss_Laser_Sector_' + id, origin, Vector3.normalize(delta), length)
      return { entity, anchor, length, distanceSquared: Vector3.distanceSquared(anchor, target) }
    })
  }

  function clearProbes(): void {
    for (const { entity } of probes) engine.removeEntity(entity)
    probes = []
  }

  function openSector(): Vector3 | undefined {
    let best: SectorProbe | undefined
    for (const probe of probes) {
      const result = RaycastResult.getOrNull(probe.entity)
      if (!result || firstObstacle(result.hits, probe.length)) continue
      if (!best || probe.distanceSquared < best.distanceSquared) best = probe
    }
    return best?.anchor
  }

  function enterPhase(index = (phaseIndex + 1) % phases.length): void {
    phaseIndex = index
    phaseStarted = now
    const kind = phases[phaseIndex].kind
    if (kind === 'pause' || kind === 'mines-pause') {
      const destroyed = MAIN_CORE_IDS.length - mainCoresRemaining(fight.state)
      pauseUntil = now + pauseByDestroyedCores[Math.min(destroyed, pauseByDestroyedCores.length - 1)]
      waitingForMines = kind === 'mines-pause' && mineAttack.hasActiveMines()
    }
  }

  function reset(): void {
    clearBeam()
    clearProbes()
    mortarAttack.clear()
    mineAttack.clear()
    flashes.clear()
    phases.length = 0
    excludedWeapon = undefined
    phaseIndex = -1
    phaseStarted = 0
    pauseUntil = 0
    waitingForMines = false
    mineDestination = homePosition
    laserDestination = homePosition
    now = 0
  }

  function updateTelegraph(pose: BeamPose, target: Vector3): void {
    if (pendingBeam) {
      const query = pendingBeam
      const result = RaycastResult.getOrNull(query.entity)
      if (result) beamLimit = firstObstacle(result.hits, query.length)?.length ?? Infinity
      if (result || now - query.startedAt >= laser.queryTimeout) {
        if (!result) beamLimit = undefined
        engine.removeEntity(query.entity)
        pendingBeam = undefined
      }
    }

    const length = Math.max(0, Vector3.dot(Vector3.subtract(target, pose.origin), pose.direction))
    drawBeam(pose, Math.min(length, beamLimit ?? 0), laser.warningWidth)
    if (pendingBeam || now < nextQuery || length <= 0.001) return
    const queryLength = length + laser.radius
    const entity = addRay('Boss_Laser_Ray', pose.origin, pose.direction, queryLength)
    pendingBeam = { entity, length: queryLength, startedAt: now }
    nextQuery = now + laser.queryInterval
  }

  function readFireResult(takeDamage = fight.applyPlayerDamage): boolean {
    const result = RaycastResult.getOrNull(fireRay)
    if (!result || result.timestamp === undefined) return false
    const { timestamp } = result
    const sample = fireSamples.get(timestamp)
    if (!sample) return false
    for (const id of fireSamples.keys()) {
      if (id > timestamp) break
      fireSamples.delete(id)
    }
    const obstacle = firstObstacle(result.hits, sample.length)
    beamLimit = obstacle?.length ?? Infinity
    fireCover = obstacle?.normalHit ? {
      point: Vector3.add(sample.origin, Vector3.scale(sample.direction, obstacle.length)),
      normal: obstacle.normalHit
    } : undefined

    // Collision results belong to the sampled line to the torso, even if the avatar has moved since.
    const elapsed = sample.at - phaseStarted
    while (nextLaserDamage < laser.duration - 1e-9 && nextLaserDamage <= elapsed + 1e-9) {
      nextLaserDamage += laser.tick
      if (!obstacle && sample.shieldDistance === undefined && !blocksFrom(sample.origin)) takeDamage(laser.damage)
      if (fight.state.phase !== FightPhase.ACTIVE) return false
    }
    const blocked = sample.shieldDistance !== undefined && sample.shieldDistance <= (obstacle?.length ?? sample.length)
    if (blocked && !shieldSoundPlayed) {
      shieldSoundPlayed = true
      gameAudio.play('shieldBlock')
    }
    return blocked
  }

  function updateFireBeam(origin: Vector3, target: Vector3, takeDamage = fight.applyPlayerDamage) {
    const blocked = readFireResult(takeDamage)
    if (fight.state.phase !== FightPhase.ACTIVE) return { blocked }
    const offset = Vector3.subtract(target, origin)
    const length = Vector3.length(offset)
    if (length <= 0.001) {
      setBeamVisible(false)
      return { blocked }
    }
    const direction = Vector3.scale(offset, 1 / length)
    const up = Math.abs(direction.y) > 0.999 ? Vector3.create(1, 0, 0) : Vector3.Up()
    const rotation = Quaternion.fromLookAt(direction, Vector3.Zero(), up)
    const shield = shieldContactDistance(origin, target)
    let cover = beamLimit ?? Infinity
    if (fireCover) {
      // Reproject the latest confirmed surface onto the new line instead of reusing its old endpoint.
      const across = Vector3.dot(fireCover.normal, direction)
      if (Math.abs(across) > 1e-6) {
        const distance = Vector3.dot(fireCover.normal, Vector3.subtract(fireCover.point, origin)) / across
        if (distance >= 0) cover = distance
      }
    }
    drawBeam({ origin, direction, rotation }, Math.min(length, cover, shield ?? Infinity), laser.fireWidth)

    for (const [id, sample] of fireSamples) {
      if (now - sample.at < laser.queryTimeout) break
      fireSamples.delete(id)
    }
    Transform.getMutable(fireRay).position = origin
    Raycast.createOrReplace(fireRay, {
      timestamp: ++fireTimestamp,
      maxDistance: length,
      direction: { $case: 'globalDirection', globalDirection: direction },
      collisionMask: ColliderLayer.CL_PHYSICS,
      queryType: RaycastQueryType.RQT_QUERY_ALL,
      continuous: false
    })
    fireSamples.set(fireTimestamp, { origin, direction, length, at: now, shieldDistance: shield })
    const contact = shield !== undefined && shield <= cover && shield <= length
      ? Vector3.add(origin, Vector3.scale(direction, shield)) : undefined
    return { blocked, contact }
  }

  const tutorialLaser = {
    clear: clearBeam,
    charge(dt: number, pose: BeamPose, target: Vector3) {
      now += dt
      updateTelegraph(pose, target)
    },
    startFire() {
      clearBeam()
      startLaserSound()
      phaseStarted = now
    },
    fire(dt: number, pose: BeamPose, target: Vector3, takeDamage: (damage: number) => void) {
      now += dt
      if (now - phaseStarted >= laser.duration - 1e-9) {
        const blocked = readFireResult(takeDamage)
        clearBeam()
        return { finished: true, blocked, contact: undefined }
      }
      return { finished: false, ...updateFireBeam(pose.origin, target, takeDamage) }
    }
  }

  function update(
    dt: number, player: Vector3, target: Vector3, heldWeapon: DraftWeapon, aim: (mode: LaserMode) => WeaponPose
  ): void {
    if (player.z <= entryZ) {
      if (phaseIndex !== -1) reset()
      flyTo(homePosition, dt)
      aim('idle')
      return
    }

    if (excludedWeapon !== heldWeapon) {
      reset()
      excludedWeapon = heldWeapon
      for (const weapon of Object.keys(attackPhases) as DraftWeapon[]) {
        if (weapon !== heldWeapon) phases.push(...attackPhases[weapon])
      }
    }

    now += dt
    let entered = false
    const previous = phases[phaseIndex]
    const timedOut = previous && 'duration' in previous && now - phaseStarted + 1e-9 >= previous.duration
    const pauseComplete = (previous?.kind === 'pause' || previous?.kind === 'mines-pause') &&
      !waitingForMines && now + 1e-9 >= pauseUntil
    if (!previous || timedOut || pauseComplete) {
      if (previous?.kind === 'laser-fire') {
        readFireResult()
        clearBeam()
        if (fight.state.phase !== FightPhase.ACTIVE) return
      }
      enterPhase()
      entered = true
      if (phases[phaseIndex].kind === 'mines-move') mineDestination = getArenaSector(player).anchor
    }

    if (phases[phaseIndex].kind === 'laser-select') {
      if (entered) startProbes(target)
      if (now - phaseStarted >= laser.queryTimeout || probes.every(probe => RaycastResult.has(probe.entity))) {
        const destination = openSector()
        clearProbes()
        if (destination) {
          laserDestination = destination
          enterPhase()
        } else {
          enterPhase(phases.findIndex(phase => phase.kind === 'laser-return'))
        }
        entered = true
      }
    }

    const travelPhase = phases[phaseIndex].kind
    if (travelPhase === 'mines-move' || travelPhase === 'laser-move' || travelPhase === 'laser-return') {
      const destination = travelPhase === 'mines-move' ? mineDestination
        : travelPhase === 'laser-move' ? laserDestination : homePosition
      if (flyTo(destination, dt)) {
        enterPhase()
        entered = true
      }
    } else if (travelPhase !== 'mines' && travelPhase !== 'laser-aim' && travelPhase !== 'laser-fire') {
      flyTo(homePosition, dt)
    }

    const phase = phases[phaseIndex].kind
    const mode = phase === 'laser-aim' ? 'telegraph' : phase === 'laser-fire' ? 'fire' : 'idle'
    const pose = aim(mode)
    if (mode === 'telegraph') updateTelegraph(pose.laser, target)
    if (mode === 'fire') {
      if (entered) startLaserSound()
      if (pendingBeam) {
        engine.removeEntity(pendingBeam.entity)
        pendingBeam = undefined
      }
      updateFireBeam(pose.laser.origin, target)
    }
    if (fight.state.phase !== FightPhase.ACTIVE) return
    mortarAttack.update(now, player, pose.mortar, entered && phase === 'mortar')
    if (fight.state.phase !== FightPhase.ACTIVE) return
    if (entered && phase === 'mines') mineAttack.spawn(pose.mines, pose.ringRight, now)
    mineAttack.update(dt, now, player)
    if (waitingForMines && !mineAttack.hasActiveMines()) {
      waitingForMines = false
      pauseUntil = Math.max(pauseUntil, now + mineClearPause)
    }
    flashes.update(now)
  }

  return { update, reset, tutorialLaser, hasMine: mineAttack.hasMine, status: () => phases[phaseIndex]?.label }
}
