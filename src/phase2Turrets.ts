import { engine, Entity, GltfNodeModifiers, Name, Transform } from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { gameAudio } from './audio'
import { createBossLaserBeam } from './bossAttacks'
import { createGroundFlashes } from './bossGround'
import { createMortarAttack } from './bossMortar'
import { BOSS_ATTACKS, mortarFlightTime, PLAYER_MOVEMENT } from './config'
import { coliseumWallDistance, examWeapons } from './phase2Boss'
import { COLISEUM_POSITION } from './phase2Coliseum'
import { coliseumTurretAnchors } from './coliseumCollision'
import { aimForward, authoredWeapons, AuthoredWeapon, muzzlePosition } from './authoredWeapons'
import { visual, showVisual } from './modelVisuals'
import { flat } from './phase2MineGeometry'
import { clearMineLane, createPhase2EnemyMines } from './phase2Mines'

const epsilon = 1e-8
const { laser: laserTiming, mortar: mortarTiming } = BOSS_ATTACKS
const lastMortarImpact = (mortarTiming.volleySize - 1) * mortarTiming.shotInterval + mortarFlightTime
const mineStep = .025
const laserPhase = { kind: 'laser', duration: laserTiming.telegraph + laserTiming.duration } as const
const quietPhase = { kind: 'pause', duration: 3.2 } as const
const mortarPhase = { kind: 'mortar' } as const
const attackPatterns = {
  clamp: [mortarPhase, laserPhase, quietPhase],
  pincers: [laserPhase, { kind: 'mine' }, quietPhase],
  doubleBarrier: [{ kind: 'mine' }, mortarPhase, quietPhase],
  carpet: [mortarPhase, mortarPhase, quietPhase]
} as const
type PatternName = keyof typeof attackPatterns
type PatternSequence = readonly [PatternName, ...PatternName[]]
const roundPatterns = [
  ['clamp', 'pincers'],
  ['pincers', 'clamp', 'pincers'],
  ['doubleBarrier', 'pincers', 'doubleBarrier'],
  ['carpet', 'clamp', 'doubleBarrier']
] as const satisfies readonly PatternSequence[]

interface TurretTarget {
  round(): number
  center(): Vector3
  running(): boolean
  takeDamage(damage: number): void
  blocksFrom(source: Vector3): boolean
  shieldContactDistance(source: Vector3, target: Vector3): number | undefined
}

interface PatternStep {
  pattern: PatternName
  index: number
  elapsed: number
  turret?: number
  ticks: number
  shieldSoundPlayed?: boolean
}

const torso = (player: Vector3) => Vector3.add(player, Vector3.create(0, 1.3, 0))

