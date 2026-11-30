import { Vector3 } from '@dcl/sdk/math'
import { engine, type RaycastHit } from '@dcl/sdk/ecs'

// Renderer probes only supply optional scenery occlusion.
export const combatProbeTimeout = .12

export type ShotTrace = (from: Vector3, to: Vector3, hits: readonly RaycastHit[]) => RaycastHit | undefined

export function nearestRayHit(hits: readonly RaycastHit[], length: number, ignored: ReadonlySet<number>, shield?: number) {
  let nearest: RaycastHit | undefined
  for (const hit of hits) {
    if (hit.entityId !== undefined && (ignored.has(hit.entityId) || hit.entityId === shield || hit.entityId === engine.PlayerEntity || hit.entityId === engine.CameraEntity)) continue
    if (hit.length >= 0 && hit.length <= length + 1e-5 && (!nearest || hit.length < nearest.length)) nearest = hit
  }
  return nearest
}

export function sphereRayHit(from: Vector3, to: Vector3, center: Vector3, radius: number, entityId: number): RaycastHit | undefined {
  const ray = Vector3.subtract(to, from)
  const length = Vector3.length(ray)
  if (length <= 1e-8) return
  const direction = Vector3.scale(ray, 1 / length)
  const offset = Vector3.subtract(from, center)
  const outside = Vector3.lengthSquared(offset) - radius * radius
  const along = Vector3.dot(offset, direction)
  const discriminant = along * along - outside
  if (outside > 0 && (along >= 0 || discriminant < 0)) return
  const distance = outside <= 0 ? 0 : -along - Math.sqrt(discriminant)
  if (distance > length) return
  const position = Vector3.add(from, Vector3.scale(direction, distance))
  return { entityId, length: distance, position, globalOrigin: from, direction,
    normalHit: Vector3.normalize(Vector3.subtract(position, center)) }
}

