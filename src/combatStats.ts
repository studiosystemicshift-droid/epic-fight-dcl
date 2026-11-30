export interface CombatStats {
  fightDurationSec: number
  damageTaken: number
  shotsFired: number
  shotsHit: number
  deaths: number
}

export function calculateVictoryRank({ damageTaken, fightDurationSec, deaths }: CombatStats) {
  const score = Math.max(0, Math.min(100, Math.round(100
    - Math.min(45, damageTaken * .5)
    - Math.min(35, Math.max(0, fightDurationSec - 120) * .35)
    - deaths * 25)))
  const rank = score >= 85 && deaths === 0 ? 'S' : score >= 70 ? 'A' : score >= 50 ? 'B' : 'C'
  return { score, rank } as const
}

const emptyStats = (): CombatStats => ({ fightDurationSec: 0, damageTaken: 0, shotsFired: 0, shotsHit: 0, deaths: 0 })
export type RecordShot = () => (() => void)

export function createCombatStats() {
  let stats = emptyStats()
  let running = false

  function start(): void {
    stats = emptyStats()
    running = true
  }

  function recordDamage(amount: number, died: boolean): void {
    if (!running) return
    stats.damageTaken += amount
    if (died) stats.deaths++
  }

  const recordShot: RecordShot = () => {
    if (!running) return () => {}
    const run = stats
    run.shotsFired++
    let hit = false
    return () => {
      if (!running || run !== stats || hit) return
      hit = true
      run.shotsHit++
    }
  }

  function finish(playerHp: number) {
    running = false
    return {
      ...stats, ...calculateVictoryRank(stats), playerHp,
      accuracyPercent: stats.shotsFired > 0 ? Math.round(stats.shotsHit / stats.shotsFired * 100) : 0
    }
  }

  return {
    start, recordDamage, recordShot, finish,
    advance: (dt: number) => { if (running) stats.fightDurationSec += dt },
    status: () => ({ ...stats })
  }
}

export type VictoryResult = ReturnType<ReturnType<typeof createCombatStats>['finish']>
