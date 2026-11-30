import { ColliderLayer, engine, Material, MeshRenderer, Name, Transform, VisibilityComponent } from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { model } from './arena'
import { groundDisk } from './bossGround'
import { PLAYER_MOVEMENT } from './config'
import { eyeRadius } from './phase2Boss'
import { COLISEUM_POSITION } from './phase2Coliseum'
import { contactFraction, flat, groundedContact, wallExit } from './phase2MineGeometry'

const approachSpeed = 11.5
const stopDistance = 10
const trackingTime = 1
const lockTime = 0.4
const dashSpeed = 26
const retryTime = 1.5
const wallRadius = 22
const damage = 35
const hitRadius = 1.3
const maxTurn = 150 * Math.PI / 180
const degrees = 180 / Math.PI
const epsilon = 1e-8
const glow = {
  albedoColor: Color4.fromHexString('#DCFFEA'), emissiveColor: Color3.fromHexString('#A8FFD6'),
  emissiveIntensity: 5, castShadows: false
}
type SuperMinePhase = 'approach' | 'aim' | 'lock' | 'dash' | 'retry' | 'complete'
export interface SuperMineStatus {
  phase: SuperMinePhase
  elapsed: number
}

interface SuperMineTarget {
  eyeAnchor(): Vector3
  breakMineArmor(): void
  hitPlayer(damage: number): boolean
}

