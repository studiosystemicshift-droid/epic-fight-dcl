import type { RaycastHit } from '@dcl/sdk/ecs'
import { Quaternion, Vector3 } from '@dcl/sdk/math'
import { ARENA_PLACEMENT } from './arenaAssets'
import { hallTriangles, hallVertices } from './hallSurface'
import { facets, traceFacets } from './meshTrace'

const surface = facets(hallVertices, hallTriangles)
const { root, rotation } = ARENA_PLACEMENT
const inverse = Quaternion.create(-rotation.x, -rotation.y, -rotation.z, rotation.w)

export function traceHall(from: Vector3, to: Vector3): RaycastHit | undefined {
  const delta = Vector3.subtract(to, from)
  const hit = traceFacets(Vector3.rotate(Vector3.subtract(from, root), inverse), Vector3.rotate(delta, inverse), 1, surface)
  if (hit) return {
    length: Vector3.length(delta) * hit.fraction,
    globalOrigin: from,
    position: Vector3.add(from, Vector3.scale(delta, hit.fraction)),
    direction: Vector3.normalize(delta),
    normalHit: Vector3.rotate(hit.normal, rotation)
  }
}
