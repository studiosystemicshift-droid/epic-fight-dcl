/** @jsx ReactEcs.createElement */
import ReactEcs, { Label, UiEntity } from '@dcl/sdk/react-ecs'
import { clamp01, hudColors as c, hudSpace, passive } from './theme'

interface Cooldown {
  cooldown: number
  cooldownMax: number
}

function AbilityCard({ keycap, name, state, width, height }: {
  keycap: string; name: string; state: Cooldown; width: number; height: number
}) {
  const cooling = state.cooldown > 1e-8
  const timer = cooling ? `${(Math.ceil(state.cooldown * 10 - 1e-8) / 10).toFixed(1)}s` : undefined
  return (
    <UiEntity uiBackground={{ color: cooling ? c.cooldownBack : c.abilityBack }} uiTransform={{
      ...passive, width, height, flexShrink: 0, flexDirection: 'column', alignItems: 'center',
      justifyContent: 'center', borderColor: cooling ? c.cooldownBorder : c.emerald, borderWidth: cooling ? 2 : 3
    }}>
      {cooling && <UiEntity uiBackground={{ color: c.cooldownShade }} uiTransform={{
        ...passive, positionType: 'absolute', position: { top: 0, left: 0, right: 0 },
        height: `${100 * clamp01(state.cooldown / state.cooldownMax)}%`
      }} />}
      <Label value={keycap} color={cooling ? c.cooldownText : c.text} fontSize={17} textWrap="nowrap"
        textAlign="middle-center" uiTransform={{ ...passive, width: 96, height: 21, flexShrink: 0 }} />
      {timer && <Label value={timer} color={c.cooldownTimer} fontSize={20} textWrap="nowrap"
        textAlign="middle-center" uiTransform={{ ...passive, width: 96, height: 28, flexShrink: 0 }} />}
      <Label value={name} color={cooling ? c.cooldownText : c.abilityText} fontSize={14} textWrap="nowrap"
        textAlign="middle-center" uiTransform={{ ...passive, width: 96, height: 21, flexShrink: 0 }} />
    </UiEntity>
  )
}

export function AbilityCluster({ fire, sprint, shield }: { fire: Cooldown; sprint: Cooldown; shield: Cooldown }) {
  return (
    <UiEntity uiTransform={{ ...passive, positionType: 'absolute', position: { top: hudSpace.sideTop, right: 24 },
      width: 238, height: 188, flexShrink: 0, flexDirection: 'column', alignItems: 'center' }}>
      <UiEntity uiTransform={{ ...passive, width: 238, height: 82, flexShrink: 0,
        flexDirection: 'row', justifyContent: 'space-between' }}>
        <AbilityCard keycap="[LMB]" name="FIRE" state={fire} width={112} height={82} />
        <AbilityCard keycap="[SHIFT]" name="SPRINT" state={sprint} width={112} height={82} />
      </UiEntity>
      <UiEntity uiTransform={{ ...passive, width: 126, height: 92, margin: { top: 14 } }}>
        <AbilityCard keycap="[F]" name="SHIELD" state={shield} width={126} height={92} />
      </UiEntity>
    </UiEntity>
  )
}
