import { engine, InputModifier } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'

const capacity = 3
const cooldown = 4
const refillTime = 3
const sprintThreshold = 8.2
const sampleWindow = 0.1
const epsilon = 1e-9

export function createSprint() {
  let reserve = capacity
  let cooldownLeft = 0
  let active = false
  let previous: Vector3 | undefined
  let sampleTime = 0
  let sampleDistance = 0
  let frozen = false
  let jumpAllowed = false

  function blockRun(disableRun: boolean): void {
    InputModifier.createOrReplace(engine.PlayerEntity, {
      mode: InputModifier.Mode.Standard({ disableRun: disableRun || frozen, disableWalk: frozen,
        disableJog: frozen, disableJump: frozen && !jumpAllowed, disableDoubleJump: true, disableGliding: true })
    })
  }

  blockRun(false)

  function update(dt: number, position: Vector3 | undefined): void {
    if (dt <= 0) return
    const last = previous
    previous = position && Vector3.clone(position)

    if (cooldownLeft > 0) {
      cooldownLeft = Math.max(0, cooldownLeft - dt)
      if (cooldownLeft <= epsilon) {
        cooldownLeft = 0
        reserve = capacity
        blockRun(false)
      }
      return
    }

    if (!position || !last) {
      active = false
      sampleTime = 0
      sampleDistance = 0
      return
    }

    // A short window smooths repeated renderer position snapshots.
    sampleTime += dt
    sampleDistance += Math.hypot(position.x - last.x, position.z - last.z)
    if (sampleTime + epsilon < sampleWindow) return

    active = sampleDistance / sampleTime > sprintThreshold
    if (active) {
      reserve = Math.max(0, reserve - sampleTime)
      if (reserve <= epsilon) {
        reserve = 0
        cooldownLeft = cooldown
        active = false
        blockRun(true)
      }
    } else {
      reserve = Math.min(capacity, reserve + sampleTime * capacity / refillTime)
    }
    sampleTime = 0
    sampleDistance = 0
  }

  function setFrozen(value: boolean, allowJump = false): void {
    if (frozen === value && jumpAllowed === allowJump) return
    frozen = value
    jumpAllowed = allowJump
    previous = undefined
    sampleTime = 0
    sampleDistance = 0
    active = false
    blockRun(cooldownLeft > 0)
  }

  function reset(): void {
    reserve = capacity
    cooldownLeft = 0
    active = frozen = jumpAllowed = false
    previous = undefined
    sampleTime = sampleDistance = 0
    blockRun(false)
  }

  return { update, reset, setFrozen, status: () => ({ active, reserve, cooldown: cooldownLeft, cooldownMax: cooldown }) }
}
