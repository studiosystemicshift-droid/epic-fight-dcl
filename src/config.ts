import { Vector3 } from '@dcl/sdk/math'
import { ARENA_PLACEMENT } from './arenaAssets'

export const CORE_MOUNTS = [
  { id: 1, name: 'Core_1_North', position: ARENA_PLACEMENT.cores[0] },
  { id: 2, name: 'Core_2_SW', position: ARENA_PLACEMENT.cores[1] },
  { id: 3, name: 'Core_3_SE', position: ARENA_PLACEMENT.cores[2] }
] as const

export type CoreId = (typeof CORE_MOUNTS)[number]['id']

export const MAIN_CORE_IDS = [1, 2, 3] as const
export const CORE_MAX_HP: Readonly<Record<CoreId, number>> = { 1: 156, 2: 156, 3: 156 }
export const MAIN_CORE_HEAL_HP = 25

export const DRAFT_WEAPONS = {
  laser: { title: 'LASER', color: '#00E5FF', core: 3, duration: 4, cooldown: 1.5, tickInterval: 0.1, damage: 3.5 },
  mortar: { title: 'MORTAR', color: '#FF9100', core: 1, cooldown: 1, damage: 40 },
  mines: { title: 'MINE', color: '#00E676', core: 2, cooldown: 0.7, damage: 30 }
} as const

export type DraftWeapon = keyof typeof DRAFT_WEAPONS
export type PlayerWeapon = 'basic' | DraftWeapon

export const REACTOR = { maxHp: 300, turretMaxHp: 80, hitFlashDuration: 0.14 }

export const homePosition = Vector3.create(16, 18.5, 63.95)
export const bossMoveSpeed = 22
const splitX = 16
const splitZSouth = 53.3
const splitZNorth = 74.7

export const sectorAnchors = {
  SW: Vector3.create(2, homePosition.y, 44),
  SE: Vector3.create(30, homePosition.y, 44),
  MW: Vector3.create(2, homePosition.y, 64),
  ME: Vector3.create(30, homePosition.y, 64),
  NW: Vector3.create(2, homePosition.y, 84),
  NE: Vector3.create(30, homePosition.y, 84)
}

export function getArenaSector(pos: Vector3) {
  const column = pos.x < splitX ? 'W' : 'E'
  const row = pos.z < splitZSouth ? 'S' : pos.z < splitZNorth ? 'M' : 'N'
  const id = `${row}${column}` as const
  return { id, anchor: sectorAnchors[id] }
}

export const PLAYER_MOVEMENT = { jogSpeed: 5.8, runSpeed: 11.0 }

const jogReactionTime = 0.25
const sprintReactionTime = 0.22
const sprintSafetyMargin = 0.08

const mortar = {
  blastRadius: 7.5,
  avatarRadius: 0.4,
  volleySize: 3,
  minSeparation: 2.5,
  leadTime: jogReactionTime / 2,
  apexHeight: 7.5,
  damage: 16,
  flashTime: 0.25
}

const clearance = mortar.blastRadius + mortar.avatarRadius
const shotInterval = sprintReactionTime + clearance / PLAYER_MOVEMENT.runSpeed
const minFlight = shotInterval + sprintSafetyMargin
export const maxFlight = clearance / PLAYER_MOVEMENT.jogSpeed + jogReactionTime / 2
export const mortarFlightTime = minFlight

const laserFireDuration = 1.4
const shieldDuration = laserFireDuration + 0.45

export const BOSS_ATTACKS = {
  entryZ: 33,
  pauseByDestroyedCores: [3.8, 2.4, 1.7] as const,
  mineClearPause: 1.5,
  laser: {
    telegraph: 1, duration: laserFireDuration, damage: 8, tick: 0.35, radius: 0.62,
    warningWidth: 0.35, fireWidth: 1.1, queryInterval: 0.05, queryTimeout: 0.25
  },
  mortar: { ...mortar, shotInterval },
  mines: {
    limit: 4, damage: 14, deployWindow: 0.55, dropSpeed: 24, meshRadius: 0.340485,
    lockTime: 0.45, lockTurnRate: 14, chargeTime: 1.5, turnRate: 6, speed: 42,
    contactRadius: 1.6, jumpRadius: 2.8, overshotTime: 0.45, flashTime: 0.2
  }
}

export const PLAYER = {
  maxHp: 100,
  shoot: { cooldown: 0.45, damage: 20, range: 45, hitscanRange: 90, tracerDuration: 0.1, raycastTimeout: 1, eyeHeight: 1.65 },
  shield: { cooldown: 5.5, duration: shieldDuration }
}
