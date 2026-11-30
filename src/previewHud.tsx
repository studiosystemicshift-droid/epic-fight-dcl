/** @jsx ReactEcs.createElement */
import ReactEcs, { Button, Label, ReactEcsRenderer, UiEntity } from '@dcl/sdk/react-ecs'
import { engine, Transform } from '@dcl/sdk/ecs'
import { ARENA_PLACEMENT } from './arenaAssets'
import type { VictoryResult } from './combatStats'
import { DRAFT_WEAPONS, MAIN_CORE_IDS, PLAYER } from './config'
import type { HealFeedbackStatus } from './healFeedback'
import { examWeapons, type Phase2BossStatus } from './phase2Boss'
import type { Phase2ArsenalStatus } from './phase2Arsenal'
import type { Phase2TurretStatus } from './phase2Turrets'
import type { PreviewPlayer } from './player'
import { draftOpen, FightPhase, type FightState } from './state'
import { Phase2ThreatHud } from './ui'
import { AbilityCluster } from './ui/AbilityCluster'
import { PlayerHealthBar } from './ui/PlayerHealthBar'
import { Phase2WeaponBar } from './ui/Phase2WeaponBar'
import { WeaponSlotBox, weaponSwitchFlash } from './ui/WeaponSlotBox'
import { CrosshairLayer, hitMarkerDuration } from './ui/CrosshairLayer'
import { damageFlashDuration, ScreenEffects } from './ui/ScreenEffects'
import { hudColors as c, passive } from './ui/theme'
import { TopObjectiveBar } from './ui/TopObjectiveBar'
import { VictoryOverlay } from './ui/VictoryOverlay'
import { lessonFeedback, lessonSuccessDuration, TutorialOverlay } from './ui/TutorialOverlay'
import type { MovementTutorialStatus } from './tutorial'
import type { ShieldTutorialStatus } from './tutorialShield'

type ColiseumHud = { eye: Phase2BossStatus; arsenal: Phase2ArsenalStatus; turrets: Phase2TurretStatus }

