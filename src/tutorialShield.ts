import {
  engine, InputAction, inputSystem, Material, MeshRenderer, Name, PointerEventType,
  Transform, VisibilityComponent
} from '@dcl/sdk/ecs'
import { Color3, Color4, Vector3 } from '@dcl/sdk/math'
import type { createBoss } from './boss'
import { BOSS_ATTACKS, homePosition } from './config'
import { showVisual } from './modelVisuals'
import type { PreviewPlayer } from './player'
import { createOrdnanceTutorial } from './tutorialOrdnance'

const shieldReadyDelay = 1.35
const hover = Vector3.create(16, 7.5, 29.7)
const rise = Vector3.create(16, 20.5, 29.7)
const eyeScale = .38
const feedbackTime = .3
const targetBlocks = 3
const examPause = 2
const examWeapons = ['laser', 'mortar', 'mine'] as const
const examLabels = { laser: 'Laser', mortar: 'Mortar', mine: 'Mine' }
const torsoOffset = Vector3.create(0, 1.35, 0)
const red = Color3.fromHexString('#FF382C')
const flash = Color3.fromHexString('#FFF1AA')

type Stage = 'shield_idle' | 'shield_approach' | 'shield_charge' | 'shield_freeze' | 'shield_fire' |
  'shield_result' | 'shield_wait' | 'mortar_practice' | 'mine_practice' | 'core_exam' | 'shield_overload' | 'shield_departure' | 'shield_complete'

function smoothstep(t: number): number {
  const p = Math.max(0, Math.min(1, t))
  return p * p * (3 - 2 * p)
}

function createGlow(name: string, color: Color3) {
  const entity = engine.addEntity()
  Name.create(entity, { value: name })
  Transform.create(entity, { position: Vector3.Zero(), scale: Vector3.One() })
  MeshRenderer.setSphere(entity)
  VisibilityComponent.create(entity, { visible: false })
  return (position: Vector3, size: number, intensity: number) => {
    showVisual(entity, size > 0)
    if (size <= 0) return
    const transform = Transform.getMutable(entity)
    transform.position = position
    transform.scale = Vector3.create(size, size, size)
    Material.setPbrMaterial(entity, {
      albedoColor: Color4.create(color.r, color.g, color.b, 1),
      emissiveColor: color, emissiveIntensity: intensity, castShadows: false
    })
  }
}

