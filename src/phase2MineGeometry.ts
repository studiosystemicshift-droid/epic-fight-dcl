import { Vector3 } from '@dcl/sdk/math'
import { COLISEUM_POSITION } from './phase2Coliseum'

const jumpY = COLISEUM_POSITION.y + 1.10
const epsilon = 1e-8

export function flat(vector: Vector3): Vector3 {
  return Vector3.create(vector.x, 0, vector.z)
}

// First contact along a relative movement segment, with the target at the origin.
export function contactFraction(offset: Vector3, delta: Vector3, radius: number): number {
  const c = Vector3.lengthSquared(offset) - radius ** 2
  if (c < 0) return 0
  const a = Vector3.lengthSquared(delta)
  const b = Vector3.dot(offset, delta)
  const discriminant = b * b - a * c
  if (a <= epsilon || b >= 0 || discriminant < 0) return Infinity
  return (-b - Math.sqrt(discriminant)) / a
}

export function groundedContact(mine: Vector3, travel: Vector3, from: Vector3, to: Vector3, radius: number): number {
  if (from.y >= jumpY && to.y >= jumpY) return Infinity
  const start = from.y >= jumpY ? (jumpY - from.y) / (to.y - from.y) : 0
  const end = to.y >= jumpY ? (jumpY - from.y) / (to.y - from.y) : 1
  const offset = flat(Vector3.subtract(mine, from))
  const delta = flat(Vector3.subtract(travel, Vector3.subtract(to, from)))
  const atStart = Vector3.add(offset, Vector3.scale(delta, start))
  const hit = contactFraction(atStart, Vector3.scale(delta, end - start), radius)
  if (hit <= 1) return start + hit * (end - start)
  return Infinity
}

export function wallExit(mine: Vector3, direction: Vector3, radius: number): number {
  const offset = flat(Vector3.subtract(mine, COLISEUM_POSITION))
  const along = Vector3.dot(offset, direction)
  return Math.max(0, -along + Math.sqrt(Math.max(0, along ** 2 + radius ** 2 - Vector3.lengthSquared(offset))))
}
