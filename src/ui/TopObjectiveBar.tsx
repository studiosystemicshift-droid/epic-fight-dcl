/** @jsx ReactEcs.createElement */
import ReactEcs, { Label, UiEntity } from '@dcl/sdk/react-ecs'
import { MAIN_CORE_IDS, REACTOR } from '../config'
import { roundCount, segmentHp, type Phase2BossStatus } from '../phase2Boss'
import { mainCoresRemaining, type FightState } from '../state'
import type { MovementTutorialStatus } from '../tutorial'
import type { ShieldTutorialStatus } from '../tutorialShield'
import { clamp01, hudColors as c, passive } from './theme'

const panelWidth = 460
const trackWidth = 420
const trackHeight = 14
const gap = 4

export function TopObjectiveBar({ state, eye, movement, lesson, hint }: {
  state: FightState; eye?: Phase2BossStatus; movement: MovementTutorialStatus;
  lesson: ShieldTutorialStatus; hint?: string
}) {
  const remaining = mainCoresRemaining(state)
  const showLesson = lesson.visible && lesson.phase !== 'shield_idle' && lesson.phase !== 'shield_complete'
  const ordnance = lesson.phase === 'mortar_practice' || lesson.phase === 'mine_practice'
  const departing = lesson.phase === 'shield_overload' || lesson.phase === 'shield_departure'
  const exam = lesson.exam
  const destroyed = MAIN_CORE_IDS.length - remaining
  const showShieldProgress = !eye && !showLesson && remaining > 0 &&
    (movement.phase === 'aim_complete' || !movement.visible)

  let title = remaining > 0
    ? `BOSS SHIELD: DESTROY CORES (${lesson.phase === 'shield_complete' ? destroyed : remaining}/3)`
    : `BOSS ${state.bossHp} / ${REACTOR.maxHp} HP`
  let detail = hint
  let fills = remaining > 0 ? MAIN_CORE_IDS.map(id => Number(state.coreHp[id] > 0))
    : [state.bossHp / REACTOR.maxHp]

  if (eye) {
    const maxHp = roundCount * segmentHp
    title = eye.outcome === 'victory' ? 'COLISEUM VICTORY' : eye.outcome === 'defeat' ? 'COLISEUM DEFEAT'
      : `ROUND ${eye.round}/${roundCount} • COLISEUM BOSS ${Math.ceil(eye.bossHp - 1e-8)} / ${maxHp} HP`
    detail = eye.hint
    fills = [eye.bossHp / maxHp]
  } else if (showLesson) {
    title = exam ? 'EXAM — DESTROY THE CORE' : departing ? 'EXAM PASSED'
      : !ordnance ? 'TUTORIAL — BLOCK LASER [F]'
      : lesson.ordnance.kind === 'mortar' ? 'TUTORIAL — DODGE MORTAR' : 'TUTORIAL — JUMP MINES [SPACE]'
    const count = ordnance ? lesson.ordnance.successes : lesson.blocks
    const countMax = ordnance ? lesson.ordnance.required : lesson.targetBlocks
    const countLabel = !ordnance ? 'BLOCKS' : lesson.ordnance.kind === 'mortar' ? 'DODGES' : 'JUMPS'
    detail = exam
      ? `Core ${exam.hp} / ${exam.maxHp} HP${exam.attack ? `  •  ${exam.charging ? 'Charging: ' : ''}${exam.attack}` : ''}`
      : departing ? undefined : `${countLabel}: ${count}/${countMax}`
    fills = exam ? [1 - exam.hp / exam.maxHp] : departing ? [1]
      : Array.from({ length: countMax }, (_, i) => Number(i < count))
  } else if (lesson.phase === 'shield_idle' && movement.phase !== 'aim_complete' && movement.visible) {
    if (movement.phase === 'movement') {
      title = 'TUTORIAL — MOVE [WASD]'
      fills = [...'WASD'].map((_, i) => clamp01('WASD'.indexOf(movement.key) + movement.progress - i))
    } else {
      title = 'TUTORIAL — TRACK THE EYE'
      fills = [movement.aimProgress]
    }
  }

  const segmentWidth = (trackWidth - gap * (fills.length - 1)) / fills.length
  const detailWidth = detail ? Math.min(380, Math.max(108, detail.length * 7.4 + 14)) : 0
  return (
    <UiEntity uiBackground={{ color: c.panel }} uiTransform={{
      ...passive, width: panelWidth, height: 62, flexShrink: 0,
      padding: { top: 6 }, flexDirection: 'column', alignItems: 'center', borderWidth: 1, borderColor: c.line
    }}>
      <Label value={title} color={c.text} fontSize={16} textWrap="nowrap" textAlign="middle-center"
        uiTransform={{ ...passive, width: '100%', height: 24, flexShrink: 0 }} />
      <UiEntity uiTransform={{ ...passive, width: trackWidth, height: trackHeight, margin: { top: 6 },
        flexDirection: 'row', justifyContent: 'space-between' }}>
        {fills.map((fill, index) => (
          <UiEntity key={index} uiBackground={{ color: c.slot }} uiTransform={{
            ...passive, width: segmentWidth, height: trackHeight, flexShrink: 0,
            borderWidth: 1, borderColor: fill > 0 ? c.phase : c.line
          }}>
            <UiEntity uiBackground={{ color: c.phase }} uiTransform={{
              ...passive, width: `${100 * clamp01(fill)}%`, height: '100%'
            }} />
          </UiEntity>
        ))}
        {detail && <Label value={detail} color={c.text} fontSize={12} textWrap="nowrap" textAlign="middle-center"
          uiBackground={{ color: c.panel }}
          uiTransform={{ ...passive, positionType: 'absolute', position: { left: (trackWidth - detailWidth) / 2, top: 0 },
            width: detailWidth, height: trackHeight, flexShrink: 0 }} />}
      </UiEntity>
      {showShieldProgress && <UiEntity uiBackground={{ color: c.slot }} uiTransform={{
        ...passive, width: trackWidth, height: 2, margin: { top: 3 }
      }}>
        <UiEntity uiBackground={{ color: c.phase }} uiTransform={{
          ...passive, width: `${100 * destroyed / MAIN_CORE_IDS.length}%`, height: 2
        }} />
      </UiEntity>}
    </UiEntity>
  )
}