export function createPhase2Turrets(target: TurretTarget, sequenceOverride?: PatternSequence) {
  const gunSizes = { laser: 1.35, mine: 1.2, mortar: 1.35 }
  const gunOrder = ['laser', 'mortar', 'mine'] as const
  const turrets = coliseumTurretAnchors.map((offset, i) => {
    const surface = Vector3.add(COLISEUM_POSITION, offset)
    const inward = Vector3.normalize(flat(Vector3.negate(offset)))
    const position = Vector3.add(surface, Vector3.scale(inward, .58))
    const suffix = String(i + 1).padStart(2, '0')
    const anchor = engine.addEntity()
    Name.create(anchor, { value: 'Phase2_Turret_' + suffix })
    Transform.create(anchor, { position, scale: Vector3.One() })
    const defaultGun = gunOrder[i % gunOrder.length]
    function gun(kind: AuthoredWeapon) {
      const size = gunSizes[kind]
      return visual('Phase2_Turret_' + kind + '_' + suffix, authoredWeapons[kind].asset, position, {
        scale: Vector3.create(size, size, size), visible: kind === defaultGun
      })
    }
    const heads = { laser: gun('laser'), mortar: gun('mortar'), mine: gun('mine') }
    aimHead(heads[defaultGun], defaultGun, position, Vector3.add(position, Vector3.scale(inward, 25)))
    return { position, heads, defaultGun, gun: defaultGun as AuthoredWeapon }
  })
  const laser = createBossLaserBeam('Phase2_Enemy_Laser')
  const flashes = createGroundFlashes(COLISEUM_POSITION.y)
  const mines = createPhase2EnemyMines(target, flashes.flash)
  let mortarImpacts = 0
  const mortar = createMortarAttack({
    ...target, prefix: 'Phase2_Enemy', center: COLISEUM_POSITION,
    flash(...args) {
      flashes.flash(...args)
      mortarImpacts++
    },
    clampTarget(x, z) {
      const offset = Vector3.create(x - COLISEUM_POSITION.x, 0, z - COLISEUM_POSITION.z)
      const distance = Vector3.length(offset)
      if (distance <= epsilon) return COLISEUM_POSITION
      const direction = Vector3.scale(offset, 1 / distance)
      const limit = coliseumWallDistance(COLISEUM_POSITION, direction, mortarTiming.blastRadius)
      return Vector3.add(COLISEUM_POSITION, Vector3.scale(direction, Math.min(distance, limit)))
    }
  })

  let elapsed = 0
  let mountIndex = 0
  let patternIndex = 0
  let scheduledRound = 0
  let previousPlayer: Vector3 | undefined
  let step: PatternStep | undefined
  let mortarMuzzle = COLISEUM_POSITION
  let started = 0

  function aimHead(entity: Entity, gun: AuthoredWeapon, surface: Vector3, at: Vector3): Vector3 {
    const size = gunSizes[gun]
    const transform = Transform.getMutable(entity)
    // Lifting by the rotated mesh's lowest vertex keeps the stock seated as the barrel tilts.
    let pivot = surface
    for (let i = 0; i < 4; i++) {
      const rotation = aimForward(Vector3.subtract(at, pivot))
      const up = Vector3.rotate(Vector3.Up(), Quaternion.create(-rotation.x, -rotation.y, -rotation.z, rotation.w))
      let depth = Infinity
      for (const [x, y, z] of authoredWeapons[gun].hull) depth = Math.min(depth, x * up.x + y * up.y + z * up.z)
      pivot = Vector3.subtract(surface, Vector3.create(0, size * depth, 0))
      transform.rotation = rotation
    }
    transform.position = pivot
    return muzzlePosition(gun, size, pivot, Vector3.rotate(Vector3.Forward(), transform.rotation))
  }

  function showGun(turret: typeof turrets[number], gun: AuthoredWeapon): void {
    turret.gun = gun
    for (const kind of gunOrder) showVisual(turret.heads[kind], kind === gun)
  }

  function tintGun(entity: Entity, gun: AuthoredWeapon): void {
    const color = Color3.fromHexString(examWeapons[gun].color)
    GltfNodeModifiers.createOrReplace(entity, {
      modifiers: [{ path: '', material: { material: { $case: 'pbr', pbr: {
        albedoColor: Color4.create(color.r * .3, color.g * .3, color.b * .3, 1),
        emissiveColor: color, emissiveIntensity: 1.3
      } } } }]
    })
  }

  function clearStep(): void {
    if (step?.turret !== undefined) {
      if (attackPatterns[step.pattern][step.index].kind === 'laser') gameAudio.stopEffect('bossLaser')
      const turret = turrets[step.turret]
      GltfNodeModifiers.deleteFrom(turret.heads[turret.gun])
      showGun(turret, turret.defaultGun)
    }
    step = undefined
    laser.setBeamVisible(false)
  }

  function reset(): void {
    clearStep()
    elapsed = mountIndex = patternIndex = scheduledRound = started = mortarImpacts = 0
    previousPlayer = undefined
    mortar.clear()
    mines.clear()
    flashes.clear()
  }

  function selectMineTurret(player: Vector3, previous: number | undefined): number {
    const eye = target.center()
    const towardEye = flat(Vector3.subtract(eye, player))
    let best = mountIndex % turrets.length
    let bestPriority = -1
    let score = -Infinity
    for (const [index, { position }] of turrets.entries()) {
      const direction = flat(Vector3.subtract(position, player))
      const length = Vector3.length(direction)
      if (length <= epsilon) continue
      const alignment = Vector3.dot(towardEye, direction) / length
      const priority = (clearMineLane(position, player, eye) ? 2 : 0) + (index === previous ? 0 : 1)
      if (priority > bestPriority || (priority === bestPriority && alignment > score)) {
        best = index
        bestPriority = priority
        score = alignment
      }
    }
    return best
  }

  function beginPattern(player: Vector3): PatternStep {
    const round = target.round()
    const sequence = sequenceOverride ?? roundPatterns[round - 1]
    patternIndex = round === scheduledRound ? (patternIndex + 1) % sequence.length : 0
    scheduledRound = round
    return enter(sequence[patternIndex], 0, player)
  }

  function enter(pattern: PatternName, index: number, player: Vector3): PatternStep {
    const previousTurret = step?.turret
    clearStep()
    const current: PatternStep = { pattern, index, elapsed: 0, ticks: 0 }
    step = current
    const { kind } = attackPatterns[pattern][index]
    if (kind === 'pause') return current

    if (kind !== 'mine' && mountIndex % turrets.length === previousTurret) mountIndex++
    const turret = kind === 'mine' ? selectMineTurret(player, previousTurret) : mountIndex++ % turrets.length
    current.turret = turret
    const mount = turrets[turret]
    showGun(mount, kind)
    const muzzle = aimHead(mount.heads[kind], kind, mount.position, torso(player))
    tintGun(mount.heads[kind], kind)
    started++
    if (kind === 'mortar') {
      mortarImpacts = 0
      mortarMuzzle = muzzle
      mortar.update(elapsed, player, mortarMuzzle, true)
    } else if (kind === 'mine') {
      mines.launch(muzzle, elapsed)
    } else {
      aimLaser(current, turret, player)
    }
    return current
  }

  function aimLaser(attack: PatternStep, turret: number, player: Vector3): void {
    const { position, heads } = turrets[turret]
    const body = torso(player)
    const origin = aimHead(heads.laser, 'laser', position, body)
    const offset = Vector3.subtract(body, origin)
    const length = Vector3.length(offset)
    const direction = length > epsilon ? Vector3.scale(offset, 1 / length) : Vector3.Forward()
    const up = Math.abs(direction.y) > .999 ? Vector3.Right() : Vector3.Up()
    const rotation = Quaternion.fromLookAt(direction, Vector3.Zero(), up)
    const active = attack.elapsed + epsilon >= laserTiming.telegraph
    const shield = active ? target.shieldContactDistance(origin, body) : undefined
    laser.drawBeam({ origin, direction, rotation }, Math.min(length, shield ?? Infinity),
      active ? laserTiming.fireWidth : laserTiming.warningWidth)
    if (!active) return

    const fireTime = attack.elapsed - laserTiming.telegraph
    while (attack.ticks * laserTiming.tick < laserTiming.duration - epsilon &&
           attack.ticks * laserTiming.tick <= fireTime + epsilon && target.running()) {
      if (attack.ticks === 0) gameAudio.play('bossLaser')
      attack.ticks++
      if (shield !== undefined && !attack.shieldSoundPlayed) {
        attack.shieldSoundPlayed = true
        gameAudio.play('shieldBlock')
      }
      if (shield === undefined && !target.blocksFrom(origin)) target.takeDamage(laserTiming.damage)
    }
  }

  function update(dt: number, player: Vector3, startDelay = 0): void {
    const mayAttack = target.running() && Number.isFinite(startDelay)
    if (step && (!mayAttack || scheduledRound !== target.round())) reset()
    for (const mount of turrets) {
      aimHead(mount.heads[mount.gun], mount.gun, mount.position, torso(player))
    }
    if (!mayAttack || dt <= 0 || startDelay > dt + epsilon) return

    const prior = previousPlayer &&
      Vector3.length(flat(Vector3.subtract(player, previousPlayer))) <= PLAYER_MOVEMENT.runSpeed * dt + .1
      ? previousPlayer : player
    previousPlayer = Vector3.clone(player)

    let left = Math.max(0, dt - startDelay)
    let current = step ?? beginPattern(player)
    while (left > epsilon && target.running()) {
      const phases = attackPatterns[current.pattern]
      const phase = phases[current.index]
      const { kind } = phase
      if (kind === 'mortar' && current.turret !== undefined) {
        const { position, heads } = turrets[current.turret]
        mortarMuzzle = aimHead(heads.mortar, 'mortar', position, torso(player))
      }
      // Keep the unused part of a long frame available for the next phase.
      const deadline = kind === 'mortar' ? lastMortarImpact : kind === 'mine' ? Infinity : phase.duration
      const remaining = deadline - current.elapsed
      const slice = Math.min(left, kind === 'mine' ? mineStep : remaining > epsilon ? remaining : left)
      elapsed += slice
      current.elapsed += slice
      left -= slice
      mortar.update(elapsed, player, mortarMuzzle, false)
      if (!target.running()) break
      if (kind === 'mine') {
        const sample = Vector3.lerp(prior, player, 1 - left / dt)
        mines.update(slice, elapsed, sample)
      }
      if (!target.running()) break
      if (kind === 'laser' && current.turret !== undefined) aimLaser(current, current.turret, player)
      const complete = kind === 'mortar' ? mortarImpacts === mortarTiming.volleySize
        : kind === 'mine' ? !mines.hasActiveMines()
          : current.elapsed + epsilon >= deadline
      if (complete && target.running()) {
        const next = current.index + 1
        current = next < phases.length ? enter(current.pattern, next, player) : beginPattern(player)
      }
    }
    if (!target.running()) reset()
    else flashes.update(elapsed)
  }

  return {
    update, reset,
    status: () => {
      const turret = step?.turret
      const kind = step && attackPatterns[step.pattern][step.index].kind
      return {
        pattern: step?.pattern,
        weapon: kind === 'pause' ? undefined : kind,
        source: turret === undefined ? undefined : turrets[turret].position,
        elapsed: step?.elapsed ?? 0,
        started
      }
    }
  }
}

export type Phase2TurretStatus = ReturnType<ReturnType<typeof createPhase2Turrets>['status']>
