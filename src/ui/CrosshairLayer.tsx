/** @jsx ReactEcs.createElement */
import ReactEcs, { Label, UiEntity } from '@dcl/sdk/react-ecs'
import { Color4 } from '@dcl/sdk/math'
import { PLAYER } from '../config'
import type { MovementTutorialStatus } from '../tutorial'
import { clamp01, hudColors as c, passive } from './theme'

export const hitMarkerDuration = .12
const keyActive = c.cyan
const keyComplete = c.emerald

const bracketScale = 1.6
const bracketSegments = 8
const bracketHeight = 48 * bracketScale
const bracketHalfWidth = 30 * bracketScale
const segmentStep = bracketHeight / bracketSegments
const segmentWidth = 5 * bracketScale
const segmentHeight = 5 * bracketScale
const bracketOff = Color4.fromHexString('#4B525EB0')
const bracketPaused = Color4.fromHexString('#138995')
const bracketPositions = [-1, 1].flatMap(side => Array.from({ length: bracketSegments }, (_, index) => {
  const y = bracketHeight / 2 - segmentStep * (index + .5)
  const x = bracketScale * (15 + 9 * Math.sqrt(1 - (2 * y / bracketHeight) ** 2))
  return { left: bracketHalfWidth + side * x - segmentWidth / 2,
    top: bracketHeight / 2 + y - segmentHeight / 2, index }
}))

function AimTrackingBrackets({ status }: { status: MovementTutorialStatus }) {
  if (status.phase !== 'aim_tracking' || !status.visible) return null
  const active = status.tracking ? keyActive : bracketPaused
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { left: '50%', top: '50%' },
      margin: { left: -bracketHalfWidth, top: -bracketHeight / 2 },
      width: bracketHalfWidth * 2, height: bracketHeight, opacity: status.opacity, pointerFilter: 'none' }}>
      {bracketPositions.map(({ left, top, index }, i) => {
        const fill = Math.max(0, Math.min(1, status.aimProgress * bracketSegments - index))
        const color = status.flashing ? keyComplete : fill >= 1 - 1e-9 ? active : bracketOff
        return (
          <UiEntity key={i} uiBackground={{ color }}
            uiTransform={{ positionType: 'absolute', position: { left, top }, width: segmentWidth,
              height: segmentHeight, borderRadius: 2 * bracketScale, overflow: 'hidden', pointerFilter: 'none' }}>
            {!status.flashing && fill > 1e-9 && fill < 1 - 1e-9 &&
              <UiEntity uiBackground={{ color: active }} uiTransform={{ positionType: 'absolute',
                position: { bottom: 0 }, width: '100%', height: segmentHeight * fill, pointerFilter: 'none' }} />}
          </UiEntity>
        )
      })}
    </UiEntity>
  )
}


const hitCorners = [
  { left: 0, top: 0, x: 1, y: 1 },
  { left: 22, top: 0, x: -1, y: 1 },
  { left: 0, top: 22, x: 1, y: -1 },
  { left: 22, top: 22, x: -1, y: -1 }
]

function HitMarker({ left }: { left: number }) {
  if (left <= 0) return null
  return (
    <UiEntity uiTransform={{
      ...passive, positionType: 'absolute', position: { left: '50%', top: '50%' },
      margin: { left: -12, top: -12 }, width: 24, height: 24, opacity: left / hitMarkerDuration
    }}>
      {hitCorners.map((corner, index) => (
        <UiEntity key={index} uiTransform={{
          ...passive, positionType: 'absolute', position: { left: corner.left, top: corner.top }, width: 2, height: 2
        }}>
          {[0, 1, 2].map(step => (
            <UiEntity key={step} uiBackground={{ color: c.text }} uiTransform={{
              ...passive, positionType: 'absolute', position: { left: corner.x * step * 2, top: corner.y * step * 2 },
              width: 2, height: 2
            }} />
          ))}
        </UiEntity>
      ))}
    </UiEntity>
  )
}

export function CrosshairLayer({ movement, shield, hitLeft }: {
  movement?: MovementTutorialStatus; shield: { cooldown: number; active: boolean }; hitLeft: number
}) {
  const fill = 1 - clamp01(shield.cooldown / PLAYER.shield.cooldown)
  const tint = shield.cooldown <= 1e-8 ? c.emerald : c.shieldCooling
  // The Explorer supplies the center dot. Draw only the indicators around it.
  return (
    <UiEntity uiTransform={{ ...passive, positionType: 'absolute', position: 0 }}>
      {movement && <AimTrackingBrackets status={movement} />}
      <HitMarker left={hitLeft} />
      <UiEntity uiBackground={{ color: c.line }} uiTransform={{
        ...passive, positionType: 'absolute', position: { left: '50%', top: '50%' },
        margin: { left: -38, top: 49 }, width: 76, height: 8
      }}>
        <UiEntity uiBackground={{ color: tint }} uiTransform={{ ...passive, width: 76 * fill, height: 8 }} />
      </UiEntity>
      <Label value="F" color={tint} fontSize={13} textWrap="nowrap" textAlign="middle-center" uiTransform={{
        ...passive, positionType: 'absolute', position: { left: '50%', top: '50%' },
        margin: { left: 42, top: 44 }, width: 20, height: 18, flexShrink: 0
      }} />
    </UiEntity>
  )
}
