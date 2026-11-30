import { Billboard, BillboardMode, ColliderLayer, engine, MeshCollider, Material, MeshRenderer, Name, Transform, VisibilityComponent } from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { COLISEUM_POSITION } from './phase2Coliseum'

export const shieldMeltTime = 6
const shieldHeatGrace = 1
export const eyeHeatGrace = .40
const orbitSpeed = -.36
const orbitRadius = 6.2
const arcWidth = 6
const segments = 6
const segmentAngle = arcWidth / orbitRadius / segments
const segmentRadius = orbitRadius * Math.cos(segmentAngle / 2)
const halfWidth = orbitRadius * Math.sin(segmentAngle / 2) + .012
const halfHeight = 2.6
const halfDepth = .10
const degrees = 180 / Math.PI
const epsilon = 1e-8

export interface LaserHeat {
  heat: number
  gap: number
}

export function updateHeat(state: LaserHeat, exposed: boolean, dt: number, limit: number, grace: number): void {
  if (exposed) {
    state.gap = 0
    state.heat = Math.min(limit, state.heat + dt)
  } else if (state.heat > 0) {
    state.gap += dt
    if (state.gap > grace + epsilon) state.heat = 0
  }
}

export function createPhase2LaserShields() {
  const center = Vector3.add(COLISEUM_POSITION, Vector3.create(0, halfHeight, 0))
  const panels = Array.from({ length: 4 }, (_, index) => {
    const entity = engine.addEntity()
    Name.create(entity, { value: 'Phase2_Laser_Shield_' + (index + 1) })
    Transform.create(entity, { position: center, scale: Vector3.One() })
    VisibilityComponent.create(entity, { visible: false })
    const pieces = Array.from({ length: segments }, (_, segment) => {
      const part = engine.addEntity()
      const angle = (segment + .5 - segments / 2) * segmentAngle
      Name.create(part, { value: 'Phase2_Laser_Shield_' + (index + 1) + '_Part_' + (segment + 1) })
      Transform.create(part, {
        parent: entity, position: Vector3.create(segmentRadius * Math.sin(angle), 0, segmentRadius * Math.cos(angle) - orbitRadius),
        rotation: Quaternion.fromEulerDegrees(0, angle * degrees, 0),
        scale: Vector3.create(halfWidth * 2, halfHeight * 2, halfDepth * 2)
      })
      MeshRenderer.setBox(part)
      VisibilityComponent.create(part, { visible: false })
      return { part, angle, position: center, radial: Vector3.Forward(), tangent: Vector3.Right() }
    })
    const bar = engine.addEntity()
    Name.create(bar, { value: 'Phase2_Shield_Health_' + (index + 1) })
    Transform.create(bar, { parent: entity, position: Vector3.create(0, halfHeight + .38, 0), scale: Vector3.One() })
    Billboard.create(bar, { billboardMode: BillboardMode.BM_Y })
    const background = engine.addEntity()
    Transform.create(background, { parent: bar, scale: Vector3.create(2.5, .24, .08) })
    MeshRenderer.setBox(background)
    Material.setPbrMaterial(background, { albedoColor: Color4.fromHexString('#142438'), castShadows: false })
    VisibilityComponent.create(background, { visible: false })
    const fill = engine.addEntity()
    Name.create(fill, { value: 'Phase2_Shield_Health_Fill_' + (index + 1) })
    Transform.create(fill, { parent: bar, scale: Vector3.create(2.4, .16, .10) })
    MeshRenderer.setBox(fill)
    VisibilityComponent.create(fill, { visible: false })
    return { entity, pieces, background, fill, heat: 0, gap: 0, melted: false }
  })

  function setPresent(panel: typeof panels[number], show: boolean): void {
    for (const entity of [panel.entity, panel.background, panel.fill]) {
      VisibilityComponent.getMutable(entity).visible = show
    }
    for (const { part } of panel.pieces) {
      VisibilityComponent.getMutable(part).visible = show
      if (show) MeshCollider.setBox(part, ColliderLayer.CL_PHYSICS)
      else if (MeshCollider.has(part)) MeshCollider.deleteFrom(part)
    }
  }
  let orbit = 0
  let visible = false

  function color(panel: typeof panels[number]): void {
    const t = panel.heat / shieldMeltTime
    const mix = (a: number, b: number, factor: number) => a + (b - a) * factor
    const cool = [.07, .76, 1], warm = [1, .59, .04], hot = [1, .024, .015]
    const from = t < .5 ? cool : warm, to = t < .5 ? warm : hot
    const along = t < .5 ? t / .5 : Math.min(1, (t - .5) / .4)
    const [r, g, b] = from.map((value, index) => mix(value, to[index], along))
    const material = {
      albedoColor: Color4.create(r, g, b, 1), emissiveColor: Color3.create(r, g, b),
      emissiveIntensity: 1.2 + 5 * t, castShadows: false
    }
    for (const { part } of panel.pieces) Material.setPbrMaterial(part, material)
    Material.setPbrMaterial(panel.fill, material)
    const fill = Transform.getMutable(panel.fill)
    const width = 2.4 * (1 - t)
    fill.scale = Vector3.create(width, .16, .10)
    fill.position = Vector3.create((width - 2.4) / 2, 0, 0)
  }

  function rotate(dt: number): void {
    orbit = (orbit + orbitSpeed * dt) % (2 * Math.PI)
    panels.forEach((panel, index) => {
      if (panel.melted) return
      const yaw = orbit + index * Math.PI / 2
      const transform = Transform.getMutable(panel.entity)
      transform.position = Vector3.add(center, Vector3.create(Math.sin(yaw) * orbitRadius, 0, Math.cos(yaw) * orbitRadius))
      transform.rotation = Quaternion.fromEulerDegrees(0, yaw * degrees, 0)
      for (const piece of panel.pieces) {
        const angle = yaw + piece.angle
        piece.radial = Vector3.create(Math.sin(angle), 0, Math.cos(angle))
        piece.tangent = Vector3.create(Math.cos(angle), 0, -Math.sin(angle))
        piece.position = Vector3.add(center, Vector3.scale(piece.radial, segmentRadius))
      }
    })
  }

  function start(): void {
    visible = true
    orbit = 0
    for (const panel of panels) {
      panel.heat = 0
      panel.gap = 0
      panel.melted = false
      color(panel)
      setPresent(panel, true)
    }
    rotate(0)
  }

  function stop(): void {
    if (!visible) return
    visible = false
    for (const panel of panels) setPresent(panel, false)
  }

  function trace(source: Vector3, direction: Vector3, limit: number) {
    let distance = limit
    let panelIndex = -1
    panels.forEach((panel, index) => {
      if (panel.melted) return
      panel.pieces.forEach(piece => {
        const offset = Vector3.subtract(source, piece.position)
        const axes = [piece.tangent, Vector3.Up(), piece.radial]
        const extents = [halfWidth, halfHeight, halfDepth]
        let enter = 0
        let exit = distance
        for (let axis = 0; axis < axes.length; axis++) {
          const origin = Vector3.dot(offset, axes[axis])
          const speed = Vector3.dot(direction, axes[axis])
          const extent = extents[axis]
          if (Math.abs(speed) <= epsilon) {
            if (Math.abs(origin) > extent) return
          } else {
            const a = (-extent - origin) / speed
            const b = (extent - origin) / speed
            enter = Math.max(enter, Math.min(a, b))
            exit = Math.min(exit, Math.max(a, b))
            if (enter > exit) return
          }
        }
        if (enter < distance) {
          distance = enter
          panelIndex = index
        }
      })
    })
    return { panelIndex, distance }
  }

  function heat(hit: number, dt: number): void {
    panels.forEach((panel, index) => {
      if (panel.melted) return
      const previous = panel.heat
      updateHeat(panel, index === hit, dt, shieldMeltTime, shieldHeatGrace)
      if (panel.heat >= shieldMeltTime - epsilon) {
        panel.melted = true
        setPresent(panel, false)
      } else if (panel.heat !== previous) color(panel)
    })
  }

  return { start, stop, rotate, trace, heat, isHot: (index: number) => panels[index].heat > 0, status: () => panels.map(panel => ({ heat: panel.heat, melted: panel.melted })) }
}
