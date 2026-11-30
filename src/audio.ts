import { AudioSource, engine, Entity, Name, Transform } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'

const tracks = {
  tutorial: { path: 'assets/sounds/bgm_tutorial.mp3', volume: .28 },
  phase1: { path: 'assets/sounds/bgm_phase_1.mp3', volume: .224 },
  phase2: { path: 'assets/sounds/bgm_phase_2.mp3', volume: .14 }
} as const

const effects = {
  shoot: { path: 'assets/sounds/sfx_shoot.mp3', volume: .25, voices: 4 },
  playerLaser: { path: 'assets/sounds/sfx_player_laser.mp3', volume: .28, voices: 2 },
  mortar: { path: 'assets/sounds/sfx_mortar_flyby.mp3', volume: .265, voices: 2 },
  shieldOn: { path: 'assets/sounds/sfx_shield_on.mp3', volume: .29, voices: 1 },
  shieldBlock: { path: 'assets/sounds/sfx_shield_block.mp3', volume: .39, voices: 2 },
  bossLaser: { path: 'assets/sounds/sfx_boss_laser.mp3', volume: .35, voices: 1 },
  explosion: { path: 'assets/sounds/sfx_explosion.mp3', volume: .365, voices: 4 },
  heal: { path: 'assets/sounds/sfx_heal.mp3', volume: .375, voices: 2 }
} as const

type Music = keyof typeof tracks
type Effect = keyof typeof effects
type Channel = { voices: Entity[]; next: number }

const channels = new Map<Effect, Channel>()
const deadlines = new Map<Entity, number>()
let clock = 0
let musicVoice: Entity | undefined
let currentMusic: Music | undefined

function createVoice(name: string, audioClipUrl: string, volume: number, loop: boolean): Entity {
  const entity = engine.addEntity()
  Name.create(entity, { value: `Audio_${name}` })
  Transform.create(entity, { position: Vector3.Zero(), scale: Vector3.One() })
  AudioSource.create(entity, { audioClipUrl, volume, loop, global: true, playing: false })
  return entity
}

function playMusic(track: Music): void {
  if (currentMusic === track) return
  const { path, volume } = tracks[track]
  if (musicVoice === undefined) musicVoice = createVoice('Music', path, volume, true)
  else AudioSource.getMutable(musicVoice).volume = volume
  currentMusic = track
  AudioSource.playSound(musicVoice, path)
}

function stopMusic(): void {
  if (musicVoice !== undefined) AudioSource.stopSound(musicVoice)
  currentMusic = undefined
}

function play(effect: Effect, duration?: number): void {
  const { path, volume, voices } = effects[effect]
  let channel = channels.get(effect)
  if (!channel) {
    channel = { voices: [], next: 0 }
    channels.set(effect, channel)
  }
  const index = channel.next
  const entity = channel.voices[index] ??= createVoice(`${effect}_${index + 1}`, path, volume, false)
  channel.next = (index + 1) % voices
  AudioSource.playSound(entity, path)
  if (duration !== undefined) deadlines.set(entity, clock + duration)
  else deadlines.delete(entity)
}

function stopVoice(entity: Entity): void {
  AudioSource.stopSound(entity)
  deadlines.delete(entity)
}

function stopEffect(effect: Effect): void {
  for (const entity of channels.get(effect)?.voices ?? []) stopVoice(entity)
}

function stopEffects(): void {
  for (const effect of channels.keys()) stopEffect(effect)
}

function update(dt: number): void {
  clock += dt
  for (const [entity, deadline] of deadlines) {
    if (clock >= deadline) stopVoice(entity)
  }
}

export const gameAudio = { play, playMusic, stopMusic, stopEffect, stopEffects, update }
