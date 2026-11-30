import { InputAction, inputSystem, PointerEventType } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import { ARENA_PLACEMENT } from './arenaAssets'
import { createGroundFlashes } from './bossGround'
import { createMineAttack, mineJumpClearance } from './bossMines'
import { createMortarAttack } from './bossMortar'
import { BOSS_ATTACKS, mortarFlightTime } from './config'

const { floorY, gate, footprint, roofUndersideY } = ARENA_PLACEMENT
const { mortar, mines } = BOSS_ATTACKS
const bounds = { minX: footprint.entryMinX, maxX: footprint.entryMaxX, minZ: footprint.minZ, maxZ: gate.z }
const mineFreezeDistance = 2
const mineRestTime = 3.5
// Keep a full combat sprint window after the guided pause.
const mortarFreezeAt = mortarFlightTime - mortar.shotInterval
const required = 3
const feedbackTime = .3
const movement = [InputAction.IA_FORWARD, InputAction.IA_BACKWARD, InputAction.IA_LEFT, InputAction.IA_RIGHT]
const epsilon = 1e-9
type Kind = 'mortar' | 'mine'
type Phase = 'ready' | 'live' | 'freeze' | 'result' | 'complete'
type OrdnancePose = { mortar: Vector3; mines: Vector3; ringRight: Vector3 }

export function createOrdnanceTutorial(takeDamage: (damage: number) => void, blocksFrom: (source: Vector3) => boolean) {
  let kind: Kind = 'mortar'
  let phase: Phase = 'ready'
  let demonstration = true
  let singleAttempt = false
  let guidedPauseUsed = false
  let jumpRequested = false
  let jumped = false
  let mineHit = false
  let successes = 0
  let now = 0
  let launchedAt = 0
  let resultAt = 0
  let groundedAt: number | undefined
  let success = false

  const flashes = createGroundFlashes()
  const mortarAttack = createMortarAttack({
    prefix: 'Tutorial',
    center: Vector3.create((bounds.minX + bounds.maxX) / 2, floorY, (bounds.minZ + bounds.maxZ) / 2),
    clampTarget: (x, z) => Vector3.create(
      Math.max(bounds.minX, Math.min(bounds.maxX, x)), floorY,
      Math.max(bounds.minZ, Math.min(bounds.maxZ, z))
    ),
    maxApex: roofUndersideY - .5,
    running: () => true,
    takeDamage,
    flash: flashes.flash,
    onImpact: hit => resolve(!hit)
  })
  const mineAttack = createMineAttack({
    prefix: 'Tutorial',
    floor: floorY,
    distanceToWall: (at, dx, dz) => {
      const r = mines.meshRadius
      const x = dx === 0 ? Infinity : ((dx > 0 ? bounds.maxX - r : bounds.minX + r) - at.x) / dx
      const z = dz === 0 ? Infinity : ((dz > 0 ? bounds.maxZ - r : bounds.minZ + r) - at.z) / dz
      return Math.max(0, Math.min(x, z))
    },
    running: () => phase !== 'freeze',
    takeDamage: damage => {
      mineHit = true
      takeDamage(damage)
    },
    blocksFrom,
    flash: flashes.flash,
    pauseDistance: () => demonstration && !guidedPauseUsed ? mineFreezeDistance : undefined,
    onPause: freeze,
    onJump: () => { jumped = true }
  })

  function clear(): void {
    mortarAttack.clear()
    mineAttack.clear()
    flashes.clear()
    phase = 'complete'
  }

  function begin(lesson: Kind, guided = true): void {
    clear()
    kind = lesson
    phase = 'ready'
    successes = 0
    singleAttempt = !guided
    demonstration = guided
    guidedPauseUsed = false
    jumpRequested = false
    now = 0
  }

  function freeze(): void {
    guidedPauseUsed = true
    phase = 'freeze'
  }

  function resolve(didSucceed: boolean): void {
    success = didSucceed
    if (success && !demonstration) successes++
    phase = singleAttempt ? 'complete' : 'result'
    resultAt = now
    groundedAt = undefined
  }

  function canStart(): boolean {
    if (kind === 'mortar') return now - launchedAt >= mortar.shotInterval - epsilon
    return groundedAt !== undefined && now - groundedAt >= mineRestTime - epsilon
  }

  function update(dt: number, player: Vector3, pose: OrdnancePose): void {
    if (phase === 'complete') {
      flashes.update(now += dt)
      return
    }
    if (phase === 'freeze') {
      if (kind === 'mortar') {
        if (movement.some(action => inputSystem.isPressed(action))) phase = 'live'
      } else {
        if (inputSystem.isTriggered(InputAction.IA_JUMP, PointerEventType.PET_DOWN)) jumpRequested = true
        // The avatar jump is native. Wait for its height to reach the scene before releasing the mine.
        if (jumpRequested && player.y > floorY + mineJumpClearance) phase = 'live'
      }
      return
    }

    if (kind === 'mortar' && phase === 'live' && demonstration && !guidedPauseUsed) {
      dt = Math.min(dt, launchedAt + mortarFreezeAt - now)
    }
    now += dt
    flashes.update(now)
    if (kind === 'mine' && phase !== 'ready') {
      if (player.y > floorY + .15) groundedAt = undefined
      else groundedAt ??= now
    }

    if (phase === 'result' && now - resultAt >= feedbackTime - epsilon) {
      if (successes === required) {
        phase = 'complete'
        return
      }
      if (canStart()) {
        if (success) demonstration = false
        phase = 'ready'
      }
    }

    const starting = phase === 'ready'
    if (starting) {
      phase = 'live'
      launchedAt = now
      jumped = false
      mineHit = false
      if (kind === 'mine') mineAttack.spawn(pose.mines, pose.ringRight, now, true)
    }

    if (kind === 'mortar') {
      mortarAttack.update(now, player, pose.mortar, starting, 1)
      if (phase === 'live' && demonstration && !guidedPauseUsed && now - launchedAt >= mortarFreezeAt - epsilon) freeze()
    } else if (phase === 'live') {
      mineAttack.update(dt, now, player)
      if (!mineAttack.hasActiveMines()) resolve(jumped && !mineHit)
    }
  }

  return {
    begin, clear, update, frozen: () => phase === 'freeze',
    jumpFreeze: () => kind === 'mine' && phase === 'freeze',
    status: () => ({ kind, phase, successes, required, demonstration, success,
      feedback: phase === 'result' && now - resultAt < feedbackTime - epsilon })
  }
}