export function createPhase2SuperMine(turrets: readonly Vector3[], target: SuperMineTarget) {
  const mine = model('Phase2_Super_Mine', 'mineVisual', COLISEUM_POSITION, {
    scale: Vector3.create(1.5, 1.5, 1.5), rotation: Quaternion.Identity(),
    visible: false, collisionMask: ColliderLayer.CL_NONE
  })
  const beacon = engine.addEntity()
  Transform.create(beacon, { parent: mine, position: Vector3.create(0, 0.46, 0), scale: Vector3.create(.48, .13, .48) })
  MeshRenderer.setSphere(beacon)
  Material.setPbrMaterial(beacon, glow)
  VisibilityComponent.create(beacon, { visible: false })

  const line = engine.addEntity()
  Name.create(line, { value: 'Phase2_Super_Mine_Line' })
  Transform.create(line, { position: COLISEUM_POSITION, scale: Vector3.One() })
  MeshRenderer.setBox(line)
  Material.setPbrMaterial(line, glow)
  VisibilityComponent.create(line, { visible: false })
  const contact = engine.addEntity()
  Name.create(contact, { value: 'Phase2_Super_Mine_Contact' })
  Transform.create(contact, { position: COLISEUM_POSITION, scale: Vector3.create(.75, .75, .75) })
  MeshRenderer.setSphere(contact)
  Material.setPbrMaterial(contact, { ...glow, emissiveIntensity: 9 })
  VisibilityComponent.create(contact, { visible: false })
  const impact = groundDisk('Phase2_Super_Mine_Impact', COLISEUM_POSITION, 3.8, .8, 7)
  Material.setPbrMaterial(impact, glow)
  VisibilityComponent.create(impact, { visible: false })

  let phase: SuperMinePhase = 'approach'
  let elapsed = 0
  let yaw = 0
  let previousPlayer: Vector3 | undefined
  let flashLeft = 0

  function visible(entity: typeof mine, value: boolean): void {
    if (VisibilityComponent.get(entity).visible !== value) VisibilityComponent.getMutable(entity).visible = value
  }

  function enter(next: SuperMinePhase): void {
    phase = next
    elapsed = 0
  }

  function reset(): void {
    enter('approach')
    previousPlayer = undefined
    flashLeft = 0
    for (const entity of [mine, beacon, line, contact, impact]) visible(entity, false)
  }

  function aim(at: Vector3, player: Vector3, limit: number): void {
    const offset = flat(Vector3.subtract(player, at))
    if (Vector3.lengthSquared(offset) <= epsilon) return
    const change = Math.atan2(offset.x, offset.z) - yaw
    const angle = Math.atan2(Math.sin(change), Math.cos(change))
    yaw += Math.max(-limit, Math.min(limit, angle))
    Transform.getMutable(mine).rotation = Quaternion.fromEulerDegrees(0, yaw * degrees + 180, 0)
  }

  function start(player: Vector3): void {
    reset()
    const eye = target.eyeAnchor()
    const away = flat(Vector3.subtract(player, eye))
    let source = turrets[0]
    let alignment = -Infinity
    for (const turret of turrets) {
      const inward = Vector3.normalize(flat(Vector3.subtract(eye, turret)))
      const score = Vector3.dot(inward, away)
      if (score > alignment) {
        alignment = score
        source = turret
      }
    }
    const outward = Vector3.normalize(flat(Vector3.subtract(source, COLISEUM_POSITION)))
    const at = Vector3.add(COLISEUM_POSITION, Vector3.scale(outward, 21.25))
    Transform.getMutable(mine).position = at
    aim(at, player, Infinity)
    previousPlayer = player
    visible(mine, true)
    visible(beacon, true)
  }

  function direction(): Vector3 {
    return Vector3.create(Math.sin(yaw), 0, Math.cos(yaw))
  }

  function eyeContact(at: Vector3, travel: Vector3): number {
    return contactFraction(flat(Vector3.subtract(at, target.eyeAnchor())), travel, eyeRadius)
  }

  function drawGuide(): void {
    const guiding = phase === 'aim' || phase === 'lock'
    const blinking = phase === 'lock' && Math.floor((elapsed + epsilon) / .05) % 2 === 1
    visible(line, guiding && !blinking)
    visible(contact, false)
    if (!guiding) return

    const at = Transform.get(mine).position
    const forward = direction()
    const wall = wallExit(at, forward, wallRadius)
    const eye = eyeContact(at, Vector3.scale(forward, wall))
    const hitsEye = eye <= 1
    const distance = wall * Math.min(eye, 1)
    const midpoint = Vector3.add(at, Vector3.scale(forward, distance / 2))
    const guide = Transform.getMutable(line)
    guide.position = Vector3.create(midpoint.x, COLISEUM_POSITION.y + .035, midpoint.z)
    guide.rotation = Quaternion.fromEulerDegrees(0, yaw * degrees, 0)
    guide.scale = Vector3.create(.24, .025, Math.max(epsilon, distance))
    visible(line, distance > epsilon && !blinking)
    if (hitsEye) {
      const end = Vector3.add(at, Vector3.scale(forward, distance))
      Transform.getMutable(contact).position = Vector3.create(end.x, COLISEUM_POSITION.y + .45, end.z)
      visible(contact, !blinking)
    }
  }

  function update(dt: number, player: Vector3): boolean {
    if (flashLeft > 0) {
      flashLeft = Math.max(0, flashLeft - dt)
      if (flashLeft === 0) visible(impact, false)
    }
    const from = previousPlayer &&
      Vector3.length(flat(Vector3.subtract(player, previousPlayer))) <= PLAYER_MOVEMENT.runSpeed * dt + .1
      ? previousPlayer : player
    previousPlayer = player
    let left = dt
    while (left > epsilon && phase !== 'complete') {
      const duration = phase === 'aim' ? trackingTime : phase === 'lock' ? lockTime : phase === 'retry' ? retryTime : Infinity
      const step = Math.min(left, .025, duration - elapsed)
      const playerFrom = Vector3.lerp(from, player, (dt - left) / dt)
      const playerTo = Vector3.lerp(from, player, (dt - left + step) / dt)
      const at = Transform.get(mine).position
      if (phase === 'approach') {
        const offset = flat(Vector3.subtract(at, playerFrom))
        if (Vector3.lengthSquared(offset) <= stopDistance ** 2) {
          aim(at, playerFrom, Infinity)
          enter('aim')
          continue
        }
        aim(at, playerTo, maxTurn * step)
        const forward = direction()
        const travel = Vector3.scale(forward, approachSpeed * step)
        const relative = Vector3.subtract(travel, flat(Vector3.subtract(playerTo, playerFrom)))
        const crossing = contactFraction(offset, relative, stopDistance)
        const wall = wallExit(at, forward, wallRadius) / (approachSpeed * step)
        const fraction = Math.min(1, crossing, wall)
        Transform.getMutable(mine).position = Vector3.add(at, Vector3.scale(travel, fraction))
        if (crossing <= 1 && crossing <= wall) {
          enter('aim')
          left -= step * crossing
          continue
        }
        if (wall <= 1) {
          enter('retry')
          left -= step * wall
          continue
        }
      } else if (phase === 'dash') {
        const forward = direction()
        const distance = dashSpeed * step
        const travel = Vector3.scale(forward, distance)
        const eye = eyeContact(at, travel)
        const hit = groundedContact(at, travel, playerFrom, playerTo, hitRadius)
        const wall = wallExit(at, forward, wallRadius) / distance
        const first = Math.min(eye, hit, wall)
        const end = Vector3.add(at, Vector3.scale(travel, Math.min(1, first)))
        Transform.getMutable(mine).position = end
        if (first <= 1) {
          if (first === eye || first === hit) {
            Transform.getMutable(impact).position = Vector3.add(end, Vector3.create(0, .06, 0))
            flashLeft = .3
            visible(impact, true)
          }
          if (first === eye) {
            target.breakMineArmor()
            enter('complete')
            visible(mine, false)
            visible(beacon, false)
          } else {
            if (first === hit && !target.hitPlayer(damage)) return false
            enter('retry')
          }
          left -= step * first
          continue
        }
      } else if (phase === 'aim') {
        aim(at, playerTo, maxTurn * step)
      }
      elapsed += step
      left -= step
      if (elapsed + epsilon >= duration) {
        if (phase === 'aim') enter('lock')
        else if (phase === 'lock') enter('dash')
        else if (phase === 'retry') {
          aim(at, playerTo, Infinity)
          enter('approach')
        }
      }
    }
    drawGuide()
    return true
  }

  return { start, reset, update, status: (): SuperMineStatus => ({ phase, elapsed }) }
}
