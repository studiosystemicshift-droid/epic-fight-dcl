import { engine, Entity, Material, MaterialTransparencyMode, MeshRenderer, Name, Transform } from '@dcl/sdk/ecs'
import { Color3, Color4, Vector3 } from '@dcl/sdk/math'
import { ARENA_PLACEMENT } from './arenaAssets'

export const mainHall = ARENA_PLACEMENT.mainHall

const diskThickness = 0.014

export function groundDiskScale(diameter: number): Vector3 {
  return Vector3.create(diameter, diskThickness, diameter)
}

export function groundDisk(name: string, at: Vector3, diameter: number, alpha: number, intensity: number): Entity {
  const entity = engine.addEntity()
  Name.create(entity, { value: name })
  Transform.create(entity, { position: at, scale: groundDiskScale(diameter) })
  MeshRenderer.setCylinder(entity, 0.5, 0.5)
  Material.setPbrMaterial(entity, {
    albedoColor: Color4.create(1, 0.55, 0.12, alpha),
    emissiveColor: Color3.create(1, 0.48, 0.08),
    emissiveIntensity: intensity,
    transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
  })
  return entity
}

export function createGroundFlashes(floor = ARENA_PLACEMENT.floorY) {
  const expiry = new Map<Entity, number>()

  function flash(name: string, at: Vector3, radius: number, now: number, duration: number): void {
    const position = Vector3.create(at.x, floor + 0.06, at.z)
    const entity = groundDisk(name, position, radius * 2, 0.7, 3)
    expiry.set(entity, now + duration)
  }

  function update(now: number): void {
    for (const [entity, end] of expiry) {
      if (now + 1e-9 < end) continue
      engine.removeEntity(entity)
      expiry.delete(entity)
    }
  }

  function clear(): void {
    for (const entity of expiry.keys()) engine.removeEntity(entity)
    expiry.clear()
  }

  return { flash, update, clear }
}

export type GroundFlash = ReturnType<typeof createGroundFlashes>['flash']
