import { ColliderLayer, engine, GltfContainer, GltfContainerLoadingState, LoadingState, Name, Transform } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import { movePlayerTo } from '~system/RestrictedActions'
import { ARENA_ASSETS, ARENA_PLACEMENT } from './arenaAssets'
import type { CombatCheckpoint } from './checkpointTravel'

export const COLISEUM_POSITION = Vector3.create(16, 45, 64)
const arenaHalfWidth = 28.80
const upperLanding = Vector3.create(16, 46, 48)
const upperTarget = Vector3.create(16, 47.5, 64)
const hallLanding = Vector3.create(ARENA_PLACEMENT.gate.x, ARENA_PLACEMENT.floorY + 1, ARENA_PLACEMENT.gate.z + 4)
const hallTarget = Vector3.create(hallLanding.x, hallLanding.y + .5, hallLanding.z + 18)

export function createPhase2Coliseum() {
  const arena = engine.addEntity()
  Name.create(arena, { value: 'Phase2_Coliseum' })
  Transform.create(arena, {
    position: COLISEUM_POSITION,
    rotation: ARENA_PLACEMENT.rotation,
    scale: Vector3.One()
  })
  GltfContainer.create(arena, {
    src: ARENA_ASSETS.coliseum,
    visibleMeshesCollisionMask: ColliderLayer.CL_PHYSICS | ColliderLayer.CL_POINTER,
    invisibleMeshesCollisionMask: ColliderLayer.CL_NONE
  })

  function ready(destination: CombatCheckpoint): boolean {
    return destination === 'phase1' ||
      GltfContainerLoadingState.getOrNull(arena)?.currentState === LoadingState.FINISHED
  }

  function arrivingAt(destination: CombatCheckpoint, position: Vector3): boolean {
    const at = destination === 'phase1' ? hallLanding : upperLanding
    return Math.hypot(position.x - at.x, position.z - at.z) <= 1.5 &&
      position.y >= at.y - 1.2 && position.y <= at.y + 2.5
  }

  function contains(position: Vector3): boolean {
    return position.y >= COLISEUM_POSITION.y - .5 &&
      Math.abs(position.x - COLISEUM_POSITION.x) <= arenaHalfWidth &&
      Math.abs(position.z - COLISEUM_POSITION.z) <= arenaHalfWidth
  }

  async function moveTo(destination: CombatCheckpoint): Promise<boolean> {
    const hall = destination === 'phase1'
    const target = hall ? hallTarget : upperTarget
    try {
      const result = await movePlayerTo({
        newRelativePosition: hall ? hallLanding : upperLanding,
        cameraTarget: target,
        avatarTarget: target
      })
      return result.success
    } catch (error) {
      console.error('[Checkpoint] Teleport failed', error)
      return false
    }
  }

  return { ready, contains, arrivingAt, moveTo }
}
