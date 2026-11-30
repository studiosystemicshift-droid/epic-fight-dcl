import {
  Billboard, BillboardMode, ColliderLayer, engine, Entity, GltfContainer, MeshCollider,
  Name, TextAlignMode, TextShape, Transform, VisibilityComponent
} from '@dcl/sdk/ecs'
import { Color4, Vector3 } from '@dcl/sdk/math'
import { DRAFT_WEAPONS, DraftWeapon, REACTOR } from './config'
import { canDraftTurret, FightPhase, FightState, mainCoresRemaining } from './state'

export function createBossTurrets(state: FightState, mounts: Record<DraftWeapon, Entity>) {
  const targets = new Map<number, DraftWeapon>()
  const markers = { laser: Vector3.create(0, .32, .92),
    mortar: Vector3.create(0, .36, .42), mines: Vector3.create(0, .14, .21) }
  const turrets = (Object.keys(mounts) as DraftWeapon[]).map(kind => {
    const mount = mounts[kind]
    const info = DRAFT_WEAPONS[kind]
    const tint = Color4.fromHexString(info.color)

    const marker = engine.addEntity()
    Name.create(marker, { value: 'Draft_' + kind + '_Marker' })
    Transform.create(marker, { parent: mount, position: markers[kind], scale: Vector3.create(0.48, 0.48, 0.48) })
    VisibilityComponent.create(marker, { visible: false })

    const label = engine.addEntity()
    Name.create(label, { value: 'Draft_' + kind + '_HP' })
    Transform.create(label, { parent: mount, position: Vector3.create(0, markers[kind].y + 0.6, markers[kind].z), scale: Vector3.One() })
    TextShape.create(label, {
      text: '', fontSize: 3, textColor: tint, textAlign: TextAlignMode.TAM_MIDDLE_CENTER,
      outlineColor: Color4.Black(), outlineWidth: 0.15
    })
    Billboard.create(label, { billboardMode: BillboardMode.BM_Y })
    VisibilityComponent.create(label, { visible: false })
    targets.set(mount, kind)
    targets.set(marker, kind)
    return { kind, mount, marker, label, showing: false }
  })

  function update(tutorial = false, encounterVisible = true): void {
    const bossExposed = state.phase === FightPhase.ACTIVE && mainCoresRemaining(state) === 0
    for (const item of turrets) {
      const mounted = encounterVisible && (tutorial || state.weapon !== item.kind)
      const mask = !tutorial && mounted && (bossExposed || !state.turretUsed[item.kind]) ? ColliderLayer.CL_POINTER : ColliderLayer.CL_NONE
      if (VisibilityComponent.get(item.mount).visible !== mounted) {
        VisibilityComponent.getMutable(item.mount).visible = mounted
      }
      if (GltfContainer.get(item.mount).visibleMeshesCollisionMask !== mask) {
        GltfContainer.getMutable(item.mount).visibleMeshesCollisionMask = mask
      }
      const showing = encounterVisible && !tutorial && canDraftTurret(state, item.kind)
      if (showing !== item.showing) {
        item.showing = showing
        VisibilityComponent.getMutable(item.marker).visible = showing
        VisibilityComponent.getMutable(item.label).visible = showing
        if (showing) MeshCollider.setSphere(item.marker, ColliderLayer.CL_POINTER)
        else MeshCollider.deleteFrom(item.marker)
      }
      if (showing) {
        const title = DRAFT_WEAPONS[item.kind].title
        const text = `${title}  ${state.turretHp[item.kind]} / ${REACTOR.turretMaxHp}`
        if (TextShape.get(item.label).text !== text) TextShape.getMutable(item.label).text = text
      }
    }
  }

  return { targets, update }
}
