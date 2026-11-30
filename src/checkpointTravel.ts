import { Vector3 } from '@dcl/sdk/math'

const retryDelay = 1
const arrivalTimeout = 2

export type CombatCheckpoint = 'phase1' | 'phase2'
export type TravelReason = 'advance' | 'respawn' | 'restart' | 'rematch'

export function createCheckpointTravel(
  move: (destination: CombatCheckpoint) => Promise<boolean>,
  ready: (destination: CombatCheckpoint) => boolean,
  arrived: (destination: CombatCheckpoint, position: Vector3) => boolean,
  complete: (destination: CombatCheckpoint, reason: TravelReason, position: Vector3) => void,
  rematchRejected: () => void
) {
  let trip: {
    destination: CombatCheckpoint; reason: TravelReason; remaining: number; accepted: boolean; serial: number
  } | undefined

  function start(destination: CombatCheckpoint, reason: TravelReason, delay: number): void {
    trip = { destination, reason, remaining: delay, accepted: false, serial: 0 }
  }

  function update(dt: number, position: Vector3 | undefined): void {
    const current = trip
    if (!current) return
    if (current.accepted && position && arrived(current.destination, position)) {
      trip = undefined
      complete(current.destination, current.reason, position)
      return
    }
    current.remaining = Math.max(0, current.remaining - dt)
    if (current.remaining > 1e-9 || !position || !ready(current.destination)) return
    const serial = ++current.serial
    current.remaining = arrivalTimeout
    void move(current.destination).then(success => {
      if (trip !== current || serial !== current.serial) return
      if (success) {
        current.accepted = true
        current.remaining = arrivalTimeout
      } else if (current.reason === 'rematch' && !current.accepted) {
        trip = undefined
        rematchRejected()
      } else {
        current.remaining = retryDelay
      }
    })
  }

  return { start, update, active: () => trip !== undefined }
}
