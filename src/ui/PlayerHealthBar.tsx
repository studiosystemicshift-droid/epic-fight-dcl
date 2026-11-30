/** @jsx ReactEcs.createElement */
import ReactEcs, { Label, UiEntity } from '@dcl/sdk/react-ecs'
import { Color4 } from '@dcl/sdk/math'
import { PLAYER } from '../config'
import { healFeedbackDuration, type HealFeedbackStatus } from '../healFeedback'
import { clamp01, hudColors as c, passive, smoothProgress } from './theme'

const white = Color4.White()

export function PlayerHealthBar({ hp, healing }: { hp: number; healing: HealFeedbackStatus }) {
  const { healFeedbackTimer, lastHealedAmount } = healing
  const elapsed = healFeedbackDuration - healFeedbackTimer
  const progress = elapsed / healFeedbackDuration
  const accent = 1 - smoothProgress((elapsed - .6) / .2)
  const fill = Color4.create(
    c.scarlet.r + (c.emerald.r - c.scarlet.r) * accent,
    c.scarlet.g + (c.emerald.g - c.scarlet.g) * accent,
    c.scarlet.b + (c.emerald.b - c.scarlet.b) * accent, 1
  )
  return (
    <UiEntity uiBackground={{ color: c.healthBack }} uiTransform={{
      ...passive, width: 580, height: 28, margin: { top: 10 }, flexShrink: 0,
      borderColor: hp <= 30 ? c.scarlet : c.healthBorder, borderWidth: 2
    }}>
      <UiEntity uiBackground={{ color: fill }} uiTransform={{
        ...passive, positionType: 'absolute', position: { top: 0, left: 0, bottom: 0 },
        width: `${100 * clamp01(hp / PLAYER.maxHp)}%`
      }} />
      <Label value={`${Math.ceil(hp)} / ${PLAYER.maxHp} HP`} color={white} fontSize={16}
        textWrap="nowrap" textAlign="middle-center" uiTransform={{
          ...passive, positionType: 'absolute', position: { top: 0, left: 0 },
          width: '100%', height: '100%', flexShrink: 0
        }} />
      {healFeedbackTimer > 0 && lastHealedAmount > 0 &&
        <Label value={`+${lastHealedAmount} HP`} color={c.emerald} fontSize={17} textWrap="nowrap" textAlign="middle-center"
          uiTransform={{ ...passive, positionType: 'absolute', position: { top: 42 - 12 * progress, left: 0 },
            width: '100%', height: 24, flexShrink: 0, opacity: 1 - progress }} />}
    </UiEntity>
  )
}

