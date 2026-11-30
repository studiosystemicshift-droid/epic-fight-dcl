import { AvatarLocomotionSettings, engine, InputAction, inputSystem, PointerEventType, Transform } from '@dcl/sdk/ecs'
import { createAirlockGate } from './arena'
import { gameAudio } from './audio'
import { ARENA_PLACEMENT } from './arenaAssets'
import { createMovementTutorial, isInAirlock } from './tutorial'
import { createHeldModels } from './modelVisuals'
import { createBoss } from './boss'
import { createShieldTutorial } from './tutorialShield'
import { createCores, createExamCore } from './cores'
import { MAIN_CORE_IDS, PLAYER, PLAYER_MOVEMENT } from './config'
import { createCombatStats, type VictoryResult } from './combatStats'
import { createCheckpointTravel, type CombatCheckpoint, type TravelReason } from './checkpointTravel'
import { createHealFeedback } from './healFeedback'
import { createPhase2Arsenal } from './phase2Arsenal'
import { createPhase2Boss } from './phase2Boss'
import { createPhase2Coliseum } from './phase2Coliseum'
import { createPhase2Turrets } from './phase2Turrets'
import { createPlayer } from './player'
import { setupPreviewHud } from './previewHud'
import { createFight, FightPhase } from './state'

const victoryTransferDelay = 1.75
const finalVictoryDelay = 1.2
const healFeedback = createHealFeedback()
const combatStats = createCombatStats()
const fight = createFight(healFeedback.healPlayer, combatStats.recordDamage)
export const applyPlayerDamage = fight.applyPlayerDamage

