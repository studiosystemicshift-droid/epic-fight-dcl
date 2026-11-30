import {
  Billboard, BillboardMode, ColliderLayer, engine, Material, MeshRenderer, Name, Raycast, RaycastQueryType, RaycastResult,
  Transform, VisibilityComponent
} from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { gameAudio } from './audio'
import type { RecordShot } from './combatStats'
import { DRAFT_WEAPONS, PLAYER } from './config'
import { combatProbeTimeout, nearestRayHit, ShotTrace } from './shotTrace'

const { color, duration, cooldown, tickInterval } = DRAFT_WEAPONS.laser
const range = PLAYER.shoot.hitscanRange
const beamDiameter = 0.12
const contactDiameter = 0.22
const epsilon = 1e-9
const cyan = Color3.fromHexString(color)
const cyanMaterial = {
  albedoColor: Color4.create(cyan.r, cyan.g, cyan.b, 1),
  emissiveColor: cyan, emissiveIntensity: 3, castShadows: false
}

type LaserTick = (entityId: number, from: Vector3, at: Vector3, markHit?: () => void) => boolean

interface LocalLaserTrace {
  prefix: string
  cooldown: number
  trace(origin: Vector3, direction: Vector3, range: number): { distance: number; hit: boolean; entityId?: number }
}

export function createPlayerLaser(wallBuffers: ReadonlySet<number>, onTick: LaserTick, local?: LocalLaserTrace,
  trace?: ShotTrace, recordShot?: RecordShot) {
  const prefix = local?.prefix ?? 'Player'
  const beam = engine.addEntity()
  Name.create(beam, { value: prefix + '_Laser_Beam' })
  Transform.create(beam, { position: Vector3.Zero(), scale: Vector3.create(beamDiameter, 1, beamDiameter) })
  MeshRenderer.setCylinder(beam, 0.5, 0.5)
  Material.setPbrMaterial(beam, cyanMaterial)
  VisibilityComponent.create(beam, { visible: false })

  const contact = engine.addEntity()
  Name.create(contact, { value: prefix + '_Laser_Contact' })
  Transform.create(contact, { position: Vector3.Zero(), scale: Vector3.create(contactDiameter, contactDiameter, contactDiameter) })
  MeshRenderer.setPlane(contact)
  Billboard.create(contact, { billboardMode: BillboardMode.BM_ALL })
  Material.setPbrMaterial(contact, { ...cyanMaterial, emissiveIntensity: 4 })
  VisibilityComponent.create(contact, { visible: false })

  const ray = engine.addEntity()
  Name.create(ray, { value: prefix + '_Laser_Ray' })
  Transform.create(ray, { position: Vector3.Zero(), scale: Vector3.One() })
  let timestamp = 0
  let probe: { origin: Vector3; direction: Vector3; deadline: number } | undefined
  let stream: { started: number; ticks: number; markHit?: () => void } | undefined
  let readyAt = 0

  function hideVisuals(): void {
    VisibilityComponent.getMutable(beam).visible = false
    VisibilityComponent.getMutable(contact).visible = false
  }

  function stop(): void {
    if (!stream) return
    stream = undefined
    probe = undefined
    Raycast.deleteFrom(ray)
    hideVisuals()
  }

  function reset(): void {
    stop()
    readyAt = 0
  }

  function show(origin: Vector3, direction: Vector3, end: Vector3, distance: number, hit: boolean): void {
    const axis = Vector3.cross(Vector3.Up(), direction)
    const sine = Vector3.length(axis)
    const transform = Transform.getMutable(beam)
    transform.position = Vector3.lerp(origin, end, 0.5)
    transform.rotation = sine > 1e-6
      ? Quaternion.fromAngleAxis(Math.atan2(sine, direction.y) * 180 / Math.PI, Vector3.scale(axis, 1 / sine))
      : Quaternion.Identity() // Both ends of the cylinder are identical for a vertical ray.
    transform.scale = Vector3.create(beamDiameter, distance, beamDiameter)
    VisibilityComponent.getMutable(beam).visible = distance > 1e-5
    if (hit) Transform.getMutable(contact).position = end
    VisibilityComponent.getMutable(contact).visible = hit
  }

  function update(now: number, origin: Vector3, direction: Vector3, pressed: boolean): void {
    if (!stream) {
      if (!pressed || now + epsilon < readyAt) return
      if (!local) console.log('[Combat:fire]', 'laser', 'Origin:', origin, 'Direction:', direction)
      gameAudio.play('playerLaser')
      stream = { started: now, ticks: 0, markHit: recordShot?.() }
      readyAt = now + duration + (local?.cooldown ?? cooldown)
    }

    const elapsed = Math.min(duration, now - stream.started)
    const dueTicks = Math.floor((elapsed + epsilon) / tickInterval)
    if (local) {
      const result = local.trace(origin, direction, range)
      const end = Vector3.add(origin, Vector3.scale(direction, result.distance))
      show(origin, direction, end, result.distance, result.hit)
      while (stream.ticks < dueTicks) {
        stream.ticks++
        if (result.entityId !== undefined && !onTick(result.entityId, origin, end, stream.markHit)) {
          reset()
          return
        }
      }
      if (elapsed + epsilon >= duration) stop()
      return
    }
    if (probe) {
      const result = RaycastResult.getOrNull(ray)
      const received = result?.timestamp === timestamp
      if (received || now >= probe.deadline || elapsed + epsilon >= duration) {
        const hits = received ? result.hits : []
        const { origin: start, direction: aim } = probe
        probe = undefined
        const to = Vector3.add(start, Vector3.scale(aim, range))
        const nearest = trace ? trace(start, to, hits) : nearestRayHit(hits, range, wallBuffers)
        const distance = nearest?.length ?? range
        const end = Vector3.add(start, Vector3.scale(aim, distance))
        show(start, aim, end, distance, nearest !== undefined)
        const id = nearest?.entityId
        while (stream.ticks < dueTicks) {
          stream.ticks++
          if (id !== undefined && !onTick(id, start, end, stream.markHit)) {
            reset()
            return
          }
        }
      }
    }

    if (elapsed + epsilon >= duration) {
      stop()
      return
    }
    if (probe) return
    Transform.getMutable(ray).position = origin
    Raycast.createOrReplace(ray, {
      timestamp: ++timestamp,
      direction: { $case: 'globalDirection', globalDirection: direction },
      maxDistance: range, queryType: RaycastQueryType.RQT_QUERY_ALL,
      collisionMask: ColliderLayer.CL_PHYSICS | ColliderLayer.CL_POINTER, continuous: false
    })
    probe = { origin, direction, deadline: now + combatProbeTimeout }
  }

  function interrupt(now: number): void {
    if (!stream) return
    stop()
    readyAt = now + (local?.cooldown ?? cooldown)
  }

  return { update, reset, interrupt, active: () => stream !== undefined,
    cooldown: (now: number) => stream ? (local?.cooldown ?? cooldown) : Math.max(0, readyAt - now) }
}
