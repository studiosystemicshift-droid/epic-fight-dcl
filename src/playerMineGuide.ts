import {
  ColliderLayer, engine, Material, MeshRenderer, Name, Raycast, RaycastQueryType, RaycastResult, Transform,
  VisibilityComponent
} from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { ARENA_PLACEMENT } from './arenaAssets'
import { DRAFT_WEAPONS } from './config'
import { combatProbeTimeout, nearestRayHit, ShotTrace } from './shotTrace'

const markerCount = 8
const guideLength = 12
const guideHeight = ARENA_PLACEMENT.floorY + 0.12
const markerLength = 0.46
const markerWidth = 0.18
const markerThickness = 0.016
const green = Color3.fromHexString(DRAFT_WEAPONS.mines.color)

export function createMineGuide(wallBuffers: ReadonlySet<number>, local?: {
  prefix: string
  height: number
  measure(origin: Vector3, direction: Vector3, limit: number): number
}, trace?: ShotTrace) {
  const prefix = local?.prefix ?? 'Player'
  const height = local?.height ?? guideHeight
  const markers = Array.from({ length: markerCount }, () => {
    const entity = engine.addEntity()
    Name.create(entity, { value: prefix + '_Mine_Guide_Marker' })
    Transform.create(entity, { position: Vector3.Zero(), scale: Vector3.create(markerWidth, markerThickness, markerLength) })
    MeshRenderer.setCylinder(entity, 0.5, 0.5)
    Material.setPbrMaterial(entity, {
      albedoColor: Color4.create(green.r, green.g, green.b, 1),
      emissiveColor: green, emissiveIntensity: 2, castShadows: false
    })
    VisibilityComponent.create(entity, { visible: false })
    return entity
  })
  const ray = engine.addEntity()
  Name.create(ray, { value: prefix + '_Mine_Guide_Ray' })
  Transform.create(ray, { position: Vector3.Zero(), scale: Vector3.One() })

  let timestamp = 0
  let pending: { origin: Vector3; direction: Vector3; expires: number } | undefined
  let shown: { origin: Vector3; direction: Vector3; distance: number } | undefined

  function clear(): void {
    if (!pending && !shown) return
    Raycast.deleteFrom(ray)
    pending = undefined
    shown = undefined
    for (const entity of markers) VisibilityComponent.getMutable(entity).visible = false
  }

  function drawGuide(origin: Vector3, direction: Vector3, distance: number): void {
    const rotation = Quaternion.fromLookAt(direction, Vector3.Zero())
    const spacing = guideLength / markerCount
    for (const [i, entity] of markers.entries()) {
      const start = (i + 0.5) * spacing - markerLength / 2
      const end = Math.min(distance, start + markerLength)
      const visible = end - start >= 0.04
      if (VisibilityComponent.get(entity).visible !== visible) {
        VisibilityComponent.getMutable(entity).visible = visible
      }
      if (!visible) continue
      const center = Vector3.add(origin, Vector3.scale(direction, (start + end) / 2))
      const transform = Transform.getMutable(entity)
      transform.position = Vector3.create(center.x, height, center.z)
      transform.rotation = rotation
      transform.scale = Vector3.create(markerWidth, markerThickness, end - start)
    }
  }

  function update(origin: Vector3, direction: Vector3, now: number): number | undefined {
    if (local) {
      const distance = local.measure(origin, direction, guideLength)
      shown = { origin, direction, distance }
      drawGuide(origin, direction, distance)
      return distance
    }
    if (pending) {
      const result = RaycastResult.getOrNull(ray)
      const received = result?.timestamp === timestamp
      if (received || now >= pending.expires) {
        const hits = received ? result.hits : []
        const to = Vector3.add(pending.origin, Vector3.scale(pending.direction, guideLength))
        const hit = trace ? trace(pending.origin, to, hits) : nearestRayHit(hits, guideLength, wallBuffers)
        const distance = hit?.length ?? guideLength
        shown = { origin: pending.origin, direction: pending.direction, distance }
        pending = undefined
        drawGuide(shown.origin, shown.direction, distance)
      }
    }
    if (!pending) {
      Transform.getMutable(ray).position = origin
      Raycast.createOrReplace(ray, {
        timestamp: ++timestamp,
        direction: { $case: 'globalDirection', globalDirection: direction },
        maxDistance: guideLength, queryType: RaycastQueryType.RQT_QUERY_ALL,
        collisionMask: ColliderLayer.CL_PHYSICS | ColliderLayer.CL_POINTER, continuous: false
      })
      pending = { origin, direction, expires: now + combatProbeTimeout }
    }
    if (shown && Vector3.distanceSquared(shown.origin, origin) <= 1e-8 &&
      Vector3.distanceSquared(shown.direction, direction) <= 1e-8) return shown.distance
  }

  return { update, clear }
}
