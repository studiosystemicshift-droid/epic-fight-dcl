import {
  Billboard, BillboardMode, ColliderLayer, engine, Entity, Material, MaterialTransparencyMode, MeshRenderer, Name, Raycast,
  RaycastQueryType, RaycastResult, Transform, VisibilityComponent
} from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { ARENA_PLACEMENT } from './arenaAssets'
import { DRAFT_WEAPONS } from './config'
import { combatProbeTimeout, nearestRayHit, ShotTrace } from './shotTrace'

export const mortarBlastRadius = 2.4

const dotCount = 12
const dotDiameter = 0.16
const segmentCount = 24
const flightTime = 1.2
const segmentTime = flightTime / segmentCount
const floor = ARENA_PLACEMENT.floorY
const minRange = 6
const maxRange = 36
const minApex = 22
const orange = Color3.fromHexString(DRAFT_WEAPONS.mortar.color)

export interface MortarPlan {
  points: Vector3[]
  duration: number
  impact: Vector3
  approach: Vector3
  normal: Vector3
  entityId?: number
}

function projectToFloor(origin: Vector3, camera: Vector3, rotation: Quaternion, floor: number): Vector3 {
  const facing = Vector3.rotate(Vector3.Forward(), rotation)
  const horizontal = Math.hypot(facing.x, facing.z)
  const cameraRight = Vector3.rotate(Vector3.create(1, 0, 0), rotation)
  const yaw = horizontal > 1e-6 ? Math.atan2(facing.x, facing.z) : Math.atan2(-cameraRight.z, cameraRight.x)
  const forward = Vector3.create(Math.sin(yaw), 0, Math.cos(yaw))

  // Clamp the camera's ground ray to the forward half of the player's 6–36 m range.
  const offset = Vector3.create(camera.x - origin.x, 0, camera.z - origin.z)
  const cameraAlong = Vector3.dot(offset, forward)
  const lateral = Vector3.subtract(offset, Vector3.scale(forward, cameraAlong))
  const lateralDistance = Vector3.length(lateral)
  const side = lateralDistance > maxRange ? Vector3.scale(lateral, maxRange / lateralDistance) : lateral
  const sideSquared = Math.min(lateralDistance, maxRange) ** 2
  const near = Math.sqrt(Math.max(0, minRange ** 2 - sideSquared))
  const far = Math.sqrt(maxRange ** 2 - sideSquared)
  const plane = facing.y < -1e-6
    ? cameraAlong + Math.max(0, camera.y - floor) * horizontal / -facing.y
    : far
  const along = Math.max(near, Math.min(far, plane))
  return Vector3.add(Vector3.create(origin.x, floor, origin.z), Vector3.add(side, Vector3.scale(forward, along)))
}

function planArc(origin: Vector3, camera: Vector3, rotation: Quaternion, ground: number): Vector3[] {
  const target = projectToFloor(origin, camera, rotation, ground)
  const apex = Math.max(minApex + (ground - floor), origin.y + 5)
  const rise = Math.sqrt(apex - origin.y)
  const curve = rise + Math.sqrt(apex - ground)
  const gravity = 2 * (curve / flightTime) ** 2
  const velocity = Vector3.create(
    (target.x - origin.x) / flightTime, Math.sqrt(2 * gravity) * rise, (target.z - origin.z) / flightTime
  )

  return Array.from({ length: segmentCount + 1 }, (_, i) => {
    const time = segmentTime * i
    return Vector3.create(
      origin.x + velocity.x * time,
      i === segmentCount ? ground : origin.y + velocity.y * time - 0.5 * gravity * time * time,
      origin.z + velocity.z * time
    )
  })
}

// The raycasts, flight and dots all use the same segments of the ballistic path.
export function mortarPosition(plan: MortarPlan, time: number): Vector3 {
  if (time >= plan.duration) return plan.impact
  const index = Math.floor(time / segmentTime)
  const start = index * segmentTime
  const end = Math.min(start + segmentTime, plan.duration)
  return Vector3.lerp(plan.points[index], plan.points[index + 1], (time - start) / (end - start))
}

export function mortarSurfaceRotation(normal: Vector3): Quaternion {
  const axis = Vector3.cross(Vector3.Up(), normal)
  const sine = Vector3.length(axis)
  if (sine < 1e-6) return normal.y >= 0 ? Quaternion.Identity() : Quaternion.fromEulerDegrees(180, 0, 0)
  return Quaternion.fromAngleAxis(Math.atan2(sine, normal.y) * 180 / Math.PI, Vector3.scale(axis, 1 / sine))
}

