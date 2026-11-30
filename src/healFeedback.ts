import { gameAudio } from './audio'
import { PLAYER } from './config'

export const healFeedbackDuration = 1.1

export function createHealFeedback() {
  let healFeedbackTimer = 0
  let lastHealedAmount = 0

  function showHealing(oldHp: number, newHp: number): void {
    const healedAmount = newHp - oldHp
    if (healedAmount <= 0) return
    gameAudio.play('heal')
    healFeedbackTimer = healFeedbackDuration
    lastHealedAmount = Math.round(healedAmount)
  }

  function healPlayer(oldHp: number, targetHp: number): number {
    const newHp = Math.max(oldHp, Math.min(PLAYER.maxHp, targetHp))
    showHealing(oldHp, newHp)
    return newHp
  }

  function clear(): void {
    healFeedbackTimer = lastHealedAmount = 0
  }

  function update(dt: number): void {
    if (healFeedbackTimer === 0) return
    healFeedbackTimer -= dt
    if (healFeedbackTimer <= 1e-9) clear()
  }

  return { healPlayer, showHealing, update, clear, status: () => ({ healFeedbackTimer, lastHealedAmount }) }
}

export type HealFeedbackStatus = ReturnType<ReturnType<typeof createHealFeedback>['status']>
export type HealPlayer = ReturnType<typeof createHealFeedback>['healPlayer']