export function setupPreviewHud(
  player: PreviewPlayer, state: FightState, attackStatus: () => string | undefined, restart: () => void,
  coliseumStatus: () => ColiseumHud | undefined, restartColiseum: () => void,
  movementStatus: () => MovementTutorialStatus, shieldLessonStatus: () => ShieldTutorialStatus,
  healFeedback: () => HealFeedbackStatus,
  finalVictory?: () => { result: VictoryResult; remaining: number; returning: boolean } | undefined,
  rematch: () => void = restart
): void {
  let previous: { upper: boolean; hp: number; bossHp: number; cores: number[]; weapon: string; examHp?: number } | undefined
  let clock = 0
  let damageLeft = 0
  let hitLeft = 0
  let successLeft = 0
  let switchLeft = 0
  let success: string | undefined
  let previousCue: string | undefined

  // Sample after gameplay and before React ECS renders. Feedback never writes combat state.
  engine.addSystem(dt => {
    const upper = coliseumStatus()
    const lesson = shieldLessonStatus()
    const snapshot = {
      upper: upper !== undefined, hp: upper?.eye.hp ?? state.playerHp,
      bossHp: upper?.eye.bossHp ?? state.bossHp, cores: MAIN_CORE_IDS.map(id => state.coreHp[id]),
      examHp: lesson.exam?.hp, weapon: upper?.arsenal.weapon ?? state.weapon
    }
    clock += dt
    damageLeft = Math.max(0, damageLeft - dt)
    hitLeft = Math.max(0, hitLeft - dt)
    successLeft = Math.max(0, successLeft - dt)
    switchLeft = Math.max(0, switchLeft - dt)
    if (previous && snapshot.weapon !== previous.weapon) switchLeft = weaponSwitchFlash
    const prior = previous
    if (prior && snapshot.upper === prior.upper) {
      if (prior.hp === 0 && snapshot.hp > 0) damageLeft = hitLeft = 0
      if (snapshot.hp < prior.hp - 1e-6) damageLeft = damageFlashDuration
      const examHit = !snapshot.upper && prior.examHp !== undefined &&
        (snapshot.examHp ?? (lesson.phase === 'shield_overload' ? 0 : prior.examHp)) < prior.examHp
      const coreHit = !snapshot.upper && snapshot.cores.some((hp, i) => hp < prior.cores[i])
      if (examHit || coreHit || snapshot.bossHp < prior.bossHp) hitLeft = hitMarkerDuration
    } else {
      damageLeft = hitLeft = 0
    }
    previous = snapshot

    const cue = lessonFeedback(lesson)
    if (upper || cue.frozen || cue.failed || !lesson.visible) {
      success = undefined
      successLeft = 0
    } else if (cue.success && cue.success !== previousCue) {
      success = cue.success
      successLeft = lessonSuccessDuration
    }
    if (successLeft === 0) success = undefined
    previousCue = cue.success
  }, 50, 'hud-feedback')

  ReactEcsRenderer.setUiRenderer(() => {
    const ending = finalVictory?.()
    if (ending && ending.remaining <= 1e-9) {
      return <VictoryOverlay result={ending.result} returning={ending.returning} rematch={rematch} />
    }
    const upper = coliseumStatus()
    const lesson = shieldLessonStatus()
    const movement = movementStatus()
    const healing = healFeedback()
    const { sprint, shield, weapon: lowerWeapon } = player.status()
    const draftWeapon = state.weapon === 'basic' ? undefined : DRAFT_WEAPONS[state.weapon]
    const equipped = upper ? examWeapons[upper.arsenal.weapon] : draftWeapon
    const weapon = equipped?.title ?? 'BASIC'
    const weaponKind = upper?.arsenal.weapon ?? (state.weapon === 'mines' ? 'mine' : state.weapon)
    const weaponCooldown = upper?.arsenal.cooldown ?? lowerWeapon.cooldown
    const hp = upper?.eye.hp ?? state.playerHp
    const position = Transform.getOrNull(engine.PlayerEntity)?.position
    const attack = state.phase === FightPhase.ACTIVE ? attackStatus() : undefined
    const hint = lesson.phase === 'shield_complete' && position && position.z > ARENA_PLACEMENT.gate.z && draftOpen(state)
      ? 'Draft: Shoot a marked turret' : attack ? `Attack: ${attack}` : undefined
    const critical = hp > 0 && hp <= 30 && (upper ? upper.eye.phase !== 'inactive'
      : state.phase === FightPhase.ACTIVE && (lesson.phase === 'shield_complete' || !!lesson.exam ||
        (lesson.visible && !lessonFeedback(lesson).frozen && lesson.phase !== 'shield_idle' &&
          lesson.phase !== 'shield_overload' && lesson.phase !== 'shield_departure')))

    return (
      <UiEntity uiTransform={{ ...passive, positionType: 'absolute', position: { top: 0, left: 0 },
        width: '100%', height: '100%', flexShrink: 0, overflow: 'hidden' }}>
        <ScreenEffects feedback={healing} damageLeft={damageLeft} critical={critical} clock={clock} />
        <UiEntity uiTransform={{ ...passive, positionType: 'absolute', position: { top: 12, left: 0 },
          width: '100%', flexDirection: 'column', alignItems: 'center' }}>
          <TopObjectiveBar state={state} eye={upper?.eye} movement={movement} lesson={lesson} hint={hint} />
          <PlayerHealthBar hp={hp} healing={healing} />
        </UiEntity>
        {!ending && <CrosshairLayer movement={!upper && lesson.phase === 'shield_idle' ? movement : undefined}
          shield={shield} hitLeft={hitLeft} />}
        <WeaponSlotBox kind={weaponKind} title={weapon} switching={switchLeft > 0} />
        {!ending && upper?.eye.phase === 'combat' && <Phase2WeaponBar arsenal={upper.arsenal} />}
        <AbilityCluster sprint={sprint}
          shield={{ cooldown: shield.cooldown, cooldownMax: PLAYER.shield.cooldown }}
          fire={{ cooldown: weaponCooldown, cooldownMax: equipped?.cooldown ?? PLAYER.shoot.cooldown }} />
        {!ending && !upper && <TutorialOverlay movement={movement} lesson={lesson} success={success} successLeft={successLeft} />}
        {upper && (upper.eye.phase === 'warmup' || upper.eye.phase === 'combat') && <Phase2ThreatHud status={upper.turrets} />}
        {upper && !ending && <Button value="RESTART COLISEUM" variant="primary" onMouseDown={restartColiseum} fontSize={18}
          uiTransform={{ positionType: 'absolute', position: { right: 24, top: 397 }, width: 238, height: 38, flexShrink: 0 }} />}
        {!upper && state.phase !== FightPhase.ACTIVE && (
          <UiEntity uiBackground={{ color: c.panel }} uiTransform={{
            ...passive, positionType: 'absolute', position: { left: '50%', top: '50%' }, margin: { left: -190, top: -70 },
            width: 380, height: 140, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: c.line
          }}>
            <Label value={state.phase === FightPhase.VICTORY ? 'VICTORY' : 'DEFEAT'}
              color={state.phase === FightPhase.VICTORY ? c.emerald : c.scarlet} fontSize={36}
              textWrap="nowrap" uiTransform={{ ...passive, width: '100%', height: 60, flexShrink: 0 }} />
            {state.phase === FightPhase.DEFEAT
              ? <Button value="RESTART FIGHT" variant="primary" onMouseDown={restart} fontSize={20}
                textWrap="nowrap" uiTransform={{ width: 280, height: 45, flexShrink: 0 }} />
              : <Label value="ENTERING THE COLISEUM" color={c.muted} fontSize={18} textWrap="nowrap"
                uiTransform={{ ...passive, width: 360, height: 36, flexShrink: 0 }} />}
          </UiEntity>
        )}
      </UiEntity>
    )
  }, { virtualWidth: 1920, virtualHeight: 1080, screenInset: 'none' })
}