function namedEntity(name: string, scale: Vector3): Entity {
  const entity = engine.addEntity()
  Name.create(entity, { value: name })
  Transform.create(entity, { position: Vector3.Zero(), scale })
  return entity
}

function marker(name: string, scale: Vector3, alpha: number, intensity: number): Entity {
  const entity = namedEntity(name, scale)
  VisibilityComponent.create(entity, { visible: false })
  Material.setPbrMaterial(entity, {
    albedoColor: Color4.create(orange.r, orange.g, orange.b, alpha),
    emissiveColor: orange,
    emissiveIntensity: intensity,
    transparencyMode: alpha < 1 ? MaterialTransparencyMode.MTM_ALPHA_BLEND : MaterialTransparencyMode.MTM_OPAQUE,
    castShadows: false
  })
  return entity
}

export function createMortarSight(wallBuffers: ReadonlySet<number>, local?: {
  prefix: string
  ground: number
  trace(from: Vector3, to: Vector3): { fraction: number; normal: Vector3 } | undefined
  previewTrace?(from: Vector3, to: Vector3): { fraction: number; normal: Vector3 } | undefined
}, trace?: ShotTrace) {
  const prefix = local?.prefix ?? 'Player'
  const dots = Array.from({ length: dotCount }, () => {
    const entity = marker(prefix + '_Mortar_Aim_Dot', Vector3.create(dotDiameter, dotDiameter, dotDiameter), 1, 3)
    MeshRenderer.setPlane(entity)
    Billboard.create(entity, { billboardMode: BillboardMode.BM_ALL })
    return entity
  })
  const zone = marker(prefix + '_Mortar_Aim_Zone', Vector3.create(2 * mortarBlastRadius, 0.024, 2 * mortarBlastRadius), 0.36, 2)
  MeshRenderer.setCylinder(zone, 0.5, 0.5)
  const rays = Array.from({ length: segmentCount }, () => namedEntity(prefix + '_Mortar_Sweep', Vector3.One()))
  let timestamp = 0
  let pending: { points: Vector3[]; deadline: number } | undefined
  let shown: MortarPlan | undefined
  let localPlan: MortarPlan | undefined
  let aiming = false
  let waitingForShot = false

  function show(plan: MortarPlan): void {
    const lengths = [0]
    for (let i = 1; i < plan.points.length; i++) {
      lengths.push(lengths[i - 1] + Vector3.distance(plan.points[i - 1], plan.points[i]))
    }
    let segment = 1
    for (let i = 0; i < dots.length; i++) {
      const distance = lengths[lengths.length - 1] * (i + 0.5) / dots.length
      while (lengths[segment] < distance) segment++
      const length = lengths[segment] - lengths[segment - 1]
      Transform.getMutable(dots[i]).position = Vector3.lerp(
        plan.points[segment - 1], plan.points[segment], length > 0 ? (distance - lengths[segment - 1]) / length : 0
      )
    }
    const transform = Transform.getMutable(zone)
    transform.position = plan.impact
    transform.rotation = mortarSurfaceRotation(plan.normal)
    if (!shown) {
      for (const entity of dots) VisibilityComponent.getMutable(entity).visible = true
      VisibilityComponent.getMutable(zone).visible = true
    }
    shown = plan
  }

  function request(origin: Vector3, camera: Vector3, rotation: Quaternion, now: number): void {
    const points = planArc(origin, camera, rotation, floor)
    timestamp++
    for (const [i, ray] of rays.entries()) {
      const from = points[i]
      const delta = Vector3.subtract(points[i + 1], from)
      const length = Vector3.length(delta)
      Transform.getMutable(ray).position = from
      Raycast.createOrReplace(ray, {
        timestamp,
        direction: { $case: 'globalDirection', globalDirection: Vector3.scale(delta, 1 / length) },
        maxDistance: length,
        queryType: RaycastQueryType.RQT_QUERY_ALL,
        collisionMask: ColliderLayer.CL_PHYSICS | ColliderLayer.CL_POINTER,
        continuous: false
      })
    }
    pending = { points, deadline: now + combatProbeTimeout }
  }

  function stopProbes(): void {
    pending = undefined
    for (const ray of rays) Raycast.deleteFrom(ray)
  }

  function read(now: number): MortarPlan | undefined {
    if (!pending) return
    const expired = now >= pending.deadline
    const { points } = pending
    for (const [i, ray] of rays.entries()) {
      const result = RaycastResult.getOrNull(ray)
      const received = result?.timestamp === timestamp
      if (!received && !expired) return
      const hits = received ? result.hits : []
      const length = Vector3.distance(points[i], points[i + 1])
      const hit = trace ? trace(points[i], points[i + 1], hits) : nearestRayHit(hits, length, wallBuffers)
      if (!hit) continue
      const fraction = Math.min(1, hit.length / length)
      const impact = Vector3.lerp(points[i], points[i + 1], fraction)
      const normal = hit.normalHit && Vector3.lengthSquared(hit.normalHit) > 1e-6
        ? Vector3.normalize(hit.normalHit)
        : Vector3.normalize(Vector3.subtract(points[i], points[i + 1]))
      pending = undefined
      return { points: [...points.slice(0, i + 1), impact], duration: (i + fraction) * segmentTime,
        impact, approach: points[i], normal, entityId: hit.entityId }
    }
    pending = undefined
    return { points, duration: flightTime, impact: points[segmentCount], approach: points[segmentCount - 1], normal: Vector3.Up() }
  }

  function cancel(): void {
    if (shown) {
      for (const entity of dots) VisibilityComponent.getMutable(entity).visible = false
      VisibilityComponent.getMutable(zone).visible = false
      shown = undefined
    }
    if (aiming || waitingForShot) stopProbes()
    aiming = false
    waitingForShot = false
    localPlan = undefined
  }

  function localTrajectory(points: Vector3[], trace: (from: Vector3, to: Vector3) =>
    { fraction: number; normal: Vector3 } | undefined): MortarPlan {
    for (let i = 0; i < segmentCount; i++) {
      const hit = trace(points[i], points[i + 1])
      if (!hit) continue
      const impact = Vector3.lerp(points[i], points[i + 1], hit.fraction)
      return { points: [...points.slice(0, i + 1), impact], duration: (i + hit.fraction) * segmentTime,
        impact, approach: points[i], normal: hit.normal }
    }
    return { points, duration: flightTime, impact: points[segmentCount], approach: points[segmentCount - 1], normal: Vector3.Up() }
  }

  function fire(plan: MortarPlan | undefined) {
    if (plan) {
      const rayOrigin = plan.points[0]
      const rayDirection = Vector3.normalize(Vector3.subtract(plan.points[1], rayOrigin))
      console.log('[Combat:fire]', 'mortar', 'Origin:', rayOrigin, 'Direction:', rayDirection)
    }
    return plan
  }

  function update(
    origin: Vector3, camera: Vector3, rotation: Quaternion, now: number, down: boolean, up: boolean, canFire: boolean
  ) {
    if (local) {
      if (down) aiming = true
      if (!aiming) return
      if (up && (!canFire || localPlan)) {
        const plan = localPlan
        cancel()
        return canFire ? plan : undefined
      }
      const points = planArc(origin, camera, rotation, local.ground)
      localPlan = localTrajectory(points, local.trace)
      if (up) {
        const plan = localPlan
        cancel()
        return plan
      }
      // The marker shows the current obstruction. The projectile keeps the selected
      // floor trajectory so a moving target's lid can be checked again on arrival.
      const previewTrace = local.previewTrace
      show(previewTrace ? localTrajectory(points, (from, to) => {
        const wall = local.trace(from, to)
        const barrier = previewTrace(from, to)
        return barrier && (!wall || barrier.fraction < wall.fraction) ? barrier : wall
      }) : localPlan)
      return
    }
    if (down && !aiming && !waitingForShot) {
      aiming = true
      request(origin, camera, rotation, now)
    }
    if (aiming && up) {
      const plan = shown
      if (plan || !canFire) {
        cancel()
        return canFire ? fire(plan) : undefined
      }
      // A quick tap can finish before the renderer returns the first preview.
      aiming = false
      waitingForShot = true
    }
    const plan = read(now)
    if (waitingForShot) {
      if (!pending) cancel()
      return fire(plan)
    }
    if (aiming) {
      if (plan) show(plan)
      if (!pending) request(origin, camera, rotation, now)
    }
  }

  return { update, cancel }
}
