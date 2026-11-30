/** @jsx ReactEcs.createElement */
import { engine, Transform } from '@dcl/sdk/ecs'
import { Quaternion, Vector3 } from '@dcl/sdk/math'
import ReactEcs, { Label, UiEntity } from '@dcl/sdk/react-ecs'
import type { Phase2TurretStatus } from './phase2Turrets'
import { examWeapons } from './phase2Boss'
import { hudColors, passive } from './ui/theme'

type WarningSide = 'left' | 'right' | 'back' | 'front'
const dark = hudColors.panel
const yellow = hudColors.amber

export function laserWarningDirection(
  rotation: Quaternion, playerPosition: Vector3, turretPosition: Vector3
): WarningSide {
  const x = turretPosition.x - playerPosition.x
  const z = turretPosition.z - playerPosition.z
  const horizontalDistance = Math.hypot(x, z)
  if (horizontalDistance < 1e-6) return 'front'

  const forward = Vector3.rotate(Vector3.Forward(), rotation)
  const right = Vector3.rotate(Vector3.Right(), rotation)
  const forwardLength = Math.hypot(forward.x, forward.z)
  const yaw = forwardLength < 1e-6 ? Math.atan2(-right.z, right.x) : Math.atan2(forward.x, forward.z)
  const fx = Math.sin(yaw), fz = Math.cos(yaw)
  const rightLength = Math.hypot(right.x, right.z)
  const dotForward = (x * fx + z * fz) / horizontalDistance
  const dotRight = rightLength < 1e-6
    ? (x * fz - z * fx) / horizontalDistance
    : (x * right.x + z * right.z) / (horizontalDistance * rightLength)
  if (dotForward < -0.35) return 'back'
  if (dotForward > 0.94) return 'front'
  if (dotRight < -0.35) return 'left'
  if (dotRight > 0.35) return 'right'
  return 'front'
}

const warningPosition = {
  left: { left: 26, top: '43%' },
  right: { right: 26, top: '43%' },
  back: { bottom: 150 },
  front: { top: 159 }
} as const

export function Phase2ThreatHud({ status }: { status: Phase2TurretStatus }) {
  const player = Transform.getOrNull(engine.PlayerEntity)
  const rotation = Transform.getOrNull(engine.CameraEntity)?.rotation ?? player?.rotation
  const side = status.source && player && rotation
    ? laserWarningDirection(rotation, player.position, status.source) : undefined
  const statusText = status.weapon && examWeapons[status.weapon].title
  const opacity = 0.87 + 0.13 * Math.cos(status.elapsed * Math.PI * 4)
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', width: '100%', height: '100%', alignItems: 'center', pointerFilter: 'none' }}>
      {statusText && (
        <Label
          value={`ATTACK: ${statusText}`}
          color={yellow}
          fontSize={18}
          textWrap="nowrap"
          uiTransform={{ ...passive, positionType: 'absolute', position: { top: 119 }, width: 400, height: 32, flexShrink: 0 }}
          uiBackground={{ color: dark }}
        />
      )}
      {side && (
        <UiEntity
          uiTransform={{
            ...passive, positionType: 'absolute', position: warningPosition[side], width: side === 'back' ? 250 : 84,
            height: side === 'front' ? 55 : 76, alignItems: 'center', justifyContent: 'center', opacity
          }}
          uiBackground={{ color: dark }}
        >
          <Label
            value={side === 'back' ? '! BEHIND !' : '!'}
            color={yellow}
            fontSize={side === 'front' || side === 'back' ? 36 : 54}
            textWrap="nowrap"
            uiTransform={{ ...passive, width: '100%', height: '100%', flexShrink: 0 }}
          />
        </UiEntity>
      )}
    </UiEntity>
  )
}
