import { engine, InputAction, inputSystem, Transform } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import { aimForward } from './authoredWeapons'
import { showVisual, visual } from './modelVisuals'
import { ARENA_PLACEMENT } from './arenaAssets'

const steps = [
  { key: 'W', action: InputAction.IA_FORWARD },
  { key: 'A', action: InputAction.IA_LEFT },
  { key: 'S', action: InputAction.IA_BACKWARD },
  { key: 'D', action: InputAction.IA_RIGHT }
] as const
const holdSeconds = 1.5
const flashSeconds = 0.3

const aimSeconds = 8
const aimFlashSeconds = .35
const aimFadeSeconds = .15
const lapSeconds = 12
const eyeScale = .48
const aimRadius = 4.335205 * eyeScale * 1.15 // Furthest armor tip from the authored pivot.
// The airlock pillars end at Z 8.207 and start again at Z 26.189.
// This lane leaves room for the full eye envelope even at the ends of the route.
const lane = { minX: 8, maxX: 24, minZ: 11.5, maxZ: 23, y: 10.5, corner: 2.5 }

function createFlightPath() {
  const { minX, maxX, minZ, maxZ, y, corner } = lane
  const segments: { length: number; at: (distance: number) => Vector3 }[] = []
  const line = (x: number, z: number, dx: number, dz: number, length: number) =>
    segments.push({ length, at: d => Vector3.create(x + d * dx, y, z + d * dz) })
  const turn = (x: number, z: number, angle: number) => segments.push({
    length: Math.PI * corner / 2,
    at: d => Vector3.create(x + corner * Math.cos(angle + d / corner), y,
      z + corner * Math.sin(angle + d / corner))
  })
  const width = maxX - minX - 2 * corner
  const depth = maxZ - minZ - 2 * corner
  line(minX + corner, minZ, 1, 0, width)
  turn(maxX - corner, minZ + corner, -Math.PI / 2)
  line(maxX, minZ + corner, 0, 1, depth)
  turn(maxX - corner, maxZ - corner, 0)
  line(maxX - corner, maxZ, -1, 0, width)
  turn(minX + corner, maxZ - corner, Math.PI / 2)
  line(minX, maxZ - corner, 0, -1, depth)
  turn(minX + corner, minZ + corner, Math.PI)
  const length = segments.reduce((sum, segment) => sum + segment.length, 0)
  return (elapsed: number): Vector3 => {
    let distance = (elapsed % lapSeconds) * length / lapSeconds
    for (const segment of segments) {
      if (distance < segment.length) return segment.at(distance)
      distance -= segment.length
    }
    return segments[0].at(0)
  }
}

function isEyeInSight(center: Vector3): boolean {
  const camera = Transform.getOrNull(engine.CameraEntity)
  if (!camera) return false
  const offset = Vector3.subtract(center, camera.position)
  const distanceSquared = Vector3.lengthSquared(offset)
  const forward = Vector3.rotate(Vector3.Forward(), camera.rotation)
  const along = Vector3.dot(offset, forward)
  const radiusSquared = aimRadius ** 2
  return distanceSquared <= radiusSquared || (along > 0 && distanceSquared - along ** 2 <= radiusSquared)
}

export function isInAirlock(position: Vector3): boolean {
  const { entryMinX, entryMaxX, minZ, mainMinZ } = ARENA_PLACEMENT.footprint
  return position.x >= entryMinX && position.x <= entryMaxX &&
    position.z >= minZ && position.z <= mainMinZ && position.y < ARENA_PLACEMENT.roofUndersideY
}

export function createMovementTutorial() {
  let index = 0
  let heldFor = 0
  let flashLeft = 0
  let holding = false
  let visible = false
  let aimFor = 0
  let aimFinishLeft = 0
  let flightTime = 0
  let tracking = false
  let aimComplete = false
  const path = createFlightPath()
  const eye = visual('Tutorial_Airlock_Eye', 'phase1BossHull', path(0), {
    scale: Vector3.create(eyeScale, eyeScale, eyeScale), visible: false
  })

  function placeEye(player: Vector3): void {
    const transform = Transform.getMutable(eye)
    transform.position = path(flightTime)
    const facing = Vector3.subtract(Vector3.add(player, Vector3.create(0, 1.3, 0)), transform.position)
    transform.rotation = aimForward(facing)
  }

  const fadeOpacity = () => Math.min(1, aimFinishLeft / aimFadeSeconds)

  function updateAim(dt: number, player: Vector3 | undefined): void {
    tracking = false
    showVisual(eye, player !== undefined && !aimComplete)
    if (!player || aimComplete) return
    flightTime = (flightTime + dt) % lapSeconds
    placeEye(player)

    if (aimFinishLeft > 0) {
      aimFinishLeft = Math.max(0, aimFinishLeft - dt)
      if (aimFinishLeft <= 1e-9) {
        aimFinishLeft = 0
        aimComplete = true
        showVisual(eye, false)
      } else if (aimFinishLeft < aimFadeSeconds) {
        const scale = eyeScale * fadeOpacity()
        Transform.getMutable(eye).scale = Vector3.create(scale, scale, scale)
      }
      return
    }
    tracking = isEyeInSight(Transform.get(eye).position)
    if (!tracking) return
    aimFor = Math.min(aimSeconds, aimFor + dt)
    if (aimFor >= aimSeconds - 1e-9) {
      aimFor = aimSeconds
      aimFinishLeft = aimFlashSeconds + aimFadeSeconds
    }
  }

  function update(dt: number, player: Vector3 | undefined): void {
    const step = steps[index]
    visible = player !== undefined
    holding = false
    if (!step) {
      updateAim(dt, player)
      return
    }
    if (!player) return

    if (flashLeft > 0) {
      flashLeft = Math.max(0, flashLeft - dt)
      if (flashLeft <= 1e-9) {
        flashLeft = 0
        heldFor = 0
        index++
        if (index === steps.length) {
          placeEye(player)
          showVisual(eye, true)
        }
      }
      return
    }

    holding = inputSystem.isPressed(step.action)
    if (!holding) return
    heldFor = Math.min(holdSeconds, heldFor + dt)
    if (heldFor >= holdSeconds - 1e-9) {
      heldFor = holdSeconds
      flashLeft = flashSeconds
    }
  }

  function status() {
    const step = steps[index]
    return step
      ? { phase: 'movement' as const, key: step.key, progress: heldFor / holdSeconds, holding,
          flashing: flashLeft > 0, visible }
      : aimComplete ? { phase: 'aim_complete' as const }
        : { phase: 'aim_tracking' as const, aimProgress: aimFor / aimSeconds, tracking,
            flashing: aimFinishLeft > 0, opacity: aimFinishLeft > 0 ? fadeOpacity() : 1, visible }
  }

  return { update, status, eyePosition: () => Transform.get(eye).position }
}

export type MovementTutorialStatus = ReturnType<ReturnType<typeof createMovementTutorial>['status']>
