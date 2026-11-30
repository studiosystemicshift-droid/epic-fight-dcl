import {
  engine,
  InputAction,
  inputSystem,
  PointerEventType,
  PrimaryPointerInfo,
  Transform
} from '@dcl/sdk/ecs'
import { Quaternion, Vector3 } from '@dcl/sdk/math'
import { showVisual, visual } from './modelVisuals'
import { gameAudio } from './audio'
import { PLAYER } from './config'
import { createPlayerShots, ShotTarget } from './playerShots'
import { createSprint } from './sprint'

const maxShieldPitch = 82 * Math.PI / 180
const shieldRadius = 2.01332426
const shieldHeight = 2.04674411
const torsoOffset = Vector3.create(0, 1.35, 0)

function shieldForward(cameraForward: Vector3, cameraRotation: Quaternion): Vector3 {
  const horizontal = Math.hypot(cameraForward.x, cameraForward.z)
  const pitch = Math.max(-maxShieldPitch, Math.min(maxShieldPitch, Math.atan2(cameraForward.y, horizontal)))
  let yaw = Math.atan2(cameraForward.x, cameraForward.z)
  if (horizontal < 1e-6) {
    const cameraRight = Vector3.rotate(Vector3.create(1, 0, 0), cameraRotation)
    yaw = Math.atan2(-cameraRight.z, cameraRight.x)
  }
  return Vector3.create(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
}

function pressed(action: InputAction): boolean {
  return inputSystem.isTriggered(action, PointerEventType.PET_DOWN)
}

export function createPlayer(wallBuffers: ReadonlySet<number>, target: ShotTarget) {
  const dome = visual('Player_Shield', 'shieldDome', Vector3.Zero(), { visible: false })
  const shots = createPlayerShots(wallBuffers, target, dome)
  const sprint = createSprint()
  let now = 0
  let nextShield = 0
  let shieldUntil = 0
  let shieldPose: { base: Vector3; torso: Vector3; forward: Vector3 } | undefined

  function startShield(): void {
    gameAudio.play('shieldOn')
    nextShield = now + PLAYER.shield.cooldown
    shieldUntil = now + PLAYER.shield.duration
  }

  function showShield(base: Vector3, forward: Vector3): void {
    shieldPose = { base, torso: Vector3.add(base, torsoOffset), forward }
    Transform.getMutable(dome).position = base
    showVisual(dome, true)
  }

  function activateTutorialShield(source: Vector3, base: Vector3): void {
    startShield()
    showShield(base, Vector3.normalize(Vector3.subtract(source, Vector3.add(base, torsoOffset))))
  }

  function shootBasic(origin: Vector3, facing: Vector3): void {
    const cursorRay = PrimaryPointerInfo.getOrNull(engine.RootEntity)?.worldRayDirection
    const aim = cursorRay && Vector3.lengthSquared(cursorRay) > 0.0001 ? cursorRay : facing
    shots.shoot(origin, Vector3.normalize(aim))
  }

  function update(dt: number): void {
    now += dt
    shots.update(dt)
    const player = Transform.getOrNull(engine.PlayerEntity)
    sprint.update(dt, player?.position)
    if (!player) {
      shots.cancelAim()
      shots.clearMines()
      shots.clearLaser()
      shieldPose = undefined
      showVisual(dome, false)
      return
    }

    const camera = Transform.getOrNull(engine.CameraEntity)
    const cameraRotation = (camera ?? player).rotation
    const facing = Vector3.rotate(Vector3.Forward(), cameraRotation)
    const aimOrigin = camera?.position ?? Vector3.add(player.position, Vector3.create(0, PLAYER.shoot.eyeHeight, 0))
    if (now >= nextShield && pressed(InputAction.IA_SECONDARY)) {
      startShield()
    }

    const shootPressed = pressed(InputAction.IA_POINTER)
    if (target.weapon() === 'mortar') {
      const shootReleased = inputSystem.isTriggered(InputAction.IA_POINTER, PointerEventType.PET_UP)
      shots.aimMortar(player.position, camera?.position, cameraRotation, shootPressed, shootReleased)
    } else if (target.weapon() === 'mines') {
      shots.aimMines(player.position, cameraRotation, shootPressed)
    } else if (target.weapon() === 'laser') {
      shots.aimLaser(aimOrigin, Vector3.normalize(facing), shootPressed)
    } else if (shootPressed) {
      shootBasic(aimOrigin, facing)
    }

    if (now < shieldUntil) {
      showShield(player.position, shieldForward(facing, cameraRotation))
    } else {
      shieldPose = undefined
      showVisual(dome, false)
    }
  }

  function blocksFrom(source: Vector3): boolean {
    if (now >= shieldUntil || !shieldPose) return false
    const toSource = Vector3.subtract(source, shieldPose.torso)
    return Vector3.lengthSquared(toSource) > 1e-6 &&
      Vector3.dot(shieldPose.forward, Vector3.normalize(toSource)) >= 0.40
  }

  function shieldContactDistance(source: Vector3, target: Vector3): number | undefined {
    if (!shieldPose || !blocksFrom(source)) return
    const { base } = shieldPose
    const ray = Vector3.subtract(target, source)
    const length = Vector3.length(ray)
    if (length < 1e-8) return 0
    // The visual is a floor-based hemisphere. Use the corresponding ellipsoid
    // for beam contact without putting a physical obstacle around the player.
    const offset = Vector3.subtract(source, base)
    const normalized = Vector3.create(offset.x / shieldRadius, offset.y / shieldHeight, offset.z / shieldRadius)
    const delta = Vector3.create(ray.x / shieldRadius, ray.y / shieldHeight, ray.z / shieldRadius)
    const a = Vector3.lengthSquared(delta)
    const b = Vector3.dot(normalized, delta)
    const c = Vector3.lengthSquared(normalized) - 1
    const discriminant = b * b - a * c
    if (discriminant < 0) return
    const root = Math.sqrt(discriminant)
    const floorEntry = ray.y > 1e-8 ? -offset.y / ray.y : 0
    const fraction = Math.max(0, floorEntry, (-b - root) / a)
    if (fraction > Math.min(1, (-b + root) / a) || offset.y + fraction * ray.y < -1e-8) return
    return length * fraction
  }

  return {
    update,
    setFrozen: sprint.setFrozen,
    activateTutorialShield,
    resetShots: shots.reset,
    resetCombat() {
      shots.reset()
      sprint.reset()
      nextShield = shieldUntil = now
      shieldPose = undefined
      showVisual(dome, false)
    },
    cancelMortarAim: shots.cancelAim,
    clearMines: shots.clearMines,
    clearLaser: shots.clearLaser,
    blocksFrom,
    shieldContactDistance,
    status: () => ({
      sprint: sprint.status(),
      weapon: shots.status(),
      shield: { active: now < shieldUntil, cooldown: Math.max(0, nextShield - now) }
    })
  }
}

export type PreviewPlayer = ReturnType<typeof createPlayer>
