/** @jsx ReactEcs.createElement */
import ReactEcs, { Label, UiEntity } from '@dcl/sdk/react-ecs'
import { Color4 } from '@dcl/sdk/math'
import { phase2WeaponBindings, type Phase2ArsenalStatus } from '../phase2Arsenal'
import { examWeapons } from '../phase2Boss'
import { hudColors as c, KeycapBadge, passive } from './theme'
import { WeaponIcon } from './WeaponSlotBox'

const selectedBackground = Color4.create(11 / 255, 42 / 255, 56 / 255, .92)
const idleBackground = Color4.create(11 / 255, 16 / 255, 24 / 255, .78)
const idleBorder = Color4.fromHexString('#2B3B4E')
const selectedText = Color4.White()

export function Phase2WeaponBar({ arsenal }: { arsenal: Phase2ArsenalStatus }) {
  return (
    <UiEntity uiTransform={{
      ...passive, positionType: 'absolute', position: { bottom: 18, left: 0 }, width: '100%',
      height: 102, flexDirection: 'row', justifyContent: 'center', alignItems: 'center'
    }}>
      {phase2WeaponBindings.map(([, weapon, hotkey], index) => {
        const selected = weapon === arsenal.weapon
        const cooldown = weapon === 'laser' && arsenal.streaming ? 0 : arsenal.cooldowns[weapon]
        const cooling = cooldown > 1e-9
        const border = selected ? c.cyan : cooling ? c.cooldownBorder : idleBorder
        const foreground = cooling ? c.cooldownText : selected ? selectedText : c.muted

        return (
          <UiEntity key={weapon} uiBackground={{ color: selected ? selectedBackground : cooling ? c.cooldownBack : idleBackground }}
            uiTransform={{
              ...passive, width: 102, height: 102, flexShrink: 0, padding: 8,
              margin: { left: index === 0 ? 0 : 14 }, flexDirection: 'column',
              justifyContent: 'space-between', alignItems: 'center'
            }}>
            <UiEntity uiTransform={{ ...passive, positionType: 'absolute', position: 0,
              borderWidth: selected ? 3 : 2, borderColor: border }} />
            {selected && <UiEntity uiBackground={{ color: c.cyan }} uiTransform={{
              ...passive, positionType: 'absolute', position: { bottom: 3, left: 38 }, width: 26, height: 2
            }} />}
            <KeycapBadge label={hotkey} tint={border} width={56} height={20} />
            <UiEntity uiTransform={{ ...passive, width: 72, height: 44, flexShrink: 0 }}>
              <WeaponIcon kind={weapon} width={72} height={44}
                metal={foreground} glow={selected && !cooling ? c.cyan : foreground} />
              {cooling && <Label value={`${(Math.ceil(cooldown * 10 - 1e-8) / 10).toFixed(1)}s`}
                color={c.cooldownTimer} fontSize={12} textAlign="middle-center" textWrap="nowrap"
                uiBackground={{ color: c.cooldownBack }} uiTransform={{
                  ...passive, positionType: 'absolute', position: { left: 10, top: 14 },
                  width: 52, height: 16, flexShrink: 0
                }} />}
            </UiEntity>
            <Label value={examWeapons[weapon].title} fontSize={12} color={foreground}
              textAlign="middle-center" textWrap="nowrap" uiTransform={{ ...passive, width: 88, height: 18, flexShrink: 0 }} />
          </UiEntity>
        )
      })}
    </UiEntity>
  )
}
