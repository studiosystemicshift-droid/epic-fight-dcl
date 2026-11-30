import { engine, Entity, Name, Transform } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import { createBossShield } from './coreShields'
import type { ExamWeapon } from './phase2Boss'

export function createPhase2Barriers(parent: Entity, eyeRadius: number) {
  const root = engine.addEntity()
  Name.create(root, { value: 'Phase2_Eye_Barriers' })
  const offset = Vector3.create(0, -eyeRadius, 0)
  Transform.create(root, { parent, position: offset, scale: Vector3.One() })
  const size = .62
  const shields = {
    laser: createBossShield('Phase2_Laser', 'laser', root, size),
    mine: createBossShield('Phase2_Mine', 'mines', root, size),
    mortar: createBossShield('Phase2_Mortar', 'mortar', root, size)
  }
  for (const shield of Object.values(shields)) shield.setActive(false)
  let active: ExamWeapon | undefined

  return {
    setActive(weapon: ExamWeapon | undefined) {
      if (active === weapon) return
      if (active) shields[active].setActive(false)
      active = weapon
      if (active) shields[active].setActive(true)
    },
    update(dt: number) {
      if (active) shields[active].update(dt)
    },
    ricochet() {
      if (active) shields[active].ricochet()
    },
    trace(eye: Vector3, start: Vector3, end: Vector3): number {
      return active ? shields[active].trace(Vector3.add(eye, offset), start, end) : Infinity
    }
  }
}
