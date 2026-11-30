import {
  CORE_MAX_HP, CoreId, DRAFT_WEAPONS, DraftWeapon,
  MAIN_CORE_HEAL_HP, MAIN_CORE_IDS, PLAYER, PlayerWeapon, REACTOR
} from './config'
import type { HealPlayer } from './healFeedback'

export enum FightPhase {
  ACTIVE = 'ACTIVE',
  VICTORY = 'VICTORY',
  DEFEAT = 'DEFEAT'
}

export interface FightState {
  phase: FightPhase
  playerHp: number
  bossHp: number
  coreHp: Record<CoreId, number>
  weapon: PlayerWeapon
  turretHp: Record<DraftWeapon, number>
  turretUsed: Record<DraftWeapon, boolean>
}

function initialWeapons(): Pick<FightState, 'weapon' | 'turretHp' | 'turretUsed'> {
  const max = REACTOR.turretMaxHp
  return {
    weapon: 'basic',
    turretHp: { mortar: max, laser: max, mines: max },
    turretUsed: { mortar: false, laser: false, mines: false }
  }
}

function initialState(): FightState {
  return {
    phase: FightPhase.ACTIVE,
    playerHp: PLAYER.maxHp,
    bossHp: REACTOR.maxHp,
    coreHp: { ...CORE_MAX_HP },
    ...initialWeapons()
  }
}

export function mainCoresRemaining(state: FightState): number {
  return MAIN_CORE_IDS.filter(id => state.coreHp[id] > 0).length
}

export function draftOpen(state: FightState): boolean {
  return state.phase === FightPhase.ACTIVE && state.weapon === 'basic' && mainCoresRemaining(state) > 0
}

export function canDraftTurret(state: FightState, turret: DraftWeapon): boolean {
  return draftOpen(state) && !state.turretUsed[turret]
}

export function createFight(heal: HealPlayer, recordDamage?: (amount: number, died: boolean) => void) {
  const state = initialState()

  function canDamage(amount: number): boolean {
    return state.phase === FightPhase.ACTIVE && Number.isFinite(amount) && amount > 0
  }

  function finish(phase: FightPhase): void {
    state.phase = phase
    state.weapon = 'basic'
  }

  function healPlayer(targetHp: number): void {
    state.playerHp = heal(state.playerHp, targetHp)
  }

  function applyCoreDamage(id: CoreId, amount: number, weapon: PlayerWeapon): boolean {
    if (!canDamage(amount) || state.coreHp[id] === 0 || state.weapon !== weapon) return false
    if (weapon === 'basic' || DRAFT_WEAPONS[weapon].core !== id) return false

    state.coreHp[id] = Math.max(0, state.coreHp[id] - amount)
    if (state.coreHp[id] === 0) {
      state.turretUsed[weapon] = true
      state.weapon = 'basic'
      if (state.playerHp > 0) healPlayer(state.playerHp + MAIN_CORE_HEAL_HP)
    }
    return true
  }

  function applyTurretDamage(turret: DraftWeapon, amount: number): boolean {
    if (!canDamage(amount) || !canDraftTurret(state, turret)) return false
    state.turretHp[turret] = Math.max(0, state.turretHp[turret] - amount)
    if (state.turretHp[turret] === 0) state.weapon = turret
    return true
  }

  function applyBossDamage(amount: number): boolean {
    if (!canDamage(amount) || state.weapon !== 'basic' || mainCoresRemaining(state) > 0) return false
    state.bossHp = Math.max(0, state.bossHp - amount)
    if (state.bossHp === 0) finish(FightPhase.VICTORY)
    return true
  }

  function applyPlayerDamage(amount: number): void {
    if (!canDamage(amount)) return
    const oldHp = state.playerHp
    state.playerHp = Math.max(0, oldHp - amount)
    recordDamage?.(oldHp - state.playerHp, state.playerHp === 0)
    if (state.playerHp === 0) finish(FightPhase.DEFEAT)
  }

  function reset(): void {
    Object.assign(state, initialState(), { playerHp: heal(state.playerHp, PLAYER.maxHp) })
  }

  return { state, applyCoreDamage, applyTurretDamage, applyBossDamage, applyPlayerDamage, healPlayer, reset }
}

export type Fight = ReturnType<typeof createFight>
