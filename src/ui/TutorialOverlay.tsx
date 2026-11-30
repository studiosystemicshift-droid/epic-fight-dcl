/** @jsx ReactEcs.createElement */
import ReactEcs, { Label, UiEntity } from '@dcl/sdk/react-ecs'
import { Color4 } from '@dcl/sdk/math'
import type { MovementTutorialStatus } from '../tutorial'
import type { ShieldTutorialStatus } from '../tutorialShield'
import { hudColors as c, KeycapBadge, passive } from './theme'

export const lessonSuccessDuration = .9
const keySize = 124
const keyFill = Color4.fromHexString('#00E5FF80')
const keyFlash = Color4.fromHexString('#00E676B0')

function MovementKey({ status }: { status: MovementTutorialStatus }) {
  if (status.phase !== 'movement' || !status.visible) return null
  const frame = status.flashing ? c.emerald : status.holding ? c.cyan : c.line
  return (
    <UiEntity uiBackground={{ color: c.slot }} uiTransform={{
      ...passive, positionType: 'absolute', position: { top: 126, left: '50%' },
      margin: { left: -keySize / 2 }, width: keySize, height: keySize,
      borderWidth: { top: 2, right: 2, bottom: 4, left: 2 }, borderColor: frame, borderRadius: 6,
      alignItems: 'center', justifyContent: 'center'
    }}>
      {status.progress > 0 && <UiEntity uiBackground={{ color: status.flashing ? keyFlash : keyFill }}
        uiTransform={{ ...passive, positionType: 'absolute', position: { bottom: 0, left: 0 },
          width: '100%', height: `${status.progress * 100}%` }} />}
      <Label value={status.key} color={c.text} fontSize={64} textWrap="nowrap" textAlign="middle-center"
        uiTransform={{ ...passive, width: '100%', height: '100%', flexShrink: 0 }} />
    </UiEntity>
  )
}

export function lessonFeedback(lesson: ShieldTutorialStatus) {
  const ordnance = lesson.phase === 'mortar_practice' || lesson.phase === 'mine_practice' ? lesson.ordnance : undefined
  const frozen = lesson.visible && (ordnance ? ordnance.phase === 'freeze' : lesson.phase === 'shield_freeze')
  const result = lesson.visible && (ordnance ? ordnance.feedback : lesson.phase === 'shield_result')
  const successful = ordnance?.success ?? lesson.blocked
  const success = result && successful ? !ordnance ? 'BLOCKED!'
    : ordnance.kind === 'mortar' ? 'DODGED!' : 'MINE CLEARED!' : undefined
  const instruction = !ordnance ? 'ACTIVATE SHIELD' : ordnance.kind === 'mortar'
    ? 'LEAVE THE BLAST ZONE' : 'JUMP OVER THE MINE'
  const keycap = !ordnance ? '[F]' : ordnance.kind === 'mortar' ? 'WASD' : 'SPACE'
  return { frozen, failed: result && !successful, success, instruction, keycap }
}

export function TutorialOverlay({ movement, lesson, success, successLeft }: {
  movement: MovementTutorialStatus; lesson: ShieldTutorialStatus; success?: string; successLeft: number
}) {
  if (lesson.phase === 'shield_idle') return <MovementKey status={movement} />
  const cue = lessonFeedback(lesson)
  const message = cue.frozen ? cue.instruction : cue.failed ? 'TRY AGAIN' : success
  if (!lesson.visible || !message) return null
  const tint = cue.frozen ? c.cyan : cue.failed ? c.amber : c.emerald
  const opacity = cue.frozen || cue.failed ? 1 : Math.min(1, successLeft / .25)

  return (
    <UiEntity uiBackground={{ color: c.panel }} uiTransform={{
      ...passive, positionType: 'absolute', position: { left: '50%', top: '50%' },
      margin: { left: -200, top: 72 }, width: 400, height: cue.frozen ? 76 : 42,
      alignItems: 'center', justifyContent: 'center', opacity, borderColor: tint, borderWidth: 1
    }}>
      {cue.frozen && <KeycapBadge label={cue.keycap} tint={tint} width={104} height={37} fontSize={22} />}
      <Label value={message} color={tint} fontSize={18} textWrap="nowrap" textAlign="middle-center"
        uiTransform={{ ...passive, width: '100%', height: 31, flexShrink: 0 }} />
    </UiEntity>
  )
}
