import {
  AvatarAnchorPointType, AvatarAttach, ColliderLayer, engine, Entity,
  Name, Transform, VisibilityComponent
} from '@dcl/sdk/ecs'
import { Quaternion, Vector3 } from '@dcl/sdk/math'
import { model } from './arena'
import type { ArenaAsset } from './arenaAssets'

type VisualOptions = Omit<NonNullable<Parameters<typeof model>[3]>, 'collisionMask'>

export function visual(name: string, asset: ArenaAsset, position: Vector3, options: VisualOptions = {}): Entity {
  return model(name, asset, position, {
    rotation: Quaternion.Identity(), ...options, collisionMask: ColliderLayer.CL_NONE
  })
}

export function showVisual(entity: Entity, visible: boolean): void {
  const state = VisibilityComponent.getMutable(entity)
  if (state.visible !== visible) state.visible = visible
}

const handMounts = {
  laser: { asset: 'heldLaser', size: .55 },
  mine: { asset: 'heldMine', size: .63 },
  mortar: { asset: 'heldMortar', size: .56 }
} as const

export function createHeldModels(prefix: string) {
  const anchor = engine.addEntity()
  Name.create(anchor, { value: prefix + '_Grip' })
  Transform.create(anchor, { scale: Vector3.One() })
  AvatarAttach.create(anchor, { anchorPointId: AvatarAnchorPointType.AAPT_RIGHT_HAND })
  const mounts = Object.entries(handMounts).map(([gun, { asset, size }]) => ({
    gun, entity: visual(prefix + '_Held_' + gun, asset, Vector3.create(0, .035, -.025), {
      parent: anchor, rotation: Quaternion.Identity(), visible: false,
      scale: Vector3.create(size, size, size)
    })
  }))
  return (selected?: string) => {
    for (const {gun, entity} of mounts) showVisual(entity, gun === selected)
  }
}
