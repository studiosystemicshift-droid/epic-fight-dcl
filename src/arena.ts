import { ColliderLayer, engine, Entity, GltfContainer, LightSource, MeshCollider, Name, Transform, VisibilityComponent } from '@dcl/sdk/ecs'
import { Color3, Quaternion, Vector3 } from '@dcl/sdk/math'
import { ARENA_ASSETS, ArenaAsset, ARENA_PLACEMENT } from './arenaAssets'

const solid = ColliderLayer.CL_PHYSICS | ColliderLayer.CL_POINTER
const solidModels = new Set<ArenaAsset>([
  'arenaStatic', 'mainGate', 'gateUpper', 'phase1BossHull', 'corePedestal', 'coreCrystal'
])

export function model(
  name: string,
  asset: ArenaAsset,
  position: Vector3,
  options: { scale?: Vector3; rotation?: Quaternion; visible?: boolean; parent?: Entity; collisionMask?: number } = {}
): Entity {
  const entity = engine.addEntity()
  const visible = options.visible ?? true
  Name.create(entity, { value: name })
  Transform.create(entity, {
    position,
    rotation: options.rotation ?? ARENA_PLACEMENT.rotation,
    scale: options.scale ?? Vector3.One(),
    parent: options.parent ?? engine.RootEntity
  })
  const collisionMask = options.collisionMask ?? (solidModels.has(asset) ? solid : ColliderLayer.CL_NONE)
  GltfContainer.create(entity, {
    src: ARENA_ASSETS[asset],
    visibleMeshesCollisionMask: visible ? collisionMask : ColliderLayer.CL_NONE,
    invisibleMeshesCollisionMask: ColliderLayer.CL_NONE
  })
  VisibilityComponent.create(entity, { visible })
  return entity
}

export function setSolidModelVisible(entity: Entity, visible: boolean): void {
  if (VisibilityComponent.get(entity).visible === visible) return
  VisibilityComponent.getMutable(entity).visible = visible
  GltfContainer.getMutable(entity).visibleMeshesCollisionMask = visible ? solid : ColliderLayer.CL_NONE
}

export function createAirlockGate(shotPassThrough?: Set<number>) {
  const lower = model('Main_Gate', 'mainGate', ARENA_PLACEMENT.gate)
  const upper = model('Main_Gate_Upper', 'gateUpper', ARENA_PLACEMENT.gateUpper)
  const slideDuration = 1
  let open = false
  let progress = 0
  let examBarrier: Entity | undefined

  return {
    setExamBarrier(active: boolean): void {
      if (active && examBarrier === undefined) {
        // The closed gate leaves span 8.383 m from floor level up to Y = 6.489.
        const height = 6.489 - ARENA_PLACEMENT.floorY
        const barrier = engine.addEntity()
        Name.create(barrier, { value: 'Airlock_Exam_Barrier' })
        Transform.create(barrier, {
          position: Vector3.create(ARENA_PLACEMENT.gate.x, ARENA_PLACEMENT.floorY + height / 2, ARENA_PLACEMENT.gate.z),
          scale: Vector3.create(8.384, height, .25)
        })
        MeshCollider.setBox(barrier, ColliderLayer.CL_PHYSICS)
        // Combat queries include the physics layer as well as the pointer layer.
        shotPassThrough?.add(barrier)
        examBarrier = barrier
      } else if (!active && examBarrier !== undefined) {
        shotPassThrough?.delete(examBarrier)
        engine.removeEntity(examBarrier)
        examBarrier = undefined
      }
    },
    setAirlockGateOpen(value: boolean): void {
      open = value
    },
    update(dt: number): void {
      const target = open ? 1 : 0
      if (progress === target) return
      progress = open ? Math.min(target, progress + dt / slideDuration)
        : Math.max(target, progress - dt / slideDuration)
      const eased = progress * progress * (3 - 2 * progress)
      Transform.getMutable(lower).position = Vector3.add(ARENA_PLACEMENT.gate, Vector3.create(0, -3.1 * eased, 0))
      Transform.getMutable(upper).position = Vector3.add(ARENA_PLACEMENT.gateUpper, Vector3.create(0, 4.5 * eased, 0))
      setSolidModelVisible(lower, progress < 1)
      setSolidModelVisible(upper, progress < 1)
    }
  }
}

export function createArena() {
  // Arena_Static is instantiated by the Creator Hub composite, including its collider masks.
  for (const [index, position] of ARENA_PLACEMENT.fillLights.entries()) {
    const light = engine.addEntity()
    Name.create(light, { value: 'Arena_Fill_' + index })
    Transform.create(light, { position, scale: Vector3.One() })
    LightSource.create(light, {
      type: LightSource.Type.Point({}),
      color: Color3.create(0.83, 0.91, 1),
      intensity: 12000,
      range: 32,
      shadow: false
    })
  }
  return createAirlockGate()
}

export type Arena = ReturnType<typeof createArena>
