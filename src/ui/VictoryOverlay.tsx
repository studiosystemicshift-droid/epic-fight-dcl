/** @jsx ReactEcs.createElement */
import ReactEcs, { Label, UiEntity } from '@dcl/sdk/react-ecs'
import { Color4 } from '@dcl/sdk/math'
import type { VictoryResult } from '../combatStats'
import { hudColors as c, passive } from './theme'

const ranking = { S: Color4.fromHexString('#FFD700'), A: c.cyan, B: c.emerald, C: c.muted }

function formatTime(seconds: number): string {
  const whole = Math.floor(seconds)
  const minutes = String(Math.floor(whole / 60)).padStart(2, '0')
  return `${minutes}:${String(whole % 60).padStart(2, '0')}`
}

export function VictoryOverlay({ result, returning, rematch }: {
  result: VictoryResult; returning: boolean; rematch(): void
}) {
  const tint = ranking[result.rank]
  const rows = [
    ['CLEAR TIME', formatTime(result.fightDurationSec)],
    ['DAMAGE TAKEN', `${Math.round(result.damageTaken)} HP`],
    ['ACCURACY', `${result.accuracyPercent}%`],
    ['DEATHS / HP LEFT', `${result.deaths} / ${Math.ceil(result.playerHp)} HP`]
  ]

  return (
    <UiEntity uiBackground={{ color: c.victoryBackdrop }} uiTransform={{
      ...passive, positionType: 'absolute', position: 0, alignItems: 'center', justifyContent: 'center'
    }}>
      <UiEntity uiBackground={{ color: c.victoryPanel }} uiTransform={{
        ...passive, width: 540, height: 440, padding: { top: 20, bottom: 20 }, borderWidth: 2,
        borderColor: tint, flexDirection: 'column', justifyContent: 'space-between', alignItems: 'center'
      }}>
        <UiEntity uiTransform={{ ...passive, width: 480, height: 46, justifyContent: 'center' }}>
          <Label value="VICTORY" color={c.text} fontSize={28} textAlign="middle-center" textWrap="nowrap"
            uiTransform={{ ...passive, width: 480, height: 36, flexShrink: 0 }} />
        </UiEntity>
        <UiEntity uiTransform={{
          ...passive, width: 460, height: 108, flexDirection: 'row', alignItems: 'center', justifyContent: 'center'
        }}>
          <UiEntity uiBackground={{ color: c.slot }} uiTransform={{
            ...passive, width: 96, height: 96, alignItems: 'center', justifyContent: 'center',
            borderWidth: 2, borderColor: tint, flexShrink: 0
          }}>
            <Label value={result.rank} color={tint} fontSize={54} textAlign="middle-center" textWrap="nowrap"
              uiTransform={{ ...passive, width: 92, height: 76, flexShrink: 0 }} />
          </UiEntity>
          <UiEntity uiTransform={{
            ...passive, width: 240, height: 84, margin: { left: 24 }, flexDirection: 'column',
            justifyContent: 'center', flexShrink: 0
          }}>
            <Label value="FINAL RANK" color={c.muted} fontSize={16} textAlign="middle-left" textWrap="nowrap"
              uiTransform={{ ...passive, width: 240, height: 26, flexShrink: 0 }} />
            <Label value={`${result.score} / 100`} color={tint} fontSize={32} textAlign="middle-left" textWrap="nowrap"
              uiTransform={{ ...passive, width: 240, height: 44, flexShrink: 0 }} />
          </UiEntity>
        </UiEntity>
        <UiEntity uiTransform={{ ...passive, width: 460, height: 120, flexDirection: 'column' }}>
          {rows.map(([label, value]) => (
            <UiEntity key={label} uiTransform={{
              ...passive, width: 460, height: 30, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'
            }}>
              <Label value={label} color={c.muted} fontSize={16} textAlign="middle-left" textWrap="nowrap"
                uiTransform={{ ...passive, width: 240, height: 26, flexShrink: 0 }} />
              <Label value={value} color={c.text} fontSize={16} textAlign="middle-right" textWrap="nowrap"
                uiTransform={{ ...passive, width: 180, height: 26, flexShrink: 0 }} />
            </UiEntity>
          ))}
        </UiEntity>
        <UiEntity uiTransform={{ ...passive, width: 460, height: 54, alignItems: 'center', justifyContent: 'center' }}>
          <UiEntity onMouseDown={returning ? undefined : rematch} uiBackground={{ color: c.abilityBack }} uiTransform={{
            width: 260, height: 46, alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            borderWidth: 2, borderColor: returning ? c.line : c.emerald, pointerFilter: 'block'
          }}>
            <Label value={returning ? 'RETURNING…' : 'RETRY [E]'} color={c.abilityText} fontSize={20}
              textAlign="middle-center" textWrap="nowrap" uiTransform={{ ...passive, width: 240, height: 30, flexShrink: 0 }} />
          </UiEntity>
        </UiEntity>
      </UiEntity>
    </UiEntity>
  )
}
