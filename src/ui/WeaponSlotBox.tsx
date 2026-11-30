/** @jsx ReactEcs.createElement */
import ReactEcs, { Label, UiEntity } from '@dcl/sdk/react-ecs'
import type { Color4 } from '@dcl/sdk/math'
import { hudColors as c, hudSpace, passive } from './theme'

export type WeaponIconKind = 'basic' | 'laser' | 'mine' | 'mortar'
export const weaponSwitchFlash = .25

// Parts are left, top, width, height, with accents on the active mechanism or barrel.
type Part = readonly [number, number, number, number, accent?: boolean]
const silhouette: Record<WeaponIconKind, readonly Part[]> = {
  basic: [[19, 30, 52, 16], [68, 34, 15, 8], [28, 44, 13, 21], [45, 28, 19, 4], [22, 33, 37, 3, true]],
  laser: [[10, 34, 59, 14], [6, 40, 14, 14], [62, 37, 30, 7], [47, 45, 11, 16], [19, 36, 27, 4, true],
    [79, 38, 15, 4, true]],
  mine: [[13, 26, 56, 23], [65, 27, 19, 20], [36, 45, 22, 18], [39, 61, 16, 5], [19, 30, 30, 5, true],
    [72, 30, 13, 4, true]],
  mortar: [[14, 35, 51, 15], [25, 46, 37, 17], [42, 27, 35, 14], [68, 19, 22, 16], [84, 19, 8, 16, true],
    [20, 38, 24, 4, true]]
}

export function WeaponIcon({ kind, width = 100, height = 82, metal = c.weaponMetal, glow = c.weaponFlash }: {
  kind: WeaponIconKind; width?: number; height?: number; metal?: Color4; glow?: Color4
}) {
  const scale = Math.min(width / 100, height / 60)
  const offsetX = (width - 100 * scale) / 2
  const offsetY = (height - 82 * scale) / 2

  return (
    <UiEntity uiTransform={{ ...passive, width, height, flexShrink: 0 }}>
      {silhouette[kind].map(([left, top, partWidth, partHeight, accent], i) => (
        <UiEntity key={i} uiBackground={{ color: accent ? glow : metal }} uiTransform={{
          ...passive, positionType: 'absolute',
          position: { left: offsetX + left * scale, top: offsetY + top * scale },
          width: partWidth * scale, height: partHeight * scale, borderRadius: 2 * scale
        }} />
      ))}
    </UiEntity>
  )
}

export function WeaponSlotBox({ kind, title, switching }: {
  kind: WeaponIconKind; title: string; switching: boolean
}) {
  return (
    <UiEntity uiTransform={{ ...passive, positionType: 'absolute', position: { top: hudSpace.sideTop, left: 68 }, width: 148 }}>
      <UiEntity uiBackground={{ color: c.weaponBack }} uiTransform={{
        ...passive, width: 148, height: 148, padding: 10, flexDirection: 'column',
        justifyContent: 'space-between', alignItems: 'center',
        borderWidth: 3, borderColor: switching ? c.weaponFlash : c.weapon
      }}>
        <WeaponIcon kind={kind} />
        <Label value={title.toUpperCase()} color={c.text} fontSize={14} textWrap="nowrap" textAlign="middle-center"
          uiTransform={{ ...passive, width: 128, height: 24, flexShrink: 0 }} />
      </UiEntity>
    </UiEntity>
  )
}
