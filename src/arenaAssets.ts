import { Quaternion, Vector3 } from '@dcl/sdk/math'

export const ARENA_ASSETS = {
  coreFrame: 'assets/models/authored/core_frame_authored.glb',
  coreLaserShield: 'assets/models/authored/core_shield_laser_authored.glb',
  coreMineShield: 'assets/models/authored/core_shield_mines_authored.glb',
  coreMortarShield: 'assets/models/authored/core_shield_mortar_authored.glb',
  phase1BossHull: 'assets/models/authored/boss_authored.glb',
  laserBarrierVisual: 'assets/models/authored/barrier_laser_authored.glb',
  mineBarrierVisual: 'assets/models/authored/barrier_mines_authored.glb',
  mortarBarrierVisual: 'assets/models/authored/barrier_mortar_authored.glb',
  heldLaser: 'assets/models/authored/weapon_laser_authored.glb',
  heldMine: 'assets/models/authored/weapon_mine_launcher_authored.glb',
  heldMortar: 'assets/models/authored/weapon_mortar_authored.glb',
  shieldDome: 'assets/models/authored/shield_dome_authored.glb',
  mineVisual: 'assets/models/authored/proj_mine_authored.glb',
  mortarVisual: 'assets/models/combat/proj_mortar_shell.glb',
  arenaStatic: 'assets/models/authored/arena_authored.glb',
  mainGate: 'assets/models/authored/gate_lower.glb',
  gateUpper: 'assets/models/authored/gate_upper.glb',
  coliseum: 'assets/models/authored/coliseum_authored.glb',
  phase2BossHull: 'assets/models/authored/coliseum_eye_authored.glb',
  corePedestal: 'assets/models/authored/core_pedestal_authored.glb',
  coreCrystal: 'assets/models/authored/core_crystal_authored.glb',
  beamLaser: 'assets/scene/models/beam_laser.glb',
  telegraphZone: 'assets/scene/models/telegraph_zone.glb',
} as const

export type ArenaAsset = keyof typeof ARENA_ASSETS

// Scene-local coordinates are relative to parcel (1, 0).
// Blender Y becomes scene +Z after the glTF axis conversion, the importer X flip, and yaw 180.
export const ARENA_PLACEMENT = {
  root: Vector3.create(16, 0.45, 32.05),
  rotation: Quaternion.create(0, 1, 0, 0),
  floorY: 0.45,
  roofUndersideY: 27.245,
  footprint: { minX: -16, maxX: 48, minZ: 0, maxZ: 96, entryMinX: 0, entryMaxX: 32, mainMinZ: 32 },
  gate: Vector3.create(16, 3.37000022, 32.05),
  gateUpper: Vector3.create(16, 3.56901053, 32.05),
  boss: Vector3.create(16, 4.443584, 63.95),
  spawn: Vector3.create(16, 0.45, 6.13125),
  cores: [
    // Keep each small shield clear of its inner cover while preserving the three bays.
    Vector3.create(15.051, 0.45, 80.75), // Core_1_North
    Vector3.create(4.55, 0.45, 51.56114), // Core_2_SW
    Vector3.create(27.45, 0.45, 51.56114), // Core_3_SE
  ] as const,
  turretAnchors: {
    airlock: Vector3.create(16, 14.45, 16.1),
    mainHall: Vector3.create(16, 28.45, 63.95)
  },
  fillLights: [Vector3.create(16, 10.95, 15.103125), Vector3.create(16, 19.45, 48.996875), Vector3.create(16, 20.45, 79.9)],
  mainHall: { minX: -7.45, maxX: 39.45, minZ: 32.40, maxZ: 93.16 }
}
