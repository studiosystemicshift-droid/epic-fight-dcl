import { ColliderLayer, engine, GltfContainer, MeshCollider, Name, Transform } from '@dcl/sdk/ecs'
import { Quaternion, Vector3 } from '@dcl/sdk/math'
import { model, setSolidModelVisible } from './arena'
import { ARENA_ASSETS } from './arenaAssets'
import { createBossAttacks } from './bossAttacks'
import { aimForward, authoredWeapons, muzzlePosition } from './authoredWeapons'
import { createBossTurrets } from './bossTurrets'
import { bossMoveSpeed, homePosition, PlayerWeapon, REACTOR } from './config'
import { Fight, FightPhase, mainCoresRemaining } from './state'
import { sphereRayHit } from './shotTrace'

const shellScale = 1.04
const hurtboxDiameter = 3.6
const aimAssistRadius = 2.4
const entranceFacing = Quaternion.fromEulerDegrees(0, 180, 0)
const hitPunch = 0.025
const mortarMount = Vector3.create(-4.8, 0.32, -0.8)
const minesMount = Vector3.create(0, -4.8, -0.32)
const laserMount = Vector3.create(4.8, 0, -0.8)
const weaponSizes = { laser: 2.55, mortar: 2.55, mine: 1.2 } as const
const beamFlip = Quaternion.fromEulerDegrees(0, 180, 0)