export function main(): void {
  AvatarLocomotionSettings.createOrReplace(engine.PlayerEntity, PLAYER_MOVEMENT)
  gameAudio.playMusic('tutorial')
  const wallBuffers = new Set<number>()
  const airlockGate = createAirlockGate(wallBuffers)
  const movementTutorial = createMovementTutorial()
  const cores = createCores(fight)
  const examCore = createExamCore()
  const coliseum = createPhase2Coliseum()
  const phase2Boss = createPhase2Boss(healFeedback.healPlayer, combatStats.recordDamage)
  let inspectingColiseum = false
  let hallUnlocked = false
  const player = createPlayer(wallBuffers, {
    canShoot: () => {
      if (inspectingColiseum || fight.state.phase !== FightPhase.ACTIVE) return false
      if (hallUnlocked) return true
      const position = Transform.getOrNull(engine.PlayerEntity)?.position
      return examCore.ready() && position !== undefined && isInAirlock(position)
    },
    weapon: () => inspectingColiseum ? 'basic' : fight.state.weapon,
    recordShot: combatStats.recordShot,
    isArmor: cores.isArmor,
    traceBoss: (from, to) => hallUnlocked ? boss.traceBoss(from, to) : undefined,
    isVulnerableBossPart: id => hallUnlocked && boss.isVulnerablePart(id),
    isCorePart: entity => cores.isCorePart(entity) || examCore.isPart(entity),
    traceCore: (from, to, weapon) => hallUnlocked ? cores.trace(from, to, weapon) : examCore.trace(from, to),
    blastCore: (weapon, at, approach, radius) => hallUnlocked ? cores.blast(weapon, at, approach, radius) : undefined,
    hit: (entityId, damage, weapon, from, at) => {
      if (inspectingColiseum) return false
      if (!hallUnlocked) {
        examCore.hit(entityId, damage, weapon)
        return false
      }
      const bossHp = fight.state.bossHp
      const coreHp = MAIN_CORE_IDS.map(id => fight.state.coreHp[id])
      if (!boss.hit(entityId, damage, weapon)) cores.hit(entityId, damage, weapon, from, at)
      return fight.state.bossHp < bossHp || MAIN_CORE_IDS.some((id, i) => fight.state.coreHp[id] < coreHp[i])
    }
  })

  const boss = createBoss(fight, wallBuffers, player.blocksFrom, player.shieldContactDistance)
  const shieldTutorial = createShieldTutorial(player, boss, attackDamage => {
    const damage = Math.min(attackDamage, 5, fight.state.playerHp - 1)
    if (damage > 0) fight.applyPlayerDamage(damage)
  }, {
    start() {
      player.resetShots()
      boss.setTutorialActive(true)
    },
    beginExam() {
      airlockGate.setExamBarrier(true)
      airlockGate.setAirlockGateOpen(true)
      examCore.start()
    },
    endExam() {
      fight.healPlayer(PLAYER.maxHp)
      airlockGate.setExamBarrier(false)
    },
    complete() {
      hallUnlocked = true
      boss.setTutorialActive(false)
      gameAudio.playMusic('phase1')
      combatStats.start()
    },
    examHealth: examCore.status
  })
  const phase2Arsenal = createPhase2Arsenal(phase2Boss, combatStats.recordShot)
  const phase2Turrets = createPhase2Turrets({
    round: () => phase2Boss.status().round,
    center: phase2Boss.center,
    running: phase2Boss.running,
    takeDamage: phase2Boss.takeDamage,
    blocksFrom: player.blocksFrom,
    shieldContactDistance: player.shieldContactDistance
  })
  const showHeldModels = createHeldModels('Player')
  let coliseumRestartRequested = false
  let finale: { result: VictoryResult; remaining: number; returning: boolean } | undefined

  function restoreHall(): void {
    inspectingColiseum = false
    phase2Boss.update(0, undefined)
    fight.reset()
    cores.reset()
    boss.setEncounterVisible(true)
    boss.reset()
  }

  const checkpointTravel = createCheckpointTravel(coliseum.moveTo, coliseum.ready, coliseum.arrivingAt,
    (destination, reason, position) => {
      player.resetCombat()
      if (destination === 'phase1') {
        restoreHall()
        gameAudio.playMusic('phase1')
        if (reason === 'rematch') {
          combatStats.start()
          finale = undefined
        }
      } else {
        const entering = !inspectingColiseum
        inspectingColiseum = true
        boss.setEncounterVisible(false)
        if (entering) {
          phase2Boss.update(0, position)
          healFeedback.showHealing(fight.state.playerHp, PLAYER.maxHp)
        } else phase2Boss.restart()
        gameAudio.playMusic('phase2')
      }
      if (reason !== 'advance') healFeedback.clear()
    },
    () => {
      if (finale) finale.returning = false
      player.setFrozen(false)
    }
  )

  function travelTo(destination: CombatCheckpoint, reason: TravelReason, delay = 0): void {
    if (checkpointTravel.active()) return
    gameAudio.stopEffects()
    player.resetCombat()
    boss.stopAttacks()
    if (destination === 'phase1') boss.setEncounterVisible(false)
    phase2Arsenal.reset()
    phase2Turrets.reset()
    showHeldModels()
    player.setFrozen(true)
    checkpointTravel.start(destination, reason, delay)
  }

  function finishFinalFight(): boolean {
    const { outcome, hp } = phase2Boss.status()
    if (outcome !== 'victory') return false
    finale = { result: combatStats.finish(hp), remaining: finalVictoryDelay, returning: false }
    gameAudio.stopMusic()
    gameAudio.stopEffect('mortar')
    phase2Turrets.reset()
    phase2Arsenal.clear()
    player.resetCombat()
    boss.stopAttacks()
    showHeldModels()
    return true
  }

  function resetToPhaseOne(): void {
    const ending = finale
    if (!ending || ending.remaining > 1e-9 || ending.returning) return
    ending.returning = true
    travelTo('phase1', 'rematch')
  }

  setupPreviewHud(player, fight.state, boss.attackStatus, () => {
    if (hallUnlocked && !inspectingColiseum && fight.state.phase === FightPhase.DEFEAT) travelTo('phase1', 'respawn')
  }, () => inspectingColiseum
    ? { eye: phase2Boss.status(), arsenal: phase2Arsenal.status(), turrets: phase2Turrets.status() } : undefined, () => {
    coliseumRestartRequested = true
  }, movementTutorial.status, shieldTutorial.status, healFeedback.status, () => finale, resetToPhaseOne)

  engine.addSystem(dt => {
    gameAudio.update(dt)
    healFeedback.update(dt)
    const position = Transform.getOrNull(engine.PlayerEntity)?.position

    if (finale && !checkpointTravel.active()) {
      finale.remaining = Math.max(0, finale.remaining - dt)
      if (inputSystem.isTriggered(InputAction.IA_PRIMARY, PointerEventType.PET_DOWN)) resetToPhaseOne()
      if (!checkpointTravel.active()) return
    }
    if (!finale && inspectingColiseum && finishFinalFight()) return
    combatStats.advance(dt)
    if (checkpointTravel.active()) {
      checkpointTravel.update(dt, position)
      return
    }

    if (inspectingColiseum) {
      if (!position && phase2Boss.running() && !coliseumRestartRequested) return
      if (!phase2Boss.running() || (position && !coliseum.contains(position))) {
        coliseumRestartRequested = false
        travelTo('phase2', 'respawn')
      } else if (coliseumRestartRequested) {
        coliseumRestartRequested = false
        travelTo('phase2', 'restart')
      }
    } else if (hallUnlocked && (fight.state.phase === FightPhase.DEFEAT ||
      (position && position.y < ARENA_PLACEMENT.floorY - 2 && fight.state.phase === FightPhase.ACTIVE))) {
      travelTo('phase1', 'respawn')
    } else if (hallUnlocked && fight.state.phase === FightPhase.VICTORY) {
      travelTo('phase2', 'advance', victoryTransferDelay)
      return
    }
    if (checkpointTravel.active()) {
      checkpointTravel.update(0, position)
      return
    }

    const coliseumPlayer = inspectingColiseum ? position : undefined
    const phase1Player = !inspectingColiseum && fight.state.phase === FightPhase.ACTIVE ? position : undefined
    const airlockPlayer = !hallUnlocked && phase1Player && isInAirlock(phase1Player) ? phase1Player : undefined
    const aimOrigin = movementTutorial.status().phase === 'aim_complete'
      ? movementTutorial.eyePosition() : undefined
    movementTutorial.update(dt, airlockPlayer)
    const frozen = airlockPlayer !== undefined && shieldTutorial.frozen()
    player.setFrozen(frozen, frozen && shieldTutorial.jumpFreeze())
    if (!frozen) player.update(dt)
    shieldTutorial.update(dt, airlockPlayer, aimOrigin, phase1Player)
    const stillFrozen = airlockPlayer !== undefined && shieldTutorial.frozen()
    player.setFrozen(stillFrozen, stillFrozen && shieldTutorial.jumpFreeze())
    if (frozen || stillFrozen) return
    airlockGate.update(dt)
    examCore.update(dt)

    if (coliseumPlayer) {
      const turretHold = phase2Boss.update(dt, coliseumPlayer)
      phase2Arsenal.update(dt, coliseumPlayer)
      if (finishFinalFight()) return
      phase2Turrets.update(dt, coliseumPlayer, phase2Boss.canStartPattern() ? turretHold : Infinity)
      if (!phase2Boss.running()) {
        travelTo('phase2', 'respawn')
        checkpointTravel.update(0, position)
        return
      }
    } else if (!inspectingColiseum) {
      cores.update(dt)
      boss.update(dt)
      if (hallUnlocked && fight.state.phase === FightPhase.DEFEAT) {
        travelTo('phase1', 'respawn')
        checkpointTravel.update(0, position)
        return
      }
      if (hallUnlocked && fight.state.phase === FightPhase.VICTORY) {
        travelTo('phase2', 'advance', victoryTransferDelay)
        return
      }
    }

    const held = inspectingColiseum ? phase2Arsenal.status().weapon : fight.state.weapon
    showHeldModels(held === 'mines' ? 'mine' : held)
  })
}
