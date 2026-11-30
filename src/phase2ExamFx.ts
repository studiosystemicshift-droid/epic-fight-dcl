import { engine, Entity, Material, MeshRenderer, Name, Transform, VisibilityComponent } from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'

export function examFx(name: string, color: string, diameter: number, shape: 'beam' | 'orb'): Entity {
  const entity = engine.addEntity()
  Name.create(entity, { value: name })
  Transform.create(entity, { scale: Vector3.create(diameter, diameter, diameter) })
  if (shape === 'beam') MeshRenderer.setCylinder(entity, .5, .5)
  else MeshRenderer.setSphere(entity)
  tintFx(entity, color)
  VisibilityComponent.create(entity, { visible: false })
  return entity
}

export function tintFx(entity: Entity, color: string, intensity = 3): void {
  Material.setPbrMaterial(entity, {
    albedoColor: Color4.fromHexString(color), emissiveColor: Color3.fromHexString(color),
    emissiveIntensity: intensity, castShadows: false
  })
}

export function showFx(entity: Entity, visible: boolean): void {
  if (VisibilityComponent.get(entity).visible !== visible) VisibilityComponent.getMutable(entity).visible = visible
}

export function drawExamBeam(entity: Entity, from: Vector3, to: Vector3, width: number): void {
  const delta = Vector3.subtract(to, from)
  const length = Vector3.length(delta)
  showFx(entity, length > 1e-6)
  if (length <= 1e-6) return
  const direction = Vector3.scale(delta, 1 / length)
  const axis = Vector3.cross(Vector3.Up(), direction)
  const sine = Vector3.length(axis)
  const transform = Transform.getMutable(entity)
  transform.position = Vector3.lerp(from, to, .5)
  transform.rotation = sine > 1e-6
    ? Quaternion.fromAngleAxis(Math.atan2(sine, direction.y) * 180 / Math.PI, Vector3.scale(axis, 1 / sine))
    : Quaternion.Identity()
  transform.scale = Vector3.create(width, length, width)
}
