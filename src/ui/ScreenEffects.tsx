/** @jsx ReactEcs.createElement */
import ReactEcs, { UiEntity } from '@dcl/sdk/react-ecs'
import { Color4 } from '@dcl/sdk/math'
import { healFeedbackDuration, type HealFeedbackStatus } from '../healFeedback'
import { hudColors as c, passive, smoothProgress, clamp01 } from './theme'

export const damageFlashDuration = .35
const bands = [1, .62, .34, .14]
const bandWidth = 4

export function ScreenEffects({ feedback, damageLeft, critical, clock }: {
  feedback: HealFeedbackStatus; damageLeft: number; critical: boolean; clock: number
}) {
  const elapsed = healFeedbackDuration - feedback.healFeedbackTimer
  const heal = .24 * (elapsed < .1 ? elapsed / .1 : 1 - smoothProgress((elapsed - .1) / .6))
  const pulse = critical ? .12 + .04 * Math.sin(2 * Math.PI * clock / 1.45) : 0
  const damage = .26 * clamp01(damageLeft / damageFlashDuration)
  const opacity = damage > 0 ? Math.max(damage, pulse) : heal > 0 ? heal : pulse
  const tint = damage > 0 || heal <= 0 ? c.scarlet : c.emerald
  if (opacity <= 0) return null

  return (
    <UiEntity uiTransform={{ ...passive, positionType: 'absolute', position: 0 }}>
      {bands.map((shade, i) => (
        <UiEntity key={i} uiTransform={{
          ...passive, positionType: 'absolute', position: i * bandWidth, borderWidth: bandWidth,
          borderColor: Color4.create(tint.r, tint.g, tint.b, opacity * shade)
        }} />
      ))}
    </UiEntity>
  )
}
