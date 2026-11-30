import { Vector3 } from '@dcl/sdk/math'

type Vertex = readonly [number, number, number]

export function facets(vertices: readonly Vertex[], indices: readonly Vertex[]) {
  const surface = vertices.map(([x, y, z]) => Vector3.create(x, y, z))
  return indices.map(([i, j, k]) => {
    const a = surface[i]
    const edge = Vector3.subtract(surface[j], a)
    const other = Vector3.subtract(surface[k], a)
    return { a, edge, other, normal: Vector3.normalize(Vector3.cross(edge, other)) }
  })
}

export function traceFacets(start: Vector3, delta: Vector3, max: number, triangles: ReturnType<typeof facets>) {
  let best: { fraction: number; normal: Vector3 } | undefined
  for (const { a, edge, other, normal } of triangles) {
    const cross = Vector3.cross(delta, other)
    const determinant = Vector3.dot(edge, cross)
    if (Math.abs(determinant) < 1e-8) continue
    const from = Vector3.subtract(start, a)
    const u = Vector3.dot(from, cross) / determinant
    if (u < -1e-8 || u > 1 + 1e-8) continue
    const perpendicular = Vector3.cross(from, edge)
    const v = Vector3.dot(delta, perpendicular) / determinant
    if (v < -1e-8 || u + v > 1 + 1e-8) continue
    const fraction = Vector3.dot(other, perpendicular) / determinant
    if (fraction < 0 || fraction > (best?.fraction ?? max)) continue
    best = { fraction, normal: Vector3.dot(delta, normal) > 0 ? Vector3.negate(normal) : normal }
  }
  return best
}
