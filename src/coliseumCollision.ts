import { Vector3 } from '@dcl/sdk/math'
import { podiumSurfaces, surfaceVertices, wallTriangles } from './coliseumSurface'
import { facets, traceFacets } from './meshTrace'

export const coliseumTurretAnchors = podiumSurfaces.map(([x, y, z]) => Vector3.create(x, y, z))
const wallFacets = facets(surfaceVertices, wallTriangles)

export function traceColiseum(start: Vector3, end: Vector3) {
  return traceFacets(start, Vector3.subtract(end, start), 1, wallFacets)
}

export function coliseumFloorWallDistance(start: Vector3, direction: Vector3, clearance: number): number {
  const probe = Vector3.create(start.x, .25, start.z)
  const hit = traceFacets(probe, direction, 128, wallFacets)
  if (!hit) return Infinity
  const approach = Math.max(.05, Math.abs(Vector3.dot(hit.normal, direction)))
  return Math.max(0, hit.fraction - clearance / approach)
}