export function createShieldTutorial(
  player: Pick<PreviewPlayer, 'activateTutorialShield' | 'blocksFrom' | 'status'>,
  boss: Pick<ReturnType<typeof createBoss>, 'poseForTutorial' | 'setExamHull' | 'tutorialLaser'>,
  onMiss: (damage: number) => void,
  callbacks: {
    start(): void
    beginExam(): void
    endExam(): void
    complete(): void
    examHealth(): { hp: number; maxHp: number }
  }
) {
  const laser = boss.tutorialLaser
  const ordnance = createOrdnanceTutorial(onMiss, player.blocksFrom)
  const emitter = createGlow('Tutorial_Laser_Charge_Glow', red)
  const spark = createGlow('Tutorial_Shield_Impact', flash)
  let phase: Stage = 'shield_idle'
  let elapsed = 0
  let originOfApproach = hover
  let blocks = 0
  let demonstration = true
  let visible = false
  let blocked = false
  let tookDamage = false
  let pulseTime = 0
  let shieldReadyFor = 0
  let wasShieldReady = false
  let frozenOrigin = Vector3.Zero()
  let lastTarget = hover
  let examWeaponIndex = 0
  let examPhase: 'wait' | 'charge' | 'attack' = 'wait'
  let examElapsed = 0

  function enter(next: Stage): void {
    phase = next
    elapsed = 0
    if (next === 'shield_charge') laser.clear()
    if (next === 'shield_wait') {
      shieldReadyFor = 0
      wasShieldReady = false
    }
  }

  function shieldReady(dt: number): boolean {
    const ready = player.status().shield.cooldown <= 1e-9
    shieldReadyFor = ready && wasShieldReady ? shieldReadyFor + dt : 0
    wasShieldReady = ready
    return shieldReadyFor >= shieldReadyDelay - 1e-9
  }

  function charge(dt: number, elapsed: number, pose: ReturnType<typeof boss.poseForTutorial>, target: Vector3): boolean {
    laser.charge(dt, pose.laser, target)
    const progress = Math.min(1, elapsed / BOSS_ATTACKS.laser.telegraph)
    emitter(pose.laser.origin, .12 + .24 * progress, .7 + 5 * progress)
    return progress >= 1 - 1e-9
  }

  function startFire(): void {
    emitter(Vector3.Zero(), 0, 0)
    blocked = false
    tookDamage = false
    laser.startFire()
    enter('shield_fire')
  }

  function fire(dt: number, pose: ReturnType<typeof boss.poseForTutorial>, target: Vector3): void {
    const result = laser.fire(dt, pose.laser, target, damage => {
      if (!tookDamage) onMiss(damage)
      tookDamage = true
    })
    if (result.blocked) blocked = true
    spark(result.contact ?? Vector3.Zero(), result.contact ? .4 : 0, 5)
    if (result.finished) {
      blocked = blocked && !tookDamage
      if (blocked && !demonstration) blocks++
      enter('shield_result')
    }
  }

  function beginExam(): void {
    ordnance.clear()
    boss.setExamHull(true)
    callbacks.beginExam()
    examWeaponIndex = 0
    examPhase = 'wait'
    examElapsed = examPause
    shieldReadyFor = 0
    wasShieldReady = false
    enter('core_exam')
  }

  function updateExam(dt: number, position: Vector3, target: Vector3): void {
    const pose = boss.poseForTutorial(hover, target, eyeScale)
    const weapon = examWeapons[examWeaponIndex]
    examElapsed += dt
    const ready = shieldReady(dt)
    if (examPhase === 'wait') {
      ordnance.update(dt, position, pose) // Let the previous impact flash expire.
      if (examElapsed < examPause - 1e-9 || (weapon === 'laser' && !ready)) return
      examElapsed = 0
      if (weapon === 'laser') {
        laser.clear()
        examPhase = 'charge'
        return
      }
      ordnance.begin(weapon, false)
      examPhase = 'attack'
    }

    if (examPhase === 'charge') {
      if (charge(dt, examElapsed, pose, target)) {
        emitter(Vector3.Zero(), 0, 0)
        laser.startFire()
        laser.fire(0, pose.laser, target, onMiss)
        examPhase = 'attack'
      }
      return
    }

    let finished: boolean
    if (weapon === 'laser') {
      const result = laser.fire(dt, pose.laser, target, onMiss)
      spark(result.contact ?? Vector3.Zero(), result.contact ? .4 : 0, 5)
      finished = result.finished
    } else {
      ordnance.update(dt, position, pose)
      finished = ordnance.status().phase === 'complete'
    }
    if (finished) {
      examWeaponIndex = (examWeaponIndex + 1) % examWeapons.length
      examPhase = 'wait'
      examElapsed = 0
    }
  }

  function update(
    dt: number, playerPosition: Vector3 | undefined, aimOrigin: Vector3 | undefined, phase1Position?: Vector3
  ): void {
    if (phase === 'core_exam' && callbacks.examHealth().hp === 0) {
      laser.clear()
      ordnance.clear()
      emitter(Vector3.Zero(), 0, 0)
      spark(Vector3.Zero(), 0, 0)
      callbacks.endExam()
      enter('shield_overload')
    }
    const departing = phase === 'shield_overload' || phase === 'shield_departure'
    visible = (playerPosition !== undefined || departing) && phase !== 'shield_complete'
    if (phase === 'shield_complete' || (!playerPosition && !departing)) return
    if (phase === 'shield_idle') {
      if (!aimOrigin) return
      originOfApproach = aimOrigin
      callbacks.start()
      enter('shield_approach')
    }

    pulseTime = (pulseTime + dt) % 1
    const position = phase1Position ?? playerPosition
    if (position) lastTarget = Vector3.add(position, torsoOffset)
    const target = lastTarget
    if (phase === 'core_exam' && playerPosition) {
      updateExam(dt, playerPosition, target)
      return
    }
    if (phase === 'shield_freeze' && playerPosition) {
      if (inputSystem.isTriggered(InputAction.IA_SECONDARY, PointerEventType.PET_DOWN)) {
        player.activateTutorialShield(frozenOrigin, playerPosition)
        startFire()
        fire(0, boss.poseForTutorial(hover, target, eyeScale), target)
      }
      return
    }
    if (playerPosition && (phase === 'mortar_practice' || phase === 'mine_practice')) {
      const pose = boss.poseForTutorial(hover, target, eyeScale)
      ordnance.update(dt, playerPosition, pose)
      if (ordnance.status().phase === 'complete') {
        if (phase === 'mortar_practice') {
          ordnance.begin('mine')
          enter('mine_practice')
        } else beginExam()
      }
      return
    }

    elapsed += dt
    const pose = phase === 'shield_approach' || phase === 'shield_departure'
      ? undefined : boss.poseForTutorial(hover, target, eyeScale)
    switch (phase) {
      case 'shield_approach': {
        const t = smoothstep(elapsed / .85)
        boss.poseForTutorial(Vector3.lerp(originOfApproach, hover, t), target, .48 + (eyeScale - .48) * t)
        if (elapsed >= .85 - 1e-9) enter('shield_charge')
        break
      }
      case 'shield_charge': {
        if (!pose) return
        if (charge(dt, elapsed, pose, target)) {
          if (demonstration) {
            frozenOrigin = pose.laser.origin
            enter('shield_freeze')
          } else {
            startFire()
            fire(0, pose, target)
          }
        }
        break
      }
      case 'shield_fire':
        if (pose) fire(dt, pose, target)
        break
      case 'shield_result':
        if (elapsed >= feedbackTime - 1e-9) {
          if (blocked) demonstration = false
          if (blocks >= targetBlocks) {
            ordnance.begin('mortar')
            enter('mortar_practice')
          } else enter('shield_wait')
        }
        break
      case 'shield_wait':
        if (shieldReady(dt)) enter('shield_charge')
        break
      case 'shield_overload':
        if (pose) emitter(pose.laser.origin, .38 + .17 * Math.abs(Math.sin(elapsed * 35)), 4)
        if (elapsed >= .55 - 1e-9) {
          emitter(Vector3.Zero(), 0, 0)
          enter('shield_departure')
        }
        break
      case 'shield_departure': {
        const t = smoothstep((elapsed - .65) / 1.25)
        const at = elapsed < .65
          ? Vector3.lerp(hover, rise, smoothstep(elapsed / .65))
          : Vector3.lerp(rise, homePosition, t)
        boss.poseForTutorial(at, target, eyeScale + (1 - eyeScale) * t)
        if (elapsed >= 1.9 - 1e-9) {
          enter('shield_complete')
          callbacks.complete()
        }
        break
      }
    }
  }

  return {
    update,
    frozen: () => phase === 'shield_freeze' ||
      ((phase === 'mortar_practice' || phase === 'mine_practice') && ordnance.frozen()),
    jumpFreeze: () => phase === 'mine_practice' && ordnance.jumpFreeze(),
    status: () => ({
      phase, visible, blocks, targetBlocks, demonstration, blocked, pulseTime, ordnance: ordnance.status(),
      exam: phase === 'core_exam' ? {
        ...callbacks.examHealth(),
        attack: examPhase === 'wait' ? undefined : examLabels[examWeapons[examWeaponIndex]],
        charging: examPhase === 'charge'
      } : undefined
    })
  }
}

export type ShieldTutorialStatus = ReturnType<ReturnType<typeof createShieldTutorial>['status']>
