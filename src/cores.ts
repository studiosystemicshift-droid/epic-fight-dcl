import {
  Billboard,
  BillboardMode,
  ColliderLayer,
  engine,
  Entity,
  GltfContainer,
  GltfNodeModifiers,
  Material,
  MeshRenderer,
  Name,
  RaycastHit,
  TextAlignMode,
  TextShape,
  Transform,
  VisibilityComponent
} from '@dcl/sdk/ecs'
import { Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { gameAudio } from './audio'
import { model } from './arena'
import { showVisual, visual } from './modelVisuals'
import { ARENA_PLACEMENT } from './arenaAssets'
import { CoreId, CORE_MAX_HP, CORE_MOUNTS, DRAFT_WEAPONS, PlayerWeapon } from './config'
import { CoreShieldKind, coreShieldEntry, createCoreShield, cylinderEntry, mineCutHeight, mortarShieldHeight } from './coreShields'
import { Fight } from './state'

const crystalMask = ColliderLayer.CL_PHYSICS | ColliderLayer.CL_POINTER
const punchDuration = 0.12
const punchAmount = 0.15
const crystalOffset = Vector3.create(0, 1.78476842, 0)
const labelOffset = Vector3.create(0, 4.45, 0)
const armorLayout: Record<CoreId, CoreShieldKind> = { 1: 'mortar', 2: 'mines', 3: 'laser' }
const bodyRadius = 1.05
const bodyHeight = 2.15
const pedestalHeight = .91
const hpText = (hp: number, max: number) => hp > 0 ? `${hp} / ${max} HP` : 'DESTROYED'
const barWidth = 1.8
const barPosition = Vector3.create(0, 4.13, 0)

function createHealthBar(name: string, parent: Entity) {
  const make = (part: string, scale: Vector3, color: Color4) => {
    const entity = engine.addEntity()
    Name.create(entity, { value: name + part })
    Transform.create(entity, { parent, position: barPosition, scale })
    MeshRenderer.setBox(entity)
    Material.setBasicMaterial(entity, { diffuseColor: color })
    Billboard.create(entity, { billboardMode: BillboardMode.BM_Y })
    VisibilityComponent.create(entity, { visible: true })
    return entity
  }
  const background = make('_HP_Background', Vector3.create(barWidth + .08, .16, .03), Color4.create(.05, .07, .09, 1))
  const fill = make('_HP_Fill', Vector3.create(barWidth, .1, .04), Color4.create(.32, .94, .72, 1))
  function showHealth(fraction: number): void {
    VisibilityComponent.getMutable(background).visible = fraction > 0
    VisibilityComponent.getMutable(fill).visible = fraction > 0
    Transform.getMutable(fill).scale = Vector3.create(Math.max(.001, barWidth * fraction), .1, .04)
  }
  return { showHealth, bars: [background, fill] }
}

function createCoreBody(name: string, base: Vector3, maxHp: number) {
  const parent = engine.addEntity()
  Name.create(parent, { value: name + '_Anchor' })
  Transform.create(parent, { position: base, scale: Vector3.One() })
  const pedestal = model(name + '_Pedestal', 'corePedestal', Vector3.Zero(), {
    parent, rotation: Quaternion.Identity(), collisionMask: ColliderLayer.CL_PHYSICS
  })
  const crystal = model(name, 'coreCrystal', crystalOffset, {
    parent, rotation: Quaternion.Identity(), collisionMask: crystalMask
  })
  const frame = visual(name + '_Frame', 'coreFrame', Vector3.Zero(), { parent })
  const label = engine.addEntity()
  Name.create(label, { value: name + '_Status' })
  Transform.create(label, { parent, position: labelOffset, scale: Vector3.One() })
  TextShape.create(label, {
    text: hpText(maxHp, maxHp),
    fontSize: 5,
    textColor: Color4.White(),
    outlineColor: Color4.Black(),
    outlineWidth: 0.1,
    textAlign: TextAlignMode.TAM_MIDDLE_CENTER
  })
  Billboard.create(label, { billboardMode: BillboardMode.BM_Y })
  const { showHealth, bars } = createHealthBar(name, parent)

  function setScale(remaining: number): void {
    const scale = 1 + punchAmount * (remaining / punchDuration)
    Transform.getMutable(crystal).scale = Vector3.create(scale, scale, scale)
  }

  function setHealth(hp: number): void {
    TextShape.getMutable(label).text = hpText(hp, maxHp)
    showHealth(hp / maxHp)
  }

  function remove(): void {
    for (const entity of [pedestal, crystal, frame, label, ...bars, parent]) engine.removeEntity(entity)
  }

  return { parent, pedestal, crystal, frame, setHealth, setScale, remove }
}

export function createCores(fight: Fight) {
  const cores = CORE_MOUNTS.map(({ id, name, position }) => {
    const armor = armorLayout[id]
    const maxHp = CORE_MAX_HP[id]
    const base = Vector3.create(position.x, ARENA_PLACEMENT.floorY, position.z)
    const body = createCoreBody(name, base, maxHp)
    const { parent, crystal } = body
    const shield = createCoreShield(name, armor, parent)
    const { r, g, b } = shield.color
    GltfNodeModifiers.create(crystal, {
      modifiers: [{
        path: '',
        material: { material: { $case: 'pbr', pbr: {
          albedoColor: Color4.create(r, g, b, 1), emissiveColor: shield.color, emissiveIntensity: 1
        } } }
      }]
    })
    return { ...body, id, name, armor, shield, maxHp, punchRemaining: 0 }
  })
  const parts = new Map<number, { core: typeof cores[number]; part: 'crystal' | 'pedestal' | 'frame' | 'shield' }>()
  for (const core of cores) {
    parts.set(core.crystal, { core, part: 'crystal' })
    parts.set(core.pedestal, { core, part: 'pedestal' })
    parts.set(core.frame, { core, part: 'frame' })
    parts.set(core.shield.entity, { core, part: 'shield' })
  }

  type Core = typeof cores[number]

  function bodyPart(core: Core, localHeight: number): Entity {
    return localHeight <= pedestalHeight ? core.pedestal : core.frame
  }

  function closestBodyPoint(local: Vector3): Vector3 {
    const horizontal = Math.hypot(local.x, local.z)
    const scale = horizontal > bodyRadius ? bodyRadius / horizontal : 1
    return Vector3.create(local.x * scale, Math.max(0, Math.min(bodyHeight, local.y)), local.z * scale)
  }

  function shieldEntry(core: Core, from: Vector3, direction: Vector3, weapon: PlayerWeapon) {
    return coreShieldEntry(core.armor, Transform.get(core.shield.entity).rotation,
      Vector3.subtract(from, Transform.get(core.parent).position), direction, weapon)
  }

  function trace(from: Vector3, to: Vector3, weapon: PlayerWeapon): RaycastHit | undefined {
    const travel = Vector3.subtract(to, from)
    const length = Vector3.length(travel)
    if (length <= 1e-9) return
    const direction = Vector3.scale(travel, 1 / length)
    let nearest: RaycastHit | undefined
    function consider(entityId: Entity, distance: number, normalHit: Vector3) {
      if (distance > length || (nearest && distance >= nearest.length)) return
      nearest = { entityId, length: distance, position: Vector3.add(from, Vector3.scale(direction, distance)),
        globalOrigin: from, direction, normalHit }
    }
    for (const core of cores) {
      const ground = Transform.get(core.parent).position
      const local = Vector3.subtract(from, ground)
      if (fight.state.coreHp[core.id] <= 0) {
        // A destroyed core still leaves a physical pedestal.
        if (weapon === 'mines' || weapon === 'mortar') {
          const foot = cylinderEntry(local, direction, 1.03, pedestalHeight)
          if (foot) consider(core.pedestal, foot.distance, foot.normal)
        }
        continue
      }
      const shell = shieldEntry(core, from, direction, weapon)
      if (shell && !shell.open) consider(core.shield.entity, shell.distance, shell.normal)
      const body = cylinderEntry(local, direction, bodyRadius, bodyHeight)
      if (body) consider(bodyPart(core, body.point.y), body.distance, body.normal)
      else if (Vector3.distanceSquared(local, closestBodyPoint(local)) <= 1e-12) {
        consider(bodyPart(core, local.y), 0, Vector3.negate(direction))
      }
    }
    return nearest
  }

  function blast(weapon: 'mines' | 'mortar', at: Vector3, approach: Vector3, radius: number) {
    const core = cores.find(({ id }) => id === DRAFT_WEAPONS[weapon].core)
    if (!core || fight.state.coreHp[core.id] <= 0) return
    const ground = Transform.get(core.parent).position
    const local = Vector3.subtract(at, ground)
    const surface = closestBodyPoint(local)
    if (Vector3.distanceSquared(local, surface) > radius ** 2) return
    const isMine = weapon === 'mines'
    const direction = Vector3.normalize(Vector3.subtract(at, approach))
    if (!isMine && direction.y >= -1e-6) return
    // A mine blast travels through a low side cutout. For a mortar,
    // follow its descending leg back to just above the roof opening.
    const route = isMine ? Vector3.normalize(Vector3.create(-local.x, 0, -local.z)) : direction
    const back = isMine ? 0 : Math.max(0, (mortarShieldHeight + .01 - local.y) / -direction.y)
    const origin = Vector3.subtract(at, Vector3.scale(route, back))
    const entry = shieldEntry(core, origin, route, weapon)
    const open = isMine
      ? local.y <= mineCutHeight && (!entry || entry.open)
      : entry?.open && entry.distance <= back + 1e-5
    return { entity: open ? bodyPart(core, surface.y) : core.shield.entity, end: Vector3.add(ground, surface) }
  }

  function hit(entityId: number, damage: number, weapon: PlayerWeapon, from?: Vector3, at?: Vector3): void {
    const target = parts.get(entityId)
    if (!target) return
    const { core, part } = target
    const hpBefore = fight.state.coreHp[core.id]
    if (hpBefore <= 0) return
    const canDamage = part !== 'shield'
    const applied = canDamage && fight.applyCoreDamage(core.id, damage, weapon)
    if (part === 'shield' || (canDamage && !applied)) core.shield.ricochet()

    const hp = fight.state.coreHp[core.id]
    if (from && at) {
      const heading = Vector3.subtract(from, at)
      const rotation = Transform.get(core.shield.entity).rotation
      const yaw = 2 * Math.atan2(rotation.y, rotation.w)
      const bearing = Math.atan2(heading.x, heading.z) - yaw
      const azimuth = ((bearing * 180 / Math.PI) % 360 + 360) % 360
      const elevation = Math.atan2(heading.y, Math.hypot(heading.x, heading.z)) * 180 / Math.PI
      const decision = part === 'shield' || (canDamage && !applied) ? 'BLOCKED' : 'PASSED'
      console.log(`[Cores:hit] ${decision}, Damage: ${hpBefore - hp}, Remaining HP: ${hp} (${core.name}, ${weapon}, ${part}, yaw=${azimuth.toFixed(1)}°, pitch=${elevation.toFixed(1)}°)`)
    }
    if (!applied) return
    core.punchRemaining = punchDuration
    core.setScale(punchDuration)
    core.setHealth(hp)
    console.log(`[Cores] ${core.name} hit: ${hp}/${core.maxHp}`)
    if (hp === 0) {
      gameAudio.play('explosion')
      core.shield.setActive(false)
      GltfContainer.getMutable(core.crystal).visibleMeshesCollisionMask = ColliderLayer.CL_NONE
      const destroyed = cores.filter(({ id }) => fight.state.coreHp[id] === 0).length
      console.log(`[Cores] ${core.name} DESTROYED (${destroyed}/${cores.length})`)
      if (destroyed === cores.length) console.log('[Cores] ALL 3 CORES DESTROYED')
    }
  }

  function update(dt: number): void {
    for (const core of cores) {
      core.shield.update(dt)
      if (core.punchRemaining === 0) continue
      core.punchRemaining = Math.max(0, core.punchRemaining - dt)
      core.setScale(core.punchRemaining)
      if (fight.state.coreHp[core.id] === 0 && core.punchRemaining === 0) {
        VisibilityComponent.getMutable(core.crystal).visible = false
        showVisual(core.frame, false)
      }
    }
  }

  function reset(): void {
    for (const core of cores) {
      core.punchRemaining = 0
      core.shield.setActive(true)
      core.setScale(0)
      VisibilityComponent.getMutable(core.crystal).visible = true
      showVisual(core.frame, true)
      GltfContainer.getMutable(core.crystal).visibleMeshesCollisionMask = crystalMask
      core.setHealth(core.maxHp)
    }
  }

  console.log('[Cores] Init complete', cores.length, cores.map(({ name }) => name).join(', '))
  return {
    hit, update, reset, trace, blast,
    isArmor: (entityId: number) => parts.get(entityId)?.part === 'shield',
    isCorePart: (entityId: number) => parts.has(entityId)
  }
}

const examBase = Vector3.create(ARENA_PLACEMENT.gate.x, ARENA_PLACEMENT.floorY, 34.15)
const examHeight = 2.802
const examRise = 1
const examMaxHp = 160

export function createExamCore() {
  let body: ReturnType<typeof createCoreBody> | undefined
  let hp = examMaxHp
  let elapsed = 0
  let punch = 0

  function start(): void {
    if (body) return
    hp = examMaxHp
    elapsed = 0
    punch = 0
    body = createCoreBody('Exam_Core', Vector3.add(examBase, Vector3.create(0, -examHeight, 0)), examMaxHp)
  }

  function update(dt: number): void {
    if (!body) return
    if (elapsed < examRise) {
      elapsed = Math.min(examRise, elapsed + dt)
      const t = elapsed / examRise
      const fraction = t * t * (3 - 2 * t)
      Transform.getMutable(body.parent).position = Vector3.add(examBase, Vector3.create(0, -examHeight * (1 - fraction), 0))
    }
    if (punch > 0) {
      punch = Math.max(0, punch - dt)
      body.setScale(punch)
    }
  }

  function isPart(entity: number): boolean {
    return !!body && (entity === body.pedestal || entity === body.frame || entity === body.crystal)
  }

  function ready(): boolean {
    return body !== undefined && elapsed >= examRise
  }

  function trace(from: Vector3, to: Vector3): RaycastHit | undefined {
    if (!body || !ready()) return
    const travel = Vector3.subtract(to, from)
    const length = Vector3.length(travel)
    if (length <= 1e-9) return
    const direction = Vector3.scale(travel, 1 / length)
    const local = Vector3.subtract(from, Transform.get(body.parent).position)
    const pedestal = cylinderEntry(local, direction, bodyRadius, pedestalHeight)
    const upper = cylinderEntry(local, direction, .725, examHeight)
    const hitsPedestal = pedestal && (!upper || pedestal.distance <= upper.distance)
    const hit = hitsPedestal ? pedestal : upper
    if (!hit || hit.distance > length) return
    return {
      entityId: hitsPedestal ? body.pedestal : body.frame,
      length: hit.distance,
      position: Vector3.add(from, Vector3.scale(direction, hit.distance)),
      normalHit: hit.normal, globalOrigin: from, direction
    }
  }

  function hit(entity: number, damage: number, weapon: PlayerWeapon): void {
    if (!body || !ready() || !isPart(entity) || weapon !== 'basic' || !Number.isFinite(damage) || damage <= 0) return
    hp = Math.max(0, hp - damage)
    if (hp === 0) {
      gameAudio.play('explosion')
      body.remove()
      body = undefined
      return
    }
    punch = punchDuration
    body.setScale(punch)
    body.setHealth(hp)
  }

  return {
    start, update, hit, trace, isPart, ready,
    status: () => ({ hp, maxHp: examMaxHp }) }
}