export function createBoss(
  fight: Fight,
  wallBuffers: ReadonlySet<number>,
  blocksFrom: (source: Vector3) => boolean,
  shieldContactDistance: (source: Vector3, target: Vector3) => number | undefined
) {
  const root = engine.addEntity()
  Name.create(root, { value: 'Boss_Root' })
  Transform.create(root, { position: homePosition, rotation: Quaternion.Identity(), scale: Vector3.One() })

  const eyeRig = engine.addEntity()
  Name.create(eyeRig, { value: 'Boss_Eye_Rig' })
  Transform.create(eyeRig, { parent: root, position: Vector3.Zero(), rotation: entranceFacing, scale: Vector3.One() })

  const ring = engine.addEntity()
  Name.create(ring, { value: 'Boss_Weapon_Ring' })
  Transform.create(ring, { parent: root, position: Vector3.Zero(), scale: Vector3.One() })

  const body = model('Boss_Body', 'phase1BossHull', Vector3.Zero(), {
    parent: eyeRig,
    rotation: Quaternion.Identity(),
    scale: Vector3.create(shellScale, shellScale, shellScale),
    collisionMask: ColliderLayer.CL_PHYSICS | ColliderLayer.CL_POINTER
  })
  function mount(kind: keyof typeof weaponSizes, name: string, position: Vector3) {
    const size = weaponSizes[kind]
    return model(name, authoredWeapons[kind].asset, position, {
      parent: ring, rotation: Quaternion.Identity(), scale: Vector3.create(size, size, size),
      collisionMask: ColliderLayer.CL_POINTER
    })
  }

  const weapons = {
    laser: mount('laser', 'Boss_Laser', laserMount),
    mortar: mount('mortar', 'Boss_Mortar', mortarMount),
    mines: mount('mine', 'Boss_Mines', minesMount)
  }
  const turrets = createBossTurrets(fight.state, weapons)
  const hurtbox = engine.addEntity()
  Name.create(hurtbox, { value: 'Boss_Hurtbox' })
  Transform.create(hurtbox, { parent: root, position: Vector3.Zero(), scale: Vector3.create(hurtboxDiameter, hurtboxDiameter, hurtboxDiameter) })
  const bossHitEntities = new Set<number>([root, eyeRig, body, hurtbox, ...Object.values(weapons)])

  let currentPosition = homePosition
  let tutorialActive = false
  let encounterVisible = true
  let rigScale = 1
  const attacks = createBossAttacks(fight, body, wallBuffers, blocksFrom, shieldContactDistance, flyTo, probeMuzzle)

  function place(at: Vector3): void {
    if (currentPosition === at) return
    currentPosition = at
    Transform.getMutable(root).position = at
  }

  function flyTo(destination: Vector3, dt: number): boolean {
    const distance = Math.hypot(destination.x - currentPosition.x, destination.z - currentPosition.z)
    const travel = bossMoveSpeed * dt
    if (distance <= Math.max(0.25, travel)) {
      place(destination)
      return true
    }
    const fraction = travel / distance
    place(Vector3.create(
      currentPosition.x + (destination.x - currentPosition.x) * fraction,
      homePosition.y,
      currentPosition.z + (destination.z - currentPosition.z) * fraction
    ))
    return false
  }
  let punchRemaining = 0

  function setPunchScale(): void {
    const scale = shellScale * (1 + hitPunch * (punchRemaining / REACTOR.hitFlashDuration))
    Transform.getMutable(body).scale = Vector3.create(scale, scale, scale)
  }

  function vulnerable(): boolean {
    return encounterVisible && !tutorialActive && fight.state.phase === FightPhase.ACTIVE && mainCoresRemaining(fight.state) === 0
  }

  function syncHurtbox(): void {
    const exposed = vulnerable()
    if (exposed === MeshCollider.has(hurtbox)) return
    if (exposed) MeshCollider.setSphere(hurtbox, ColliderLayer.CL_POINTER)
    else MeshCollider.deleteFrom(hurtbox)
  }

  function traceBoss(from: Vector3, to: Vector3) {
    if (vulnerable()) return sphereRayHit(from, to, Transform.get(root).position, aimAssistRadius, hurtbox)
  }

  function hit(entityId: number, damage: number, weapon: PlayerWeapon): boolean {
    if (vulnerable() && bossHitEntities.has(entityId)) {
      if (weapon === 'basic' && fight.applyBossDamage(damage)) {
        punchRemaining = REACTOR.hitFlashDuration
        setPunchScale()
        syncHurtbox()
      }
      return true
    }
    const turret = turrets.targets.get(entityId)
    if (turret !== undefined) {
      if (weapon === 'basic' && fight.applyTurretDamage(turret, damage)) turrets.update()
      return true
    }
    return bossHitEntities.has(entityId) || attacks.hasMine(entityId)
  }

  function ringFacing(anchor: Vector3, target: Vector3): Quaternion {
    const offset = Vector3.subtract(target, anchor)
    return aimForward(Vector3.create(-offset.x, 0, -offset.z))
  }

  function probeMuzzle(anchor: Vector3, target: Vector3): Vector3 {
    const pivot = Vector3.add(anchor, Vector3.rotate(laserMount, ringFacing(anchor, target)))
    return muzzlePosition('laser', weaponSizes.laser, pivot, Vector3.normalize(Vector3.subtract(target, pivot)))
  }

  function aim(target: Vector3) {
    const ringRotation = ringFacing(currentPosition, target)
    Transform.getMutable(ring).rotation = ringRotation
    const inverse = Quaternion.create(-ringRotation.x, -ringRotation.y, -ringRotation.z, ringRotation.w)
    const aimMount = (kind: keyof typeof weaponSizes, entity: typeof root, offset: Vector3) => {
      const pivot = Vector3.add(currentPosition, Vector3.rotate(Vector3.scale(offset, rigScale), ringRotation))
      const delta = Vector3.subtract(target, pivot)
      const localFacing = aimForward(Vector3.rotate(delta, inverse))
      Transform.getMutable(entity).rotation = localFacing
      const rotation = Quaternion.multiply(ringRotation, localFacing)
      const direction = Vector3.rotate(Vector3.Forward(), rotation)
      return { rotation, direction, origin: muzzlePosition(kind, weaponSizes[kind] * rigScale, pivot, direction) }
    }
    const laser = aimMount('laser', weapons.laser, laserMount)
    const mortar = aimMount('mortar', weapons.mortar, mortarMount)
    const mines = aimMount('mine', weapons.mines, minesMount)
    return {
      laser: { ...laser, rotation: Quaternion.multiply(laser.rotation, beamFlip) },
      mortar: mortar.origin, mines: mines.origin,
      ringRight: Vector3.rotate(Vector3.Right(), mines.rotation)
    }
  }

  function faceEye(target: Vector3): void {
    const delta = Vector3.subtract(target, currentPosition)
    if (Vector3.lengthSquared(delta) > 1e-8) Transform.getMutable(eyeRig).rotation = aimForward(delta)
  }

  function clearAttacks(): void {
    attacks.reset()
    place(homePosition)
  }

  function setTutorialActive(active: boolean): void {
    if (tutorialActive === active) return
    tutorialActive = active
    clearAttacks()
    if (!active) {
      setRigScale(1)
      setExamHull(false)
    }
    GltfContainer.getMutable(body).visibleMeshesCollisionMask = active
      ? ColliderLayer.CL_NONE : ColliderLayer.CL_PHYSICS | ColliderLayer.CL_POINTER
    turrets.update(active, encounterVisible)
    syncHurtbox()
  }

  function setExamHull(exam: boolean): void {
    GltfContainer.getMutable(body).src = exam ? ARENA_ASSETS.phase2BossHull : ARENA_ASSETS.phase1BossHull
  }

  function setRigScale(scale: number): void {
    rigScale = scale
    Transform.getMutable(root).scale = Vector3.create(scale, scale, scale)
  }

  function poseForTutorial(position: Vector3, target: Vector3, scale: number) {
    setRigScale(scale)
    place(position)
    faceEye(target)
    return aim(target)
  }

  function update(dt: number): void {
    if (tutorialActive || !encounterVisible) return
    turrets.update()
    syncHurtbox()
    if (punchRemaining > 0) {
      punchRemaining = Math.max(0, punchRemaining - dt)
      setPunchScale()
    }

    const player = Transform.getOrNull(engine.PlayerEntity)
    const heldWeapon = fight.state.weapon
    if (!player || fight.state.phase !== FightPhase.ACTIVE) {
      clearAttacks()
      return
    }

    const target = Vector3.add(player.position, Vector3.create(0, 1.3, 0))
    if (heldWeapon === 'basic') {
      clearAttacks()
      aim(target)
    } else {
      attacks.update(dt, player.position, target, heldWeapon, () => aim(target))
    }
    faceEye(target)
    if (fight.state.phase !== FightPhase.ACTIVE) clearAttacks()
  }

  function reset(): void {
    clearAttacks()
    turrets.update(tutorialActive, encounterVisible)
    syncHurtbox()
    punchRemaining = 0
    setPunchScale()
    Transform.getMutable(eyeRig).rotation = entranceFacing
    Transform.getMutable(ring).rotation = Quaternion.Identity()
  }

  function setEncounterVisible(visible: boolean): void {
    encounterVisible = visible
    syncHurtbox()
    setSolidModelVisible(body, visible)
    turrets.update(tutorialActive, visible)
  }

  return { hit, traceBoss, isVulnerablePart: (id: number) => vulnerable() && bossHitEntities.has(id), update, reset, setEncounterVisible, setTutorialActive, setExamHull, poseForTutorial, stopAttacks: attacks.reset, tutorialLaser: attacks.tutorialLaser, attackStatus: attacks.status }
}
