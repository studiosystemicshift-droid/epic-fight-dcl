import { ColliderLayer, engine, Entity, GltfContainer, GltfNodeModifiers, MaterialTransparencyMode,
  Transform, VisibilityComponent } from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { model } from './arena'
import type { ArenaAsset } from './arenaAssets'
import {
  laserTriangles, laserVertices, minesTriangles, minesVertices, mortarTriangles, mortarVertices
} from './authoredBarrierSurface'
import { facets, traceFacets } from './meshTrace'

const shields = {
  laser: { core: 'coreLaserShield', boss: 'laserBarrierVisual', color: '#00E5FF', speed: -.45,
    facets: facets(laserVertices, laserTriangles) },
  mines: { core: 'coreMineShield', boss: 'mineBarrierVisual', color: '#00E676', speed: .42,
    facets: facets(minesVertices, minesTriangles) },
  mortar: { core: 'coreMortarShield', boss: 'mortarBarrierVisual', color: '#FF9100', speed: 0,
    facets: facets(mortarVertices, mortarTriangles) }
} as const

export type CoreShieldKind = keyof typeof shields
const coreDegreesPerSecond = { laser: -45, mines: 45, mortar: 45 }
const solid = ColliderLayer.CL_PHYSICS | ColliderLayer.CL_POINTER
const flashTime = .16


export const mortarShieldHeight = 2.61
const shell = {
  laser: { radius: 2.40, height: 3.27 },
  mines: { radius: 2.14, height: 2.92 },
  mortar: { radius: 2.57, height: mortarShieldHeight }
}
export const mineCutHeight = 0.78
const mortarOpeningRadius = 1.86

export function cylinderEntry(from: Vector3, direction: Vector3, radius: number, height: number) {
  const a = direction.x ** 2 + direction.z ** 2
  const b = from.x * direction.x + from.z * direction.z
  const c = from.x ** 2 + from.z ** 2 - radius ** 2
  const discriminant = b ** 2 - a * c
  if (discriminant < 0 || (a < 1e-9 && c > 0)) return
  const near = a < 1e-9 ? -Infinity : (-b - Math.sqrt(discriminant)) / a
  const far = a < 1e-9 ? Infinity : (-b + Math.sqrt(discriminant)) / a
  const horizontal = Math.abs(direction.y) < 1e-9
  if (horizontal && (from.y < 0 || from.y > height)) return
  const downward = direction.y < 0
  const cap = horizontal ? -Infinity : ((downward ? height : 0) - from.y) / direction.y
  const farCap = horizontal ? Infinity : ((downward ? 0 : height) - from.y) / direction.y
  const distance = Math.max(near, cap)
  if (distance < 0 || distance > Math.min(far, farCap)) return
  const point = Vector3.add(from, Vector3.scale(direction, distance))
  const side = near >= cap
  const top = !side && downward
  const normal = side ? Vector3.normalize(Vector3.create(point.x, 0, point.z))
    : Vector3.create(0, top ? 1 : -1, 0)
  return { distance, point, side, top, normal }
}

// The sectors are measured on the small authored domes from local +Z.
function sideWindow(point: Vector3): boolean {
  const yaw = Math.atan2(point.x, point.z) * 180 / Math.PI
  return Math.abs(yaw) <= 23.5 || (yaw >= 89.5 && yaw <= 156.5) ||
    (yaw >= -134.5 && yaw <= -89.5)
}

export function coreShieldEntry(kind: CoreShieldKind, rotation: Quaternion, from: Vector3,
  direction: Vector3, weapon: string) {
  const { radius, height } = shell[kind]
  const entry = cylinderEntry(from, direction, radius, height)
  if (!entry) return
  const { point, side, top } = entry
  const { x, y, z, w } = rotation
  const local = Vector3.rotate(point, Quaternion.create(-x, -y, -z, w))
  const open = kind === weapon && (kind === 'mortar'
    ? top && Math.hypot(point.x, point.z) <= mortarOpeningRadius
    : side && sideWindow(local) && (kind !== 'mines' || point.y <= mineCutHeight))
  return { ...entry, open }
}

export function createCoreShield(name: string, kind: CoreShieldKind, parent: Entity) {
  // The GLB supplies movement collision. Core weapon hits use the analytic openings above.
  return createShield(name, kind, parent, shields[kind].core, 1, coreDegreesPerSecond[kind])
}

export function createBossShield(name: string, kind: CoreShieldKind, parent: Entity, size: number) {
  const { boss: asset, facets: triangles, speed } = shields[kind]
  const shield = createShield(name, kind, parent, asset, size, speed, 2 * Math.PI)
  return {
    ...shield,
    trace(anchor: Vector3, from: Vector3, to: Vector3) {
      if (!VisibilityComponent.get(shield.entity).visible) return Infinity
      const { x, y, z, w } = Transform.get(shield.entity).rotation
      const inverse = Quaternion.create(-x, -y, -z, w)
      const local = (v: Vector3) => Vector3.scale(Vector3.rotate(v, inverse), 1 / size)
      return traceFacets(local(Vector3.subtract(from, anchor)), local(Vector3.subtract(to, from)), 1, triangles)
        ?.fraction ?? Infinity
    }
  }
}

function createShield(name: string, kind: CoreShieldKind, parent: Entity, asset: ArenaAsset, size: number,
  degreesPerSecond: number, wrapAt = 360) {
  const { color: hex } = shields[kind]
  const color = Color3.fromHexString(hex)
  const entity = model(name + '_Shield_Mesh', asset, Vector3.Zero(), {
    parent, scale: Vector3.create(size, size, size),
    rotation: Quaternion.Identity(), collisionMask: solid
  })
  const flash = {
    albedoColor: Color4.create(color.r, color.g, color.b, .74),
    emissiveColor: color, emissiveIntensity: 3,
    transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
  }
  let flashLeft = 0
  let active = true
  let angle = 0
  const applyAngle = () => { Transform.getMutable(entity).rotation = Quaternion.fromAngleAxis(angle, Vector3.Up()) }

  return {
    entity, color,
    ricochet() {
      if (!active) return
      if (flashLeft === 0) GltfNodeModifiers.createOrReplace(entity, {
        modifiers: [{ path: '', material: { material: { $case: 'pbr', pbr: flash } } }]
      })
      flashLeft = flashTime
    },
    update(dt: number) {
      if (!active) return
      if (degreesPerSecond !== 0) {
        angle = (angle + dt * degreesPerSecond) % wrapAt
        applyAngle()
      }
      if (flashLeft > 0) {
        flashLeft = Math.max(0, flashLeft - dt)
        if (flashLeft === 0) GltfNodeModifiers.deleteFrom(entity)
      }
    },
    setActive(enabled: boolean) {
      if (enabled) {
        angle = 0
        applyAngle()
      }
      flashLeft = 0
      GltfNodeModifiers.deleteFrom(entity)
      if (enabled === active) return
      active = enabled
      VisibilityComponent.getMutable(entity).visible = enabled
      GltfContainer.getMutable(entity).visibleMeshesCollisionMask = enabled ? solid : ColliderLayer.CL_NONE
    }
  }
}
