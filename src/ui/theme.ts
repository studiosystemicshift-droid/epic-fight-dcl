import ReactEcs, { Label, UiEntity } from '@dcl/sdk/react-ecs'
import { Color4 } from '@dcl/sdk/math'

export const hudColors = {
  panel: Color4.create(.043, .063, .094, .82),
  victoryPanel: Color4.create(.043, .063, .094, .94),
  victoryBackdrop: Color4.create(5 / 255, 8 / 255, 15 / 255, .72),
  slot: Color4.fromHexString('#121A26E6'),
  line: Color4.fromHexString('#253447'),
  cyan: Color4.fromHexString('#00E5FF'),
  scarlet: Color4.fromHexString('#FF3B5C'),
  emerald: Color4.fromHexString('#00E676'),
  amber: Color4.fromHexString('#FFB300'),
  phase: Color4.fromHexString('#FFC107'),
  healthBack: Color4.fromHexString('#140B10D9'),
  healthBorder: Color4.fromHexString('#4A1A24'),
  weaponBack: Color4.fromHexString('#180E24DB'),
  weapon: Color4.fromHexString('#B347FF'),
  weaponFlash: Color4.fromHexString('#D8B4FE'),
  weaponMetal: Color4.fromHexString('#9174B1'),
  abilityBack: Color4.fromHexString('#0D2E1DE0'),
  abilityText: Color4.fromHexString('#B8FFD9'),
  cooldownBack: Color4.fromHexString('#242930D9'),
  cooldownBorder: Color4.fromHexString('#5A6470'),
  cooldownShade: Color4.fromHexString('#53606AA1'),
  cooldownText: Color4.fromHexString('#9AA3AE'),
  cooldownTimer: Color4.fromHexString('#E2E8F0'),
  shieldCooling: Color4.fromHexString('#7A8694'),
  text: Color4.fromHexString('#F1F5F9'),
  muted: Color4.fromHexString('#94A3B8')
}

export const hudSpace = { sideTop: 195 }
export const passive = { pointerFilter: 'none' } as const
export const clamp01 = (value: number) => Math.max(0, Math.min(1, value))

export function smoothProgress(value: number): number {
  const t = clamp01(value)
  return t * t * (3 - 2 * t)
}

export function KeycapBadge({ label, tint = hudColors.muted, width = 32, height = 20, fontSize = 12 }:
  { label: string; tint?: Color4; width?: number; height?: number; fontSize?: number }) {
  return ReactEcs.createElement(UiEntity, {
    uiBackground: { color: hudColors.slot },
    uiTransform: {
      ...passive, width, height, flexShrink: 0, borderColor: tint,
      borderWidth: { top: 1, right: 1, bottom: 3, left: 1 }, borderRadius: 3,
      alignItems: 'center', justifyContent: 'center'
    }
  }, ReactEcs.createElement(Label, {
    value: label, color: hudColors.text, fontSize, textWrap: 'nowrap', textAlign: 'middle-center',
    uiTransform: { ...passive, width: '100%', height: height - 4, flexShrink: 0 }
  }))
}
