import { Quaternion, Vector3 } from '@dcl/sdk/math'
import {
  weapon_laserHull, weapon_laserMuzzle, weapon_mine_launcherHull, weapon_mine_launcherMuzzle,
  weapon_mortarHull, weapon_mortarMuzzle
} from './authoredWeaponSurface'

export const authoredWeapons = {
  laser: { asset: 'heldLaser', hull: weapon_laserHull, muzzle: weapon_laserMuzzle },
  mine: { asset: 'heldMine', hull: weapon_mine_launcherHull, muzzle: weapon_mine_launcherMuzzle },
  mortar: { asset: 'heldMortar', hull: weapon_mortarHull, muzzle: weapon_mortarMuzzle }
} as const

export type AuthoredWeapon = keyof typeof authoredWeapons

export function aimForward(direction: Vector3): Quaternion {
  const { x, y, z } = direction
  const horizontal = Math.hypot(x, z)
  const degrees = 180 / Math.PI
  return Quaternion.fromEulerDegrees(-Math.atan2(y, horizontal) * degrees, Math.atan2(x, z) * degrees, 0)
}

export function muzzlePosition(kind: AuthoredWeapon, size: number, pivot: Vector3, direction: Vector3): Vector3 {
  return Vector3.add(pivot, Vector3.scale(direction, authoredWeapons[kind].muzzle * size))
}
