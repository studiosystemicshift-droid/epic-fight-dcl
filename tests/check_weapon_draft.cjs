// Run against an SDK7 build. The harness supplies CRDT renderer replies and raycasts against scene meshes.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')

const project = process.argv[2] ?? path.resolve(__dirname, '..')
const scene = JSON.parse(fs.readFileSync(path.join(project, 'scene.json'), 'utf8'))
const audioSource = fs.readFileSync(path.join(project, 'src', 'audio.ts'), 'utf8')
const audioPaths = [...new Set(audioSource.match(/assets\/sounds\/[^'"`\s]+/g))]
assert(audioPaths.length > 0,'The scene declares local audio assets')
for (const asset of audioPaths) {
  assert.match(asset,/^assets\/sounds\/[a-z0-9_]+\.(mp3|ogg|wav)$/)
  const file = fs.statSync(path.join(project,asset))
  assert(file.isFile() && file.size > 0,asset)
}
const runtimeLog = []
const runtimeErrors = []
const teleports = []
let rejectNextTeleport = false
const logConsole = {
  log: (...args) => runtimeLog.push(args.map(String).join(' ')),
  error: (...args) => runtimeErrors.push(args.map(String).join(' ')),
}
const sandbox = vm.createContext({
  module: { exports: {} },
  console: logConsole, TextEncoder, TextDecoder, performance,
  staticBytes: fs.readFileSync(path.join(project, 'main.crdt'))
})
const staticBytes = vm.runInContext('Uint8Array.from(staticBytes)', sandbox)
const engineApi = {
  crdtGetState: async () => ({ hasEntities: true, data: [staticBytes] }),
  crdtSendToRenderer: async () => ({ data: [] }),
  sendBatch: async () => ({ events: [] }),
  subscribe: async () => ({}),
}
sandbox.require = name => {
  switch (name) {
    case '~system/EngineApi':
      return engineApi
    case '~system/Runtime':
      return { getExplorerInformation: async () => ({ platform: 'desktop' }), getRealm: async () => ({ realmInfo: {} }) }
    case '~system/CommsApi': return { sendBinary: async () => ({ data: [], peerData: [] }) }
    case '~system/CommunicationsController': return { sendBinary: async () => ({ data: [] }) }
    case '~system/RestrictedActions': return {
      movePlayerTo: async payload => {
        teleports.push(JSON.parse(JSON.stringify(payload)))
        const success = !rejectNextTeleport
        rejectNextTeleport = false
        return { success }
      }
    }
    case '~system/SignedFetch':
      return {}
    case '~system/UserIdentity': return { getUserData: async () => ({ data: { userId: 'preview-user' } }) }
    default:
      throw new Error('Unmocked module ' + name)
  }
}
const raw = fs.readFileSync(path.join(project, scene.main), 'utf8')
assert(raw.includes('const cores = createCores(fight);'))
const bossCreation = 'const boss = createBoss(fight, wallBuffers, player.blocksFrom, player.shieldContactDistance);'
const phase2BossCreation = 'const phase2Boss = createPhase2Boss(healFeedback.healPlayer, combatStats.recordDamage);'
const hudSetup = 'let coliseumRestartRequested = false;'
assert(raw.includes(bossCreation))
assert(raw.includes(phase2BossCreation))
assert(raw.includes(hudSetup))
const script = raw.replace('const cores = createCores(fight);','const cores = createCores(fight); globalThis.testCores = cores;')
  .replace('const movementTutorial = createMovementTutorial();',
    'const movementTutorial = createMovementTutorial(); globalThis.testMovementTutorial = movementTutorial;')
  .replace('const phase2Arsenal = createPhase2Arsenal(phase2Boss, combatStats.recordShot);',
    'globalThis.testShieldTutorial = shieldTutorial; const phase2Arsenal = createPhase2Arsenal(phase2Boss, combatStats.recordShot);')
  .replace(bossCreation,bossCreation + ' globalThis.testBoss = boss;')
  .replace(phase2BossCreation,phase2BossCreation + ' globalThis.testPhase2Boss = phase2Boss;')
  .replace(hudSetup,'globalThis.testPhase2Turrets = phase2Turrets; globalThis.testPhase2Arsenal = phase2Arsenal; ' + hudSetup)
  .concat('\n;globalThis.testLaserWarningDirection = laserWarningDirection; globalThis.testNewTurrets = createPhase2Turrets;\n')
vm.runInContext(script + '\n;globalThis.sceneEngine = engine; globalThis.testFight = fight; globalThis.testHealFeedback = healFeedback; globalThis.testCombatStats = combatStats; globalThis.testCalculateVictoryRank = calculateVictoryRank; globalThis.testCreateCombatStats = createCombatStats; globalThis.damagePlayer = applyPlayerDamage; globalThis.testWeapons = DRAFT_WEAPONS; globalThis.testBossAttacks = BOSS_ATTACKS;\n', sandbox, {filename: scene.main})

async function run() {
  const { onStart, onUpdate } = sandbox.module.exports
  await onStart()
  await onUpdate(.02)
  await onUpdate(.02)
  assert.deepEqual(runtimeErrors, [])
  assert(runtimeLog.some(line => line.startsWith('[Cores] Init complete 3')))
  const engine = sandbox.sceneEngine
  const fight = sandbox.testFight
  const healing = sandbox.testHealFeedback.status
  const applyPlayerDamage = sandbox.damagePlayer
  const combat = sandbox.testCombatStats
  const rank = sandbox.testCalculateVictoryRank
  const emptyCombat = {fightDurationSec:0,damageTaken:0,shotsFired:0,shotsHit:0,deaths:0}
  const combatValues = () => ({...combat.status()})
  for(const [sample,expectedRank,score] of [
    [{fightDurationSec:120,damageTaken:30},'S',85],
    [{deaths:1},'A',75],
    [{fightDurationSec:140,damageTaken:60},'B',63],
    [{fightDurationSec:300,damageTaken:100,deaths:2},'C',0]
  ]) assert.deepEqual({...rank({...emptyCombat,...sample})},{rank:expectedRank,score})
  const sampleTracker = sandbox.testCreateCombatStats()
  assert.equal(sampleTracker.finish(100).accuracyPercent,0)
  sampleTracker.start()
  const expiredShot = sampleTracker.recordShot()
  sampleTracker.start()
  expiredShot()
  const hit = sampleTracker.recordShot()
  hit()
  hit()
  sampleTracker.recordShot()
  assert.equal(sampleTracker.finish(100).accuracyPercent,50,'Each shot counts at most one hit')

  
  const get = name => engine.getComponent('core::'+name)
  const Name = engine.getComponent('core-schema::Name')
  const Transform = get('Transform')
  const Glb = get('GltfContainer')
  const Visible = get('VisibilityComponent')
  const UiText = get('UiText')
  const In = get('PointerEventsResult')
  const Ray = get('Raycast')
  const Result = get('RaycastResult')
  const Text = get('TextShape')
  const namedAll = name => [...engine.getEntitiesWith(Name)].filter(([,data]) => data.value===name).map(([id])=>id)
  const named = name => {
    const ids = namedAll(name)
    assert.equal(ids.length, 1, name)
    return ids[0]
  }
  const Audio = get('AudioSource')
  const music = () => Audio.get(named('Audio_Music'))
  const musicVolumes = {tutorial:.28,phase_1:.224,phase_2:.14}
  const effectVolumes = {
    'sfx_shoot.mp3':.25,
    'sfx_player_laser.mp3':.28,
    'sfx_mortar_flyby.mp3':.265,
    'sfx_shield_on.mp3':.29,
    'sfx_shield_block.mp3':.39,
    'sfx_boss_laser.mp3':.35,
    'sfx_explosion.mp3':.365,
    'sfx_heal.mp3':.375
  }
  const playingSound = file => [...engine.getEntitiesWith(Audio)].some(([id, source])=>{
    assert(Transform.has(id),'Explorer requires a Transform for every AudioSource')
    if (source.audioClipUrl!=='assets/sounds/'+file || !source.playing) return false
    assert(Math.abs(source.volume-effectVolumes[file])<1e-6,'Playback volume for '+file)
    return true
  })
  function checkMusic(track, playing=true) {
    const source = music()
    assert.equal(source.audioClipUrl,'assets/sounds/bgm_'+track+'.mp3')
    assert.equal(source.playing,playing)
    assert(source.global && source.loop)
    assert(Math.abs(source.volume-musicVolumes[track])<1e-6,'Playback volume for '+track)
    assert.equal(source.currentTime,0)
  }
  checkMusic('tutorial')
  const hud = () => [...engine.getEntitiesWith(UiText)].map(([,d])=>d.value)
  const attack = () => hud().find(s=>s.startsWith('Attack: '))
  const vec = v => [v.x,v.y,v.z]
  const pos = id => Transform.get(id).position
  const sub = (a,b) => ({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z})
  const len = v => Math.hypot(v.x,v.y,v.z)
  const dot = (a,b) => a.x*b.x+a.y*b.y+a.z*b.z
  const norm = v => ({x:v.x/len(v),y:v.y/len(v),z:v.z/len(v)})
  const contacts = (entityId,length)=>({entityId,length})
  function raySphere(origin,direction) {
    const a=dot(direction,direction), b=dot(origin,direction), c=dot(origin,origin)-.25
    if(c<=0) return 0
    const d=b*b-a*c
    const t=d<0 ? Infinity : (-b-Math.sqrt(d))/a
    return t>=0&&t<=1?t:Infinity
  }
  const Collider=get('MeshCollider')
  const coreNames={1:'Core_1_North',2:'Core_2_SW',3:'Core_3_SE'}
  const xz={1:[15.051,80.75],2:[4.55,51.56114],3:[27.45,51.56114]}
  const masks=3
  const targets=Object.fromEntries(Object.entries(coreNames).map(([id,name])=>[id,named(name)]))
  assert(![...engine.getEntitiesWith(Name)].some(([,data])=>data.value.startsWith('Core_0_')))
  const shieldParts=i=>[...engine.getEntitiesWith(Name)].filter(([,part])=>
    part.value.startsWith(coreNames[i]+'_Shield_')).map(([id])=>id)
  const geometry=new Map()
  const cross=(a,b)=>({x:a.y*b.z-a.z*b.y,y:a.z*b.x-a.x*b.z,z:a.x*b.y-a.y*b.x})
  const add=(a,b)=>({x:a.x+b.x,y:a.y+b.y,z:a.z+b.z})
  const times=(v,f)=>({x:v.x*f,y:v.y*f,z:v.z*f})

  function triangles(asset) {
    if(geometry.has(asset)) return geometry.get(asset)
    const b=fs.readFileSync(path.join(project,asset))
    assert.equal(b.readUInt32LE(0),0x46546c67)
    const length=b.readUInt32LE(12)
    const doc=JSON.parse(b.toString('utf8',20,20+length))
    const binary=b.subarray(28+length)
    const base=(a,view)=>(a.byteOffset??0)+(view.byteOffset??0)
    const result=[]
    for(const node of doc.nodes) {
      if(node.mesh===undefined) continue
      assert(!node.translation && !node.scale && !node.rotation && !node.matrix,'GLB nodes have baked transforms')
      for(const primitive of doc.meshes[node.mesh].primitives){
        assert.equal(primitive.mode??4,4)
        const a=doc.accessors[primitive.attributes.POSITION], view=doc.bufferViews[a.bufferView]
        const vertices=Array.from({length:a.count},(_,i)=>{
          const offset=base(a,view)+i*(view.byteStride??12)
          return {x:-binary.readFloatLE(offset),y:binary.readFloatLE(offset+4),z:binary.readFloatLE(offset+8)}
        })
        const ind=doc.accessors[primitive.indices], iv=doc.bufferViews[ind.bufferView]
        const bytes={5121:1,5123:2,5125:4}[ind.componentType]
        assert(bytes)
        for(let i=0;i<ind.count;i+=3){
          const indices=[0,1,2].map(j=>binary.readUIntLE(base(ind,iv)+(i+j)*bytes,bytes))
          result.push(indices.map(index=>vertices[index]))
        }
      }
    }
    geometry.set(asset,result)
    return result
  }

  function verifyAssetSources() {
    const exceptions = new Set([
      'assets/models/combat/proj_mortar_shell.glb',
      'assets/scene/models/beam_laser.glb',
      'assets/scene/models/telegraph_zone.glb'
    ])
    const source = fs.readdirSync(path.join(project,'src')).filter(file=>file.endsWith('.ts'))
      .map(file=>fs.readFileSync(path.join(project,'src',file),'utf8'))
      .concat(fs.readFileSync(path.join(project,'assets/scene/main.composite'),'utf8')).join('\n')
    const used = new Set(source.match(/assets\/[^'"\s]+\.glb/g))
    assert.equal(used.size,23)
    for(const file of used) {
      if(!exceptions.has(file)) {
        assert(file.startsWith('assets/models/authored/'),'Legacy asset connected: '+file)
        assert(triangles(file).length>0)
      } else assert(fs.existsSync(path.join(project,file)))
    }
    for(const [id,model] of engine.getEntitiesWith(Glb)) {
      assert(used.has(model.src),'Unexpected runtime model: '+model.src)
      if(exceptions.has(model.src)) continue
      for(let entity=id;entity;entity=Transform.getOrNull(entity)?.parent) {
        const transform=Transform.getOrNull(entity)
        if(!transform) break
        assert.equal(transform.scale.x,transform.scale.y,'Uneven model or parent scale: '+model.src)
        assert.equal(transform.scale.y,transform.scale.z,'Uneven model or parent scale: '+model.src)
        if(transform.parent===entity) break
      }
    }
  }
  verifyAssetSources()

  function local(id,world) {
    const t=Transform.getOrNull(id)
    if(!t) return world
    const parent=t.parent ? local(t.parent,world) : world
    const p=sub(parent,t.position)
    const q=t.rotation, xyz={x:-q.x,y:-q.y,z:-q.z}
    const uv=times(cross(xyz,p),2)
    const rotated=add(p,add(times(uv,q.w),cross(xyz,uv)))
    return {x:rotated.x/t.scale.x,y:rotated.y/t.scale.y,z:rotated.z/t.scale.z}
  }

  function rayTriangle(from,dir,[a,b,c]) {
    const e1=sub(b,a),e2=sub(c,a),p=cross(dir,e2)
    const divisor=dot(e1,p)
    if(Math.abs(divisor)<1e-10) return Infinity
    const offset=sub(from,a),u=dot(offset,p)/divisor
    if(u< -1e-8||u>1+1e-8) return Infinity
    const q=cross(offset,e1),v=dot(dir,q)/divisor
    if(v< -1e-8||u+v>1+1e-8) return Infinity
    const t=dot(e2,q)/divisor
    return t>=0&&t<=1?t:Infinity
  }

  function rayBox(from,dir) {
    let tmin=0,tmax=1
    for(const axis of ['x','y','z']) {
      if(Math.abs(dir[axis])<1e-10) {
        if(Math.abs(from[axis])>.5) return Infinity
        continue
      }
      const a=(-.5-from[axis])/dir[axis],b=(.5-from[axis])/dir[axis]
      tmin=Math.max(tmin,Math.min(a,b))
      tmax=Math.min(tmax,Math.max(a,b))
      if(tmax<tmin) return Infinity
    }
    return tmin
  }

  function cast(from,to,only) {
    const result=[]
    const distance=len(sub(to,from))
    for(const [id,model] of engine.getEntitiesWith(Glb)) {
      if(only&&!only.has(id)) continue
      if(!(model.visibleMeshesCollisionMask&masks)||Visible.getOrNull(id)?.visible===false) continue
      const origin=local(id,from),direction=sub(local(id,to),origin)
      let t=Infinity, face
      for (const triangle of triangles(model.src)) {
        const candidate=rayTriangle(origin,direction,triangle)
        if (candidate<t) { t=candidate; face=triangle }
      }
      if (face) {
        const [a,b,c]=face.map(point=>worldPoint(id,point))
        const normal=norm(cross(sub(b,a),sub(c,a)))
        const normalHit=dot(normal,sub(to,from))>0 ? times(normal,-1) : normal
        result.push({ ...contacts(id,t*distance), normalHit })
      }
    }
    for(const [id,shape] of engine.getEntitiesWith(Collider)) {
      if(only&&!only.has(id)) continue
      if(!(shape.collisionMask&masks)) continue

      const origin=local(id,from),direction=sub(local(id,to),origin)
      const t=shape.mesh.$case==='sphere' ? raySphere(origin,direction) : rayBox(origin,direction)
      if (Number.isFinite(t)) {
        const point=add(origin,times(direction,t))
        const axis=['x','y','z'].reduce((best,key)=>Math.abs(point[key])>Math.abs(point[best]) ? key : best)
        const normal={x:0,y:0,z:0,[axis]:Math.sign(point[axis])}
        const normalHit=norm(sub(worldPoint(id,normal),worldPoint(id)))
        result.push({ ...contacts(id,t*distance), normalHit })
      }
    }
    return result.sort((a,b)=>a.length-b.length)
  }
  const lowerArena=named('Arena_Static')
  const lowerGeometry=new Set([lowerArena])
  assert.equal(Glb.get(lowerArena).visibleMeshesCollisionMask & 3,3,'The roof has physics and pointer collision')
  for(const [x,z] of [[2,6],[16,6],[30,6],[2,30],[16,32],[-6,35],[38,35],[-6,65],[38,65],[16,93]]) {
    const hit=cast({x,y:24,z},{x,y:36,z},lowerGeometry)[0]
    assert(hit && Math.abs(hit.length+24-27.24505)<.001,'The roof covers the arena point '+x+','+z)
  }
  assert.equal(cast({x:-6,y:24,z:20},{x:-6,y:36,z:20},lowerGeometry).length,0,
    'The stepped roof follows the narrower entry')
  for(const [from,to] of [
    [{x:16,y:22,z:8},{x:16,y:22,z:1}],
    [{x:16,y:22,z:10},{x:-3,y:22,z:10}],
    [{x:16,y:22,z:68},{x:47,y:22,z:68}],
    [{x:16,y:22,z:85},{x:16,y:22,z:97}],
    [{x:-4,y:22,z:37},{x:-4,y:22,z:27}]
  ]) assert(cast(from,to,lowerGeometry).length,'The upper wall meets the roof without an open bay')
  for(const [i,radius,shieldAsset] of [[1,2.64,'mortar'],[2,2.20,'mines'],[3,2.47,'laser']]) {
    const [x,z]=xz[i]
    const name=coreNames[i]
    assertPoint(worldPoint(named(name+'_Anchor')),{x,y:.45,z},'The whole core is placed on the hall floor')
    const [shield]=shieldParts(i)
    assertPoint(worldPoint(shield),{x,y:.45,z},'The shield follows the same ground anchor')
    assert(Glb.get(shield).src.endsWith('/core_shield_'+shieldAsset+'_authored.glb'))
    assert.equal(Glb.get(shield).visibleMeshesCollisionMask & 3,3,'The small dome blocks movement and shots')
    for(const y of [.5,1.5,2.8]) for(let i=0;i<48;i++) {
      const a=i*Math.PI/24
      const reach=radius+1.5
      assert.equal(cast({x,y,z},{x:x+reach*Math.sin(a),y,z:z+reach*Math.cos(a)},lowerGeometry).length,0,
        name+' has a clear route around the shield')
    }
  }
  for(const [i,height,expected] of [[2,.70,'_Pedestal'],[3,2.1,'']]) {
    const [x,z]=xz[i]
    const name=coreNames[i]
    const [shield]=shieldParts(i)
    const targets=new Set([lowerArena,shield,named(name+expected)])
    const contact=cast({x,y:height,z:z+5},{x,y:height,z},targets)[0]
    assert.equal(contact?.entityId,named(name+expected),'The starting aperture has a clear approach within the side bay')
  }
  const [northX,northZ]=xz[1]
  const [northArmor]=shieldParts(1)
  assertPoint(worldPoint(northArmor),{x:northX,y:.45,z:northZ},'The mortar barrier follows its core')
  const cursor = get('PrimaryPointerInfo')
  const state = fight.state
  const mainCoreHp = 156
  const armor = i => new Set(shieldParts(i))
  const home = [16,18.5,63.95]
  const kinds = ['laser','mortar','mines']
  const titles = { laser:'LASER', mortar:'MORTAR', mines:'MINE' }
  const models = { laser: named('Boss_Laser'), mortar: named('Boss_Mortar'), mines: named('Boss_Mines') }
  assert(Glb.get(models.laser).src.endsWith('/weapon_laser_authored.glb'))
  assert(Glb.get(models.mortar).src.endsWith('/weapon_mortar_authored.glb'))
  assert(Glb.get(models.mines).src.endsWith('/weapon_mine_launcher_authored.glb'))
  const points = Object.fromEntries(kinds.map(kind => [kind, named('Draft_'+kind+'_Marker')]))
  const bossRoot = named('Boss_Root')
  const bossBody = named('Boss_Body')
  const bossAsset = Glb.get(bossBody).src
  assert.equal(bossAsset,'assets/models/authored/boss_authored.glb')
  const bossGlb = fs.readFileSync(path.join(project,bossAsset))
  const bossNodes = JSON.parse(bossGlb.toString('utf8',20,20+bossGlb.readUInt32LE(12))).nodes
  assert(bossNodes.some(node=>node.name.startsWith('boss_lens_front.')) &&
    bossNodes.some(node=>node.name.startsWith('boss_armor_optic_frame.')))
  assert.deepEqual(vec(Transform.get(bossBody).scale),[1.04,1.04,1.04])
  assert(norm(sub(worldPoint(bossBody,{x:0,y:0,z:1}),worldPoint(bossBody))).z<-.999,
    'The phase-one eye initially faces the entrance')
  assert.equal(Transform.get(bossBody).parent,named('Boss_Eye_Rig'))
  assert.deepEqual(vec(pos(bossRoot)),home)
  assert(!Visible.get(named('Phase2_Eye_Hull')).visible,'The Coliseum eye is hidden during phase one')
  const bossRing = named('Boss_Weapon_Ring')
  for(const [kind,mount] of [['laser',[4.8,0,-.8]],['mortar',[-4.8,.32,-.8]],['mines',[0,-4.8,-.32]]]) {
    assert.equal(Transform.get(models[kind]).parent,bossRing)
    assert.deepEqual(vec(pos(models[kind])),mount)
  }
  const casts = []
  // Emulate a renderer returning an enclosing contact or omitting the core hit.
  let emulateCoreCollider = false
  let noRendererReply = /$^/
  let basicContacts
  let mortarPeak = 0
  let shieldTime = 0
  let timestamp = 1
  let bossCover
  const holdOutside = () => pose(16,32)
  const available = () => kinds.filter(kind=>Visible.get(points[kind]).visible)
  const position = (x,z,y=2.1)=>({x,y,z})
  const rayShots = () => [...engine.getEntitiesWith(Ray)].filter(([id])=>Name.getOrNull(id)?.value.startsWith('Player_'))
  const recorded = prefix => casts.filter(record=>record.name.startsWith(prefix))
  const last = prefix => recorded(prefix).at(-1)
  const trace = (record, candidates) => assert(candidates.includes(record?.first),
    record?.first === undefined ? record?.name+' missed' : record.name+' hit '+Name.get(record.first).value)
  function worldPoint(id, point={x:0,y:0,z:0}) {
    const t=Transform.get(id)
    const v={x:point.x*t.scale.x,y:point.y*t.scale.y,z:point.z*t.scale.z}
    const q=t.rotation, xyz={x:q.x,y:q.y,z:q.z}
    const uv=times(cross(xyz,v),2)
    const transformed=add(t.position,add(v,add(times(uv,q.w),cross(xyz,uv))))
    return t.parent ? worldPoint(t.parent,transformed) : transformed
  }
  function pose(x,z,y=.45) {
    const rotation={x:0,y:0,z:0,w:1}
    const scale={x:1,y:1,z:1}
    Transform.createOrReplace(engine.PlayerEntity,{position:{x,y,z},rotation,scale})
    Transform.createOrReplace(engine.CameraEntity,{position:{x,y:y+2,z:z-4},rotation,scale})
  }
  function press(btn,id=engine.RootEntity,event=1) {
    In.addValue(id,{button:btn,state:event,timestamp:timestamp++,tickNumber:engine.currentTick+1})
  }
  async function tick(dt=.025) {
    for (const [id,ray] of engine.getEntitiesWith(Ray)) {
      const name=Name.getOrNull(id)?.value
      const origin=pos(id)
      const direction=ray.direction.globalDirection
      const length=ray.maxDistance
      const hits = name==='Player_Basic_Ray' && basicContacts
        ? basicContacts(origin,add(origin,times(direction,length)))
        : name?.startsWith('Player_')
        ? cast(origin,add(origin,times(direction,length)))
        : bossCover && (name==='Boss_Laser_Ray' || name==='Boss_Laser_Fire_Ray')
          ? cast(origin,add(origin,times(direction,length)),new Set([bossCover]))
          : []
      if(name?.startsWith('Player_')) {
        assert.equal(ray.collisionMask,3)
        const first=hits.find(hit=>!Name.getOrNull(hit.entityId)?.value.startsWith('WallBuffer_'))
        casts.push({
          name, first:first?.entityId, length, origin:vec(origin), end:vec(add(origin,times(direction,length))),
          point:first && add(origin,times(direction,first.length))
        })
      }
      const corePart = hit => Object.values(coreNames).some(core => Name.getOrNull(hit.entityId)?.value.startsWith(core))
      const rendererHits = emulateCoreCollider && name?.startsWith('Player_')
        ? hits.filter(hit=>!corePart(hit)).concat(hits.filter(corePart).map(hit=>{
          const name=Name.get(hit.entityId).value
          const [core]=Object.entries(coreNames).find(([,prefix])=>name.startsWith(prefix))
          return contacts(shieldParts(core)[0],hit.length/2)
        }))
        : hits
      if (noRendererReply.test(name)) Result.deleteFrom(id)
      else Result.createOrReplace(id,{hits:rendererHits,timestamp:ray.timestamp,tickNumber:engine.currentTick+1})
    }
    await onUpdate(dt)
    shieldTime += dt
    for(const entity of namedAll('Player_Mortar_Projectile')) mortarPeak=Math.max(mortarPeak,pos(entity).y)
  }
  async function runFor(duration,dt=.025) {
    for(let left=duration;left>1e-7;left-=dt) await tick(Math.min(left,dt))
  }
  async function shieldAt(t,period=3.2) {
    const delay = (t - shieldTime % period + period) % period
    if(delay > 1e-7 && period - delay > 1e-7) await runFor(delay)
  }
  async function fire(from,to,camera=from) {
    pose(from.x,from.z,from.y-1.65)
    Transform.getMutable(engine.CameraEntity).position=camera
    cursor.createOrReplace(engine.RootEntity,{worldRayDirection:norm(sub(to,camera))})
    press(0)
    await tick()
    await tick()
    await tick()
    if(noRendererReply.test('Player_Basic_Ray')) await runFor(.125)
    holdOutside()
    await tick()
  }
  async function waitShot(cooldown=.46) {
    holdOutside()
    await runFor(cooldown)
  }
  function designAim(entities, target) {
    const angleStep=15*Math.PI/180
    for(const distance of [12,17,22,27]) for(let n=0;n<24;n++) {
      const a=n*angleStep
      const from=position(target.x+distance*Math.cos(a),target.z+distance*Math.sin(a))
      if(from.x< -14||from.x>46||from.z<34||from.z>94) continue
      const hits=cast(from,target).filter(hit=>!Name.getOrNull(hit.entityId)?.value.startsWith('WallBuffer_'))
      if(entities.includes(hits[0]?.entityId)) return from
    }
    throw new Error('No clear path to '+entities.map(id=>Name.get(id).value).join(', '))
  }
  async function settledDraftAim(entities, target) {
    const from = designAim(entities, target)
    const angle = Math.atan2(from.z - target.z, from.x - target.x)
    for (const step of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
      const heading = angle + step * Math.PI / 12
      const radius = Math.hypot(from.x - target.x, from.z - target.z)
      const stance = position(target.x + radius * Math.cos(heading), target.z + radius * Math.sin(heading))
      if (stance.x < -10 || stance.x > 42 || stance.z < 34 || stance.z > 94) continue
      pose(stance.x, stance.z)
      await runFor(.6)
      const tracked = worldPoint(entities[0])
      if (entities.includes(cast(stance, tracked)[0]?.entityId)) return { from: stance, target: tracked }
    }
    throw new Error('The tracked hull covers ' + entities.map(id => Name.get(id).value).join(', '))
  }
  function checkDraft(expected) {
    assert.deepEqual(available(),expected)
    assert.equal(state.weapon,'basic')
    assert.equal(attack(),undefined)
    assert.deepEqual(vec(pos(bossRoot)),home)
    for(const kind of kinds) {
      const isAvailable=expected.includes(kind)
      const label=named('Draft_'+kind+'_HP')
      assert.equal(Visible.get(label).visible,isAvailable)
      assert.equal(Collider.getOrNull(points[kind])?.collisionMask,isAvailable?1:undefined)
      assert(Visible.get(models[kind]).visible,'All turrets are on the boss during the draft')
      assert.equal(Glb.get(models[kind]).visibleMeshesCollisionMask,isAvailable?1:0)
      if (isAvailable) {
        assert.equal(state.turretUsed[kind],false)
        assert.equal(Text.get(label).text,titles[kind]+'  80 / 80')
      } else {
        assert.equal(state.turretUsed[kind],true)
        assert(!fight.applyTurretDamage(kind,20),'A returned turret cannot be drafted again')
        assert(sandbox.testBoss.hit(models[kind],20,'basic'))
        assert.equal(state.turretHp[kind],0,'Hits cannot reduce a returned turret’s draft HP')
        assert.equal(state.weapon,'basic')
      }
    }
  }
  async function checkHallDraft() {
    pose(16,53)
    await tick()
    await tick()
    checkDraft(kinds)
    assert(hud().some(text=>text.startsWith('Draft:')))
    for(const id of [1,2,3]) assert(!fight.applyCoreDamage(id,20,'basic'))
    const pupil = norm(sub(worldPoint(bossBody,{x:0,y:0,z:1}),worldPoint(bossBody)))
    assert(dot(pupil,norm(sub({x:16,y:1.75,z:53},worldPoint(bossBody))))>.98,'The phase-one lens turns toward the player')
  }
  async function capture(kind, remaining) {
    checkDraft(remaining)
    for(let n=1;n<=4;n++) {
      await waitShot()
      const { from, target }=await settledDraftAim([points[kind],models[kind]],worldPoint(points[kind]))
      await fire(from,target)
      trace(last('Player_Basic_Ray'),[points[kind],models[kind]])
      assert.equal(state.turretHp[kind],80-20*n)
      if(n<4) assert.equal(Text.get(named('Draft_'+kind+'_HP')).text,titles[kind]+'  '+(80-20*n)+' / 80')
    }
    assert.equal(state.weapon,kind)
    assert(hud().includes(titles[kind].toUpperCase()))
    assert.deepEqual(available(),[])
    assert.equal(state.turretUsed[kind],false)
    assert.equal(Visible.get(models[kind]).visible,false)
    assert.equal(Glb.get(models[kind]).visibleMeshesCollisionMask,0)
    for(const other of remaining.filter(it=>it!==kind)) {
      assert(!fight.applyTurretDamage(other,20))
      assert.equal(state.turretHp[other],80)
    }
  }
  async function activeAttacks(expected) {
    // Stay outside the mortar target margin and airborne above mine contact.
    pose(-14,34,3)
    const used=new Set()
    const attackTypes=['Laser','Mortar','Mines']
    let previous
    let completedCycle=false
    for(let i=0;i<260;i++) {
      await tick(.1)
      const phase=sandbox.testBoss.attackStatus()
      if (phase!==previous && attackTypes.includes(phase)) {
        if (used.has(phase)) {
          completedCycle=true
          break
        }
        used.add(phase)
        if (phase==='Laser') {
          aimCamera(position(-14,34,4.65),pos(bossRoot))
          press(2)
        }
      }
      previous=phase
    }
    assert(completedCycle,'The scenario observes a full boss cycle')
    assert.deepEqual([...used].sort(),expected.slice().sort(),'Exactly the two turrets on the boss attack')
    assert.equal(state.phase,'ACTIVE')
    console.log('Boss attacks while player holds '+state.weapon+': '+[...used].join(' + '))
    holdOutside()
    await tick()
  }
  function finishCore(id,kind) {
    assert.equal(state.coreHp[id],0)
    assert.equal(Visible.get(named(coreNames[id]+'_HP_Fill')).visible,false)
    assert.equal(state.turretUsed[kind],true)
    assert(Visible.get(models[kind]).visible,'The used turret returns to the boss')
    assert.equal(Glb.get(models[kind]).visibleMeshesCollisionMask,
      Object.values(state.coreHp).every(hp=>hp===0)?1:0,'Returned mounts join the boss targets only after the third core')
    assert(!Visible.get(points[kind]).visible)
    assert(!fight.applyTurretDamage(kind,20))
    assert.equal(state.weapon,'basic')
    assert.equal(Glb.get(targets[id]).visibleMeshesCollisionMask,0)
    for(const part of shieldParts(id)) assert.equal(Visible.get(part).visible,false)
  }

  const mineGuideMarkers=namedAll('Player_Mine_Guide_Marker')
  const mineGuideRay=named('Player_Mine_Guide_Ray')
  const mineProjectiles=()=>namedAll('Player_Mine_Projectile')
  const visibleMineGuide=()=>mineGuideMarkers.filter(id=>Visible.get(id).visible)
  assert.equal(mineGuideMarkers.length,8)
  for (const id of mineGuideMarkers) assert(!Collider.getOrNull(id))
  function assertMineGuideHidden() {
    assert.equal(visibleMineGuide().length,0)
    assert(!Ray.getOrNull(mineGuideRay))
    assert.deepEqual(namedAll('Player_Mine_Guide_Marker'),mineGuideMarkers)
  }

  const laserBeam=named('Player_Laser_Beam')
  const laserContact=named('Player_Laser_Contact')
  const laserRay=named('Player_Laser_Ray')
  const Material=get('Material')
  for (const id of [laserBeam,laserContact]) {
    assert(!Collider.getOrNull(id))
    assert(!Glb.getOrNull(id))
    const {r,g,b}=Material.get(id).material.pbr.emissiveColor
    assertPoint({x:r,y:g,z:b},{x:0,y:229/255,z:1},'Cyan emissive visual')
  }
  function assertLaserHidden() {
    assert(!Visible.get(laserBeam).visible)
    assert(!Visible.get(laserContact).visible)
    assert(!Ray.getOrNull(laserRay))
  }

  sandbox.testCores.reset()
  await runFor(1)
  for (const [id,sign] of [[1,1],[2,1],[3,-1]]) {
    const [shield] = shieldParts(id)
    const q = Transform.get(shield).rotation
    assert(Math.abs(2*Math.atan2(q.y,q.w)*180/Math.PI - sign*45) < 1e-4, 'Every dome rotates 45 degrees in one second')
  }
  const [eastDome] = shieldParts(3)
  const [eastX,eastZ] = xz[3]
  const east = position(eastX,eastZ)
  // A fixed world ray moves from the closed sector to the open sector as the dome turns.
  const fixed = position(eastX + 4*Math.sin(-Math.PI/2), eastZ + 4*Math.cos(-Math.PI/2))
  assert.equal(sandbox.testCores.trace(fixed,east,'laser')?.entityId,eastDome)
  await runFor(1)
  assert.equal(sandbox.testCores.trace(fixed,east,'laser')?.entityId,named(coreNames[3]+'_Frame'))
  sandbox.testCores.reset()
  assertLaserHidden()
  assertMineGuideHidden()
  assert.equal(fight.state.weapon,'basic')
  assert.deepEqual(available(),kinds)
  assert.deepEqual(kinds.map(kind=>sandbox.testWeapons[kind].damage),[3.5,40,30])
  assert.deepEqual(kinds.map(kind=>sandbox.testWeapons[kind].cooldown),[1.5,1,.7])
  emulateCoreCollider=true
  const gateLower = named('Main_Gate')
  const gateUpper = named('Main_Gate_Upper')
  const gates = new Set([gateLower, gateUpper])
  function assertAirlockClosed() {
    assertPoint(pos(gateLower), {x:16,y:3.37000022,z:32.05}, 'Lower gate uses the closed anchor')
    assertPoint(pos(gateUpper), {x:16,y:3.56901053,z:32.05}, 'Upper gate uses the closed anchor')
    for (const [id, file] of [[gateLower,'gate_lower.glb'],[gateUpper,'gate_upper.glb']]) {
      assert.equal(Glb.get(id).src,'assets/models/authored/'+file)
      assert(Glb.get(id).visibleMeshesCollisionMask & 1,'Closed gate has physical collision')
      assert(Visible.get(id).visible)
    }
    for (const x of [12,16,20]) for (const y of [1.2,2.9,5.5]) {
      assert(cast({x,y,z:30},{x,y,z:34},gates).length,'Gate meshes close the door opening')
    }
    assert.equal([...engine.getEntitiesWith(Glb)].filter(([, model]) =>
      model.src === 'assets/models/authored/arena_authored.glb').length,1)
  }

  const movement = sandbox.testMovementTutorial
  const keys = ['W','A','S','D']
  const [forward,left,backward,right] = [4,7,5,6]
  const checkKey = (key, progress, flashing=false) => {
    const status = movement.status()
    assert.equal(status.key,key)
    assert(Math.abs(status.progress-progress)<1e-8)
    assert.equal(status.flashing,flashing)
  }

  assertAirlockClosed()
  pose(16,35)
  press(forward)
  await runFor(.5)
  checkKey('W',0)
  assert(!movement.status().visible)
  press(forward,engine.RootEntity,0)
  pose(16,6)
  await tick()
  await tick()
  assert(hud().includes('W') && hud().includes('BASIC'),'Tutorial coexists with the combat HUD')
  assert(hud().includes('TUTORIAL — MOVE [WASD]'))
  assert(!hud().some(text=>text.startsWith('Draft:')))
  const UiTransform = get('UiTransform')
  const layouts = () => [...engine.getEntitiesWith(UiTransform)].map(([, transform]) => transform)
  const weaponBar = () => [...engine.getEntitiesWith(UiTransform)].find(([, u])=>
    u.positionBottom===18 && u.positionLeft===0 && u.width===100 && u.height===102)
  const labels = () => [...engine.getEntitiesWith(UiText)]
  assert(!weaponBar(),'Weapon selection bar is hidden in the airlock')
  const keyLayout = layouts().find(u=>u.width===124 && u.height===124 && u.positionTop===126)
  assert(keyLayout && keyLayout.positionLeft===50 && keyLayout.marginLeft===-62,
    'WASD is centered below both top bars')
  const [topCenter,topLayout] = [...engine.getEntitiesWith(UiTransform)].find(([,u])=>
    u.positionTop===12 && u.positionLeft===0 && u.width===100 && u.alignItems===2)
  assert.equal(topLayout.pointerFilter,0)
  assert(layouts().some(u=>u.parent===topCenter && u.width===460 && u.height===62))
  assert(layouts().some(u=>u.width===420 && u.height===14))
  const [hpPanel,hpLayout] = [...engine.getEntitiesWith(UiTransform)].find(([,u])=>u.width===580 && u.height===28)
  assert.equal(hpLayout.parent,topCenter,'Both bars are children of the centered column')
  assert.equal(hpLayout.marginTop,10)
  assert.equal(hpLayout.positionLeftUnit,0,'The centered HP bar has no left offset')
  assert(layouts().some(u=>u.parent===hpPanel && u.width===100 && u.height===100 && u.positionTop===0 && u.positionLeft===0))
  assert(layouts().some(u=>u.positionLeft===68 && u.positionTop===195))
  assert(layouts().some(u=>u.width===148 && u.height===148 && u.borderTopWidth===3))
  const [,cluster] = [...engine.getEntitiesWith(UiTransform)].find(([,u])=>u.positionRight===24 && u.positionTop===195 && u.width===238 && u.height===188)
  assert.equal(cluster.positionLeftUnit,0)
  const hudRoot = UiTransform.get(cluster.parent)
  assert.equal(hudRoot.width,100)
  assert.equal(hudRoot.height,100)
  assert.equal(layouts().filter(u=>u.width===112 && u.height===82 && u.borderTopWidth===3).length,2)
  assert.equal(layouts().filter(u=>u.width===126 && u.height===92 && u.borderTopWidth===3).length,1)
  assert(layouts().some(u=>u.width===76 && u.height===8 && u.marginLeft===-38))
  assert(!hud().some(text=>text.startsWith('WEAPON:'))) 

  press(right)
  await runFor(.5)
  checkKey('W',0)
  press(right,engine.RootEntity,0)
  press(forward)
  await runFor(.75)
  checkKey('W',.5)
  assert(movement.status().holding)
  press(forward,engine.RootEntity,0)
  await runFor(.5)
  checkKey('W',.5)
  assert(!movement.status().holding)

  for (const [i,action] of [forward,left,backward,right].entries()) {
    press(action)
    await runFor(i === 0 ? .725 : 1.475)
    checkKey(keys[i],1-.025/1.5)
    await tick()
    checkKey(keys[i],1,true)
    press(action,engine.RootEntity,0)
    await runFor(.275)
    checkKey(keys[i],1,true)
    await tick()
    if (i<3) checkKey(keys[i+1],0)
  }
  assert.equal(movement.status().phase,'aim_tracking')
  const tutorialEye = named('Tutorial_Airlock_Eye')
  assert(Visible.get(tutorialEye).visible)
  assert.equal(Glb.get(tutorialEye).src,bossAsset,'Tutorial and phase one use the reference armor')
  assert.equal(Glb.get(tutorialEye).visibleMeshesCollisionMask,0)
  assert(Math.max(...triangles(bossAsset).flat().map(len))*Transform.get(tutorialEye).scale.x<2.55, 'Armor fits the tested flight clearance')
  assertAirlockClosed()

  const firstEyePosition = pos(tutorialEye)
  const observer = position(16,6.5)
  const coloredUi = (r,g,b) => [...engine.getEntitiesWith(get('UiBackground'))].filter(([, component]) => {
    const color = component.color
    return color && Math.abs(color.r-r/255)<1e-5 &&
      Math.abs(color.g-g/255)<1e-5 && Math.abs(color.b-b/255)<1e-5
  }).map(([id])=>UiTransform.get(id))
  const colorCount = (r,g,b) => coloredUi(r,g,b).length
  const trackingSegments = (r,g,b) => coloredUi(r,g,b).filter(segment=>segment.width===8 && segment.height===8)
  aimCamera(observer,position(16,0))
  const traveled = []
  for (let i=0;i<120;i++) {
    await tick(.1)
    const center = pos(tutorialEye)
    assert(center.x>=8-1e-6 && center.x<=24+1e-6 && center.z>=11.5-1e-6 && center.z<=23+1e-6)
    assert.equal(center.y,10.5)
    traveled.push(center)
    if (i%5===0) for (const d of [{x:1,y:0,z:0},{x:-1,y:0,z:0},{x:0,y:1,z:0},
      {x:0,y:-1,z:0},{x:0,y:0,z:1},{x:0,y:0,z:-1}]) {
      assert.equal(cast(center,add(center,times(d,2.55)),lowerGeometry).length,0,'Flight stays clear of arena meshes')
    }
  }
  assert(traveled.some(p=>p.x<8.01) && traveled.some(p=>p.x>23.99))
  assert(traveled.some(p=>p.z<11.51) && traveled.some(p=>p.z>22.99))
  assertPoint(pos(tutorialEye),firstEyePosition,'Flying eye returns to the origin of its 12 s lap')
  const eyeFront = norm(sub(worldPoint(tutorialEye,{x:0,y:0,z:1}),pos(tutorialEye)))
  assert(dot(eyeFront,norm(sub({x:16,y:1.75,z:6.5},pos(tutorialEye))))>.999,'Lens looks toward the player')
  assert.equal(movement.status().aimProgress,0,'An eye behind the camera earns no progress')
  const segments = coloredUi(75,82,94)
  assert.equal(segments.length,16,'Two unfilled brackets have eight segments each')
  const sightLayout = layouts().find(u=>u.width===96 && Math.abs(u.height-76.8)<1e-5 && u.marginLeft===-48)
  assert(sightLayout && sightLayout.positionLeft===50 && sightLayout.positionTop===50 && Math.abs(sightLayout.marginTop+38.4)<1e-5)
  for (const segment of segments) {
    assert.equal(segment.width,8)
    assert.equal(segment.height,8)
    const y = (segment.positionTop+4-38.4)/1.6
    const oldOffset = 15+9*Math.sqrt(1-(y/24)**2)
    assert(Math.abs(Math.abs(segment.positionLeft+4-48)-1.6*oldOffset)<1e-5,
      'Centers keep the original arc at 160 percent scale')
    assert(segments.some(mirror=>mirror.positionTop===segment.positionTop &&
      Math.abs(segment.positionLeft+mirror.positionLeft+8-96)<1e-5),'Bracket segments are horizontally mirrored')
  }
  assert(!hud().some(label=>keys.includes(label)) && hud().includes('BASIC'))

  async function trackEye(duration) {
    for(let left=duration;left>1e-7;left-=.025) {
      aimCamera(observer,pos(tutorialEye))
      await tick(Math.min(left,.025))
    }
  }
  await trackEye(3)
  assert(Math.abs(movement.status().aimProgress-3/8)<1e-8)
  assert(movement.status().tracking)
  await tick(0)
  const lit = trackingSegments(0,229,255)
  assert.equal(lit.length,6)
  assert(lit.every(segment=>segment.positionTop>38.4),'Both brackets fill from the bottom')
  aimCamera(observer,position(16,0))
  await runFor(.75)
  assert(Math.abs(movement.status().aimProgress-3/8)<1e-8)
  assert(!movement.status().tracking)
  assert.equal(colorCount(19,137,149),6)
  await trackEye(4.975)
  assert(movement.status().aimProgress<1 && !movement.status().flashing)
  await trackEye(.025)
  assert.equal(movement.status().aimProgress,1)
  assert(movement.status().flashing)
  assert(Visible.get(tutorialEye).visible)
  const normalEyeScale = Transform.get(tutorialEye).scale.x
  await runFor(.35)
  assert.equal(trackingSegments(0,230,118).length,16)
  assert(Math.abs(movement.status().opacity-1)<1e-8,'The green flash holds at full brightness for .35 s')
  assert.equal(movement.status().phase,'aim_tracking')
  await runFor(.075)
  assert(Math.abs(movement.status().opacity-.5)<1e-8,'Brackets fade after the flash')
  assert(Math.abs(Transform.get(tutorialEye).scale.x-normalEyeScale/2)<1e-8,'Eye shrinks with the brackets')
  await runFor(.075)
  assert.equal(movement.status().phase,'aim_complete')
  assert(!Visible.get(tutorialEye).visible)
  await tick()
  assert.equal(trackingSegments(0,230,118).length+trackingSegments(75,82,94).length,0,'Brackets disappear after completion')
  assertAirlockClosed()
  console.log('Passed: WASD leads to an unobstructed eye flight, 8 s of cumulative aim, a .35 s flash and a .15 s fade.')

  const shieldLesson = sandbox.testShieldTutorial
  const trainingBeam = named('Boss_Laser_Beam')
  const avatarShield = named('Player_Shield')
  const inputModifier = () => get('InputModifier').get(engine.PlayerEntity).mode.standard
  const stage = () => shieldLesson.status().phase
  const waitStage = async expected => {
    for(let i=0;i<400 && stage()!==expected;i++) await tick()
    assert.equal(stage(),expected)
    return shieldTime
  }
  const { laser: lessonLaser, mortar: lessonMortar, mines: lessonMines } = sandbox.testBossAttacks
  const lessonFlight = lessonMortar.shotInterval + .08
  const muzzle = kind => worldPoint(models[kind], {x:0,y:0,z:{
    laser:1.3196793, mortar:.82075882, mines:.32088935
  }[kind]})
  const hpBeforeLesson = state.playerHp
  const doorEye = {x:16,y:7.5,z:29.7}
  aimCamera(observer,doorEye)
  await waitStage('shield_freeze')
  assert(!playingSound('sfx_boss_laser.mp3'),'The boss laser sound waits for release from freeze')
  assertAirlockClosed()
  assertPoint(pos(bossRoot),doorEye,'The phase-one rig hovers over the gate')
  assert(Visible.get(bossBody).visible && kinds.every(kind=>Visible.get(models[kind]).visible))
  assert.equal(Glb.get(bossBody).visibleMeshesCollisionMask,0)
  assert(kinds.every(kind=>!Visible.get(points[kind]).visible),'The teaching rig has no draft targets')
  assertPoint(pos(trainingBeam),muzzle('laser'),'The telegraph starts at the mounted laser muzzle')
  assert(Visible.get(trainingBeam).visible)
  const frozenBeam = JSON.stringify(Transform.get(trainingBeam))
  const frozenCore = JSON.stringify(Transform.get(shieldParts(3)[0]).rotation)
  await runFor(.5)
  assert.equal(stage(),'shield_freeze')
  assert(inputModifier().disableWalk && inputModifier().disableJog && inputModifier().disableJump)
  assert.equal(state.playerHp,hpBeforeLesson)
  assert.equal(JSON.stringify(Transform.get(trainingBeam)),frozenBeam)
  assert.equal(JSON.stringify(Transform.get(shieldParts(3)[0]).rotation),frozenCore)
  assert(hud().includes('[F]') && hud().includes('ACTIVATE SHIELD'))

  press(2)
  await tick()
  const guidedShieldAt = shieldTime
  assert(playingSound('sfx_shield_on.mp3') && playingSound('sfx_boss_laser.mp3'))
  assert.equal(stage(),'shield_fire')
  assert(!inputModifier().disableWalk && !inputModifier().disableJump)
  assert(Visible.get(avatarShield).visible && Visible.get(named('Tutorial_Shield_Impact')).visible)
  assertPoint(pos(trainingBeam),muzzle('laser'),'The real beam fires from the laser muzzle')
  assert(len(sub(worldPoint(trainingBeam,{x:0,y:0,z:-1}),{x:16,y:1.8,z:6.5}))>1,
    'The beam stops short of the torso on the shield')
  const guidedLaserEnd = await waitStage('shield_result')
  assert(playingSound('sfx_shield_block.mp3'),'A confirmed shield reflection plays the block cue')
  assert(!playingSound('sfx_boss_laser.mp3'),'A long laser clip stops with the beam')
  assert(Math.abs(guidedLaserEnd-guidedShieldAt-lessonLaser.duration)<1e-7)
  assert.equal(shieldLesson.status().blocks,0,'The demonstration does not increment the counter')
  assert.equal(state.playerHp,hpBeforeLesson)
  await tick()
  assert(hud().includes('BLOCKED!'))

  await runFor(3.75)
  assert.equal(stage(),'shield_wait','The next warning waits for shield recovery and the reaction pause')
  const firstCharge = await waitStage('shield_charge')
  assert(Math.abs(firstCharge-guidedShieldAt-6.85)<1e-7,'5.5 s shield cooldown plus 1.35 s pause')
  state.playerHp = 3
  await waitStage('shield_result')
  assert.equal(state.playerHp,1,'A full combat laser remains nonlethal in the lesson')
  assert.equal(shieldLesson.status().blocks,0)
  state.playerHp = hpBeforeLesson

  let previousShieldAt
  for(let block=1;block<=3;block++) {
    await waitStage('shield_wait')
    const chargeStarted = await waitStage('shield_charge')
    if(previousShieldAt!==undefined) assert(Math.abs(chargeStarted-previousShieldAt-6.85)<1e-7)
    aimCamera(observer,muzzle('laser'))
    await runFor(.9)
    press(2)
    previousShieldAt = shieldTime + .025
    const fireAt = await waitStage('shield_fire')
    assert(Math.abs(fireAt-chargeStarted-lessonLaser.telegraph)<1e-8)
    await waitStage('shield_result')
    assert.equal(shieldLesson.status().blocks,block)
    assert.equal(state.playerHp,hpBeforeLesson)
    assertAirlockClosed()
    await tick()
    assert(hud().includes('BLOCKS: '+block+'/3'))
  }

  const ordnance = () => shieldLesson.status().ordnance
  const waitOrdnance = async (kind, stateName) => {
    for(let i=0;i<300 && (ordnance().kind!==kind || ordnance().phase!==stateName);i++) await tick()
    assert.equal(ordnance().kind,kind)
    assert.equal(ordnance().phase,stateName)
    return shieldTime
  }
  const tutorialShell = () => named('Tutorial_Mortar_Projectile')
  const tutorialMine = () => named('Tutorial_Crawler_Mine')
  await waitStage('mortar_practice')
  const guidedLaunch = await waitOrdnance('mortar','live')
  assertPoint(pos(tutorialShell()),muzzle('mortar'),'The first shell launches from the mounted mortar')
  const impactZone = pos(named('Tutorial_Mortar_Marker'))
  assert.equal(Transform.get(named('Tutorial_Mortar_Marker')).scale.x,lessonMortar.blastRadius/2)
  const guidedFreeze = await waitOrdnance('mortar','freeze')
  assert(guidedFreeze-guidedLaunch>=.08 && guidedFreeze-guidedLaunch<.105)
  assert(pos(tutorialShell()).y>muzzle('mortar').y,'The shared arc has risen before the freeze')
  const suspendedShell = JSON.stringify(Transform.get(tutorialShell()))
  await runFor(.3)
  assert.equal(ordnance().phase,'freeze','The mortar waits for movement')
  assert(inputModifier().disableJog)
  assert.equal(JSON.stringify(Transform.get(tutorialShell())),suspendedShell)
  assert(hud().includes('WASD') && hud().includes('LEAVE THE BLAST ZONE'))
  press(4)
  await tick()
  assert.equal(ordnance().phase,'live')
  assert(!inputModifier().disableJog)
  pose(impactZone.x,impactZone.z+lessonMortar.blastRadius+.5)
  await waitOrdnance('mortar','result')
  assert.equal(ordnance().successes,0,'The demonstration does not increment the counter')
  assert.equal(state.playerHp,hpBeforeLesson)
  press(4,engine.RootEntity,0)
  pose(16,6.5)
  await waitOrdnance('mortar','live')
  const hitZone = pos(named('Tutorial_Mortar_Marker'))
  pose(hitZone.x,hitZone.z+lessonMortar.blastRadius-.01)
  await waitOrdnance('mortar','result')
  assert.equal(state.playerHp,hpBeforeLesson-5)
  assert.equal(ordnance().successes,0)
  state.playerHp = hpBeforeLesson

  for(let dodge=1;dodge<=3;dodge++) {
    pose(16,6.5)
    const fired = await waitOrdnance('mortar','live')
    const zone = pos(named('Tutorial_Mortar_Marker'))
    assertPoint(pos(tutorialShell()),muzzle('mortar'),'All practice shots use the real muzzle')
    await runFor(.45)
    pose(zone.x,zone.z+lessonMortar.blastRadius+.5)
    const landed = await waitOrdnance('mortar','result')
    assert(landed-fired>=lessonFlight && landed-fired<lessonFlight+.025,'The live shell uses the combat flight time')
    assert.equal(ordnance().successes,dodge)
    assert.equal(state.playerHp,hpBeforeLesson)
    await tick()
    assert(hud().includes('DODGES: '+dodge+'/3'))
    assertAirlockClosed()
  }

  pose(16,6.5)
  await waitStage('mine_practice')
  const spawnAt = await waitOrdnance('mine','live')
  const start = pos(tutorialMine())
  assertPoint(start,muzzle('mines'),'The mine drops from the mounted launcher')
  await tick()
  assert(Math.abs((start.y-pos(tutorialMine()).y)/.025-lessonMines.dropSpeed)<1e-7)
  await waitOrdnance('mine','freeze')
  assert(Visible.get(tutorialMine()).visible)
  assert(Glb.get(tutorialMine()).src.endsWith('/proj_mine_authored.glb'))
  assert.equal(pos(tutorialMine()).y,.45)
  assert(Math.abs(Math.hypot(pos(tutorialMine()).x-16,pos(tutorialMine()).z-6.5)-2)<1e-7)
  assert(shieldTime-spawnAt>(start.y-.45)/lessonMines.dropSpeed+lessonMines.lockTime)
  const pausedMine = JSON.stringify(pos(tutorialMine()))
  const basicShots = recorded('Player_Basic_Ray').length
  aimCamera(observer,pos(tutorialMine()))
  press(0)
  await runFor(.3)
  assert.equal(recorded('Player_Basic_Ray').length,basicShots,'The mine lesson has no shooting path')
  assert.equal(ordnance().phase,'freeze')
  assert.equal(JSON.stringify(pos(tutorialMine())),pausedMine)
  assert(inputModifier().disableJog && !inputModifier().disableJump)
  assert(hud().includes('SPACE') && hud().includes('JUMP OVER THE MINE'))

  press(8)
  await tick()
  assert.equal(ordnance().phase,'freeze','A jump must actually clear the mine')
  pose(16,6.5,1.55)
  await tick()
  assert.equal(ordnance().phase,'live')
  assert(!inputModifier().disableJog)
  await waitOrdnance('mine','result')
  assert(ordnance().success)
  assert.equal(ordnance().successes,0,'The demonstration does not increment the counter')
  assert.equal(state.playerHp,hpBeforeLesson)
  assert.equal(namedAll('Tutorial_Crawler_Mine').length,0)
  await runFor(4)
  assert.equal(ordnance().phase,'result','The next attempt waits for landing')
  pose(16,6.5)
  await tick()
  const guidedLandedAt = shieldTime
  const firstTutorialMine = await waitOrdnance('mine','live')
  assert(Math.abs(firstTutorialMine-guidedLandedAt-3.5)<1e-7)
  state.playerHp = 3
  await waitOrdnance('mine','result')
  assert.equal(state.playerHp,1)
  assert.equal(ordnance().successes,0,'A mine contact retries the same slot')
  state.playerHp = hpBeforeLesson

  let landedAt
  for(let jump=1;jump<=3;jump++) {
    const spawned = await waitOrdnance('mine','live')
    assertPoint(pos(tutorialMine()),muzzle('mines'),'Each crawler spawns at the launcher')
    if(landedAt!==undefined) assert(Math.abs(spawned-landedAt-3.5)<1e-7)
    // Jump in anticipation of the combat charge, since it moves 1.05 m per tick.
    for(let i=0;i<80 && Math.hypot(pos(tutorialMine()).x-16,pos(tutorialMine()).z-6.5)>8;i++) await tick()
    press(8)
    pose(16,6.5,1.55)
    await waitOrdnance('mine','result')
    assert.equal(ordnance().successes,jump)
    assert.equal(state.playerHp,hpBeforeLesson)
    pose(16,6.5)
    await tick()
    landedAt = shieldTime
    assert(hud().includes('JUMPS: '+jump+'/3'))
    assertAirlockClosed()
  }
  await waitStage('core_exam')
  const exam = () => shieldLesson.status().exam
  const examBarrier = named('Airlock_Exam_Barrier')
  const examAnchor = named('Exam_Core_Anchor')
  const examCrystal = named('Exam_Core')
  const examLabel = named('Exam_Core_Status')
  const examHealthBar = named('Exam_Core_HP_Fill')
  const examPedestal = named('Exam_Core_Pedestal')
  const examFrame = named('Exam_Core_Frame')
  const examMax = 160
  assert.equal(exam().maxHp,examMax)
  assert.equal(exam().hp,examMax)
  assert.equal(Glb.get(bossBody).src,'assets/models/authored/coliseum_eye_authored.glb')
  assertPoint(pos(bossRoot),doorEye,'The same rig stays above the doorway for the exam')
  assert(kinds.every(kind=>Visible.get(models[kind]).visible && !Visible.get(points[kind]).visible))
  assert.equal(Collider.get(examBarrier).collisionMask,2,'The temporary barrier uses only CL_PHYSICS')
  assert(!get('MeshRenderer').getOrNull(examBarrier),'The barrier has no rendered mesh')
  assert.equal(pos(examBarrier).z,32.05)
  assert.equal(Glb.get(examPedestal).src,'assets/models/authored/core_pedestal_authored.glb')
  assert.equal(Glb.get(examFrame).src,'assets/models/authored/core_frame_authored.glb')
  assert.equal(Glb.get(examCrystal).src,'assets/models/authored/core_crystal_authored.glb')
  assert(!namedAll('Exam_Core_Shield').length)
  const underFloorY = pos(examAnchor).y
  assert(underFloorY < -2.3)
  assert([...gates].every(gate=>Visible.get(gate).visible && Glb.get(gate).visibleMeshesCollisionMask===3))
  press(2)
  await tick()
  const examShieldAt = shieldTime
  await runFor(.45)
  assert(pos(examAnchor).y>underFloorY && pos(examAnchor).y<.45)
  assert(pos(gateLower).y<3.37000022 && pos(gateUpper).y>3.56901053)
  await runFor(.6)
  assertPoint(pos(examAnchor),{x:16,y:.45,z:34.15},'Exam core rises to the floor behind the threshold')
  for(const gate of gates) {
    assert(!Visible.get(gate).visible)
    assert.equal(Glb.get(gate).visibleMeshesCollisionMask,0)
  }
  const threshold = new Set([...gates,lowerArena,examBarrier])
  for(const x of [12,16,20]) for(const y of [1.2,2.9,5.5]) {
    const contacts = cast({x,y,z:30},{x,y,z:33.5},threshold)
    assert(contacts.some(hit=>hit.entityId===examBarrier),'The barrier spans the doorway, including behind its jambs')
  }
  assert(hud().includes('EXAM — DESTROY THE CORE'))
  assert(hud().some(text=>text.startsWith('Core 160 / 160 HP')))
  assert.equal(Text.get(examLabel).text,'160 / 160 HP')
  assert.equal(Transform.get(examHealthBar).scale.x,1.8)

  pose(16,10)
  const shotOrigin = pos(engine.CameraEntity)
  const examShot = async point => {
    cursor.createOrReplace(engine.RootEntity,{worldRayDirection:norm(sub(point,shotOrigin))})
    press(0)
    await tick()
    await tick()
  }
  const shotsBeforeExam = recorded('Player_Basic_Ray').length
  await examShot(worldPoint(examCrystal))
  assert.equal(last('Player_Basic_Ray').first,examBarrier,'The simulator returns the physics contact in the weapon ray')
  assert.equal(exam().hp,examMax-20,'The real basic shot skips the barrier and damages the exam core')
  assert.equal(Text.get(examLabel).text,(examMax-20)+' / '+examMax+' HP')
  assert(Math.abs(Transform.get(examHealthBar).scale.x-1.8*(examMax-20)/examMax)<1e-7)
  assert(Transform.get(examCrystal).scale.x>1,'The core reacts with the shared hit pulse')
  const hitMarker = () => layouts().find(ui=>ui.width===24 && ui.height===24 && ui.positionLeft===50 &&
    ui.positionTop===50 && ui.marginLeft===-12)
  await tick(0)
  assert(hitMarker(),'A registered core hit lights the marker')
  await runFor(.125)
  await tick(0)
  assert(!hitMarker(),'The marker disappears after .12 seconds')
  assert.deepEqual(Object.values(state.coreHp),[156,156,156])

  const waitExam = async predicate => {
    for(let i=0;i<480;i++) {
      assert.equal(stage(),'core_exam')
      assert(!shieldLesson.frozen(),'Exam attacks run in real time')
      if(predicate()) return shieldTime
      await tick()
    }
    assert.fail('Expected exam attack state')
  }
  const examCharge = await waitExam(()=>exam().attack==='Laser' && exam().charging)
  assert(Math.abs(examCharge-examShieldAt-6.85)<1e-7,'Exam laser waits for cooldown and 1.35 s of reaction time')
  state.playerHp = 3
  await waitExam(()=>exam().attack==='Laser' && !exam().charging)
  assertPoint(pos(trainingBeam),muzzle('laser'),'Exam laser uses the mounted muzzle')
  const redEdges = () => layouts().filter(ui=>ui.borderTopWidth===4 && ui.borderTopColor?.r===1 &&
    Math.abs(ui.borderTopColor.g-59/255)<1e-6)
  await runFor(.075)
  assert(redEdges().some(ui=>ui.borderTopColor.a>.16 && ui.borderTopColor.a<=.26+1e-6 && ui.pointerFilter===0),
    'A hit flashes the click-through scarlet screen edge')
  await runFor(.375)
  assert(redEdges().length===4 && Math.max(...redEdges().map(ui=>ui.borderTopColor.a))<=.16+1e-6,
    'Below 30 HP the damage flash fades to the critical pulse')
  const examLaserEnd = await waitExam(()=>!exam().attack)
  assert.equal(state.playerHp,1,'Exam laser is nonlethal')
  assert.deepEqual(combatValues(),emptyCombat,'The exam contributes neither time nor damage nor shots')
  const examMortarAt = await waitExam(()=>exam().attack==='Mortar')
  assert(Math.abs(examMortarAt-examLaserEnd-2)<1e-7)
  assertPoint(pos(tutorialShell()),muzzle('mortar'),'Exam mortar uses the mounted muzzle')
  assert.equal(Transform.get(named('Tutorial_Mortar_Marker')).scale.x,lessonMortar.blastRadius/2)
  const examMortarEnd = await waitExam(()=>!exam().attack)
  assert(examMortarEnd-examMortarAt>=lessonFlight && examMortarEnd-examMortarAt<lessonFlight+.025)
  assert.equal(state.playerHp,1,'Exam mortar stays nonlethal')
  const examMineAt = await waitExam(()=>exam().attack==='Mine')
  assert(Math.abs(examMineAt-examMortarEnd-2)<1e-7)
  assertPoint(pos(tutorialMine()),muzzle('mines'),'Exam mine drops from the launcher')
  const examMineEnd = await waitExam(()=>!exam().attack)
  assert.equal(namedAll('Tutorial_Crawler_Mine').length,0)
  assert.equal(state.playerHp,1,'Exam mine stays nonlethal')
  const repeatCharge = await waitExam(()=>exam().attack==='Laser' && exam().charging)
  assert(Math.abs(repeatCharge-examMineEnd-2)<1e-7,'The cycle returns to laser after the mine clears')

  for(let hits=2;hits<=7;hits++) {
    await examShot(worldPoint(examCrystal))
    assert.equal(exam().hp,examMax-20*hits)
    await runFor(.45)
  }
  assert.equal(recorded('Player_Basic_Ray').length-shotsBeforeExam,7)
  assert.equal(Text.get(examLabel).text,'20 / 160 HP')
  assert(hud().some(text=>text.startsWith('Core 20 / 160 HP')))
  assert.equal(Collider.get(examBarrier).collisionMask,2,'The exit stays locked at 20 HP')
  await waitExam(()=>exam().attack==='Laser' && !exam().charging)
  assert(Visible.get(trainingBeam).visible)
  const hpBeforeExamKill = state.playerHp
  assert.equal(hpBeforeExamKill,1,'The player is still wounded by the exam before destroying the core')
  await examShot(worldPoint(examCrystal))
  const healStartedAt = shieldTime
  assert.equal(recorded('Player_Basic_Ray').length-shotsBeforeExam,8)
  assert.equal(stage(),'shield_overload','The eighth 20 HP hit destroys the 160 HP core')
  assert.equal(state.playerHp,100,'The player is fully healed when the exam ends')
  for (const asset of ['sfx_shoot.mp3','sfx_explosion.mp3','sfx_heal.mp3']) assert(playingSound(asset),asset)
  checkMusic('tutorial')
  assert(healing().healFeedbackTimer>0 && healing().healFeedbackTimer<=1.1)
  assert.equal(healing().lastHealedAmount,100-hpBeforeExamKill)
  assert.equal(namedAll('Airlock_Exam_Barrier').length,0)
  for(const name of ['Exam_Core','Exam_Core_Anchor','Exam_Core_Pedestal','Exam_Core_Frame',
    'Exam_Core_Status','Exam_Core_HP_Background','Exam_Core_HP_Fill']) assert(!namedAll(name).length,name)
  assert(!Visible.get(trainingBeam).visible && !Ray.getOrNull(named('Boss_Laser_Fire_Ray')))
  assert(!cast({x:16,y:1.5,z:30},{x:16,y:1.5,z:34},threshold).length,
    'Destroying the core immediately clears the doorway')
  assert.deepEqual(Object.values(state.coreHp),[156,156,156])
  await tick()
  assert.equal(stage(),'shield_overload')
  assert(hud().includes('100 / 100 HP'),'The HUD shows full health before the boss departs')
  const healLabel = () => {
    const entity = [...engine.getEntitiesWith(UiText)].find(([,data])=>data.value==='+99 HP')
    return entity && UiTransform.get(entity[0])
  }
  const healVignette = () => [...engine.getEntitiesWith(UiTransform)].map(([,ui])=>ui)
    .filter(ui=>ui.borderTopWidth===4 && ui.borderTopColor?.r===0 && ui.borderTopColor.g>.9)
  await runFor(.1)
  const firstLabel = {...healLabel()}
  const edges = healVignette()
  assert.equal(edges.length,4)
  const peakAlpha = Math.max(...edges.map(ui=>ui.borderTopColor.a))
  assert(peakAlpha>.23 && peakAlpha<=.24+1e-7,'The green frame reaches at most .24 alpha')
  assert(edges.every(ui=>ui.pointerFilter===0),'The vignette passes all pointer input through')
  assert(coloredUi(0,230,118).some(ui=>ui.width===100 && ui.positionBottom===0 && ui.positionTop===0),
    'The panoramic health fill turns green')
  pose(16,35)
  await runFor(.3)
  assert(healLabel().positionTop<firstLabel.positionTop && healLabel().opacity<firstLabel.opacity,
    'The heal label rises and fades')
  assert(Math.max(...healVignette().map(ui=>ui.borderTopColor.a))<peakAlpha,'The green frame fades')
  await runFor(1.2-(shieldTime-healStartedAt))
  assert.equal(healing().healFeedbackTimer,0)
  assert.equal(healing().lastHealedAmount,0)
  assert(!healLabel() && !healVignette().length)
  fight.healPlayer(100)
  await tick()
  assert.equal(healing().healFeedbackTimer,0,'Restoring already-full HP starts no feedback')
  assert(!hud().includes('+0 HP') && !healVignette().length)
  await waitStage('shield_departure')
  await waitStage('shield_complete')
  checkMusic('phase_1')
  assert.deepEqual(combatValues(),emptyCombat,'Tracking starts at phase one with an empty ledger')
  assert.deepEqual(vec(pos(bossRoot)),home,'The boss reaches the hall even after the player crosses the threshold')
  assert.deepEqual(vec(Transform.get(bossRoot).scale),[1,1,1])
  assert(Visible.get(bossBody).visible)
  assert.equal(Glb.get(bossBody).src,bossAsset,'The hall uses the phase-one hull')
  assert.deepEqual(Object.values(state.coreHp),[156,156,156])
  await tick()
  assert(hud().includes('BOSS SHIELD: DESTROY CORES (0/3)'))
  assert(!weaponBar(),'Weapon selection bar is hidden during phase one')
  assert.equal(state.playerHp,100,'Phase one starts with the restored health')
  console.log('Passed: the core exam uses three shared attacks, clears the threshold and restores the wounded player to 100 HP before the hall handoff.')
  await checkHallDraft()
  await capture('laser',kinds)
  assertMineGuideHidden()
  await activeAttacks(['Mortar','Mines'])
  const laserWallFrom=position(25,18)
  const laserWallAim=position(36,18,2.1)
  const laserAim={...worldPoint(targets[3]),y:2.1}
  const laserShell=named('Core_3_SE_Shield_Mesh')
  function radialShot(shell, target, blocked, y, radius=4.25, wallCheck=true, exposed=targets[3]) {
    const yaw=2*Math.atan2(Transform.get(shell).rotation.y,Transform.get(shell).rotation.w)
    for(const distance of [radius,radius*.90,radius*1.2]) for(const angle of Array.from({length:36},(_,i)=>yaw+(i%2===0?1:-1)*Math.ceil(i/2)*Math.PI/18+(blocked?Math.PI/3:0))) {
      const from=position(target.x+distance*Math.sin(angle),target.z+distance*Math.cos(angle),y)
      const intersection=cast(from,target,new Set([shell]))[0]
      if(Boolean(intersection)!==blocked) continue
      if(wallCheck) {
        const expected=blocked ? shell : exposed
        if(![-.025,0,.025].every(offset=>cast(
          position(target.x+distance*Math.sin(angle+offset),target.z+distance*Math.cos(angle+offset),y),target
        )[0]?.entityId===expected)) continue
      }
      return from
    }
    throw Error('No '+(blocked?'closed':'open')+' approach to '+Name.get(shell).value)
  }
  function aimThroughSe() {
    const from = radialShot(laserShell,laserAim,false,2.1)
    aimCamera(from,laserAim)
    return from
  }
  const eastPedestal = named(coreNames[3]+'_Pedestal')
  const pedestalAim = { ...laserAim, y: .95 }
  function aimThroughWindowAtPedestal() {
    const yaw = 2 * Math.atan2(Transform.get(laserShell).rotation.y, Transform.get(laserShell).rotation.w)
    for (let i=0; i<36; i++) {
      const angle = yaw + i * Math.PI / 18
      const from = position(pedestalAim.x + 4.25 * Math.sin(angle), pedestalAim.z + 4.25 * Math.cos(angle), 2.1)
      if (cast(from,pedestalAim)[0]?.entityId !== eastPedestal) continue
      aimCamera(from,pedestalAim)
      return from
    }
    throw Error('No unobstructed window to the east pedestal')
  }
  function checkLaserContact(candidates) {
    const ray=last('Player_Laser_Ray')
    trace(ray,candidates)
    assert(Visible.get(laserBeam).visible)
    assert(Visible.get(laserContact).visible)
    const contactPoint = sandbox.testCores.isCorePart(ray.first)
      ? sandbox.testCores.trace(position(ray.origin[0], ray.origin[2], ray.origin[1]),
        position(ray.end[0], ray.end[2], ray.end[1]), 'laser').position : ray.point
    assertPoint(pos(laserContact),contactPoint,'The sphere is at the first collision')
    const [x,y,z]=ray.origin
    assertPoint(worldPoint(laserBeam,{x:0,y:-.5,z:0}),{x,y,z},'Cylinder starts at the eye position')
    assertPoint(worldPoint(laserBeam,{x:0,y:.5,z:0}),contactPoint,'Cylinder ends at the contact')
    assert.equal(Transform.get(laserBeam).scale.x,.12)
    assert.equal(Transform.get(laserContact).scale.x,.22)
    return ray
  }

  await shieldAt(0,8)
  aimCamera(radialShot(laserShell,laserAim,true,2.1),laserAim)
  cursor.createOrReplace(engine.RootEntity,{worldRayDirection:{x:0,y:1,z:0}})
  press(0)
  await tick()
  await runFor(.5)
  const blocked=checkLaserContact([...armor(3)])
  assert.equal(state.coreHp[3],mainCoreHp,'A shield plate absorbs the beam')
  assert.equal(get('GltfNodeModifiers').get(blocked.first).modifiers[0].material.material.pbr.emissiveIntensity,3,'The plate flashes on a damage tick')

  press(0)
  aimCamera(laserWallFrom,laserWallAim)
  await tick()
  await tick()
  const wall=checkLaserContact([named('Arena_Static')])
  assert.notDeepEqual(wall.point,blocked.point,'The active stream tracks a camera turn')
  aimCamera(laserWallFrom,{...laserWallFrom,y:38})
  await runFor(2.95)
  const ceiling=checkLaserContact([lowerArena]) // 3.50 s after activation.
  assert(Math.abs(ceiling.point.y-27.24505)<.001,'The laser terminates on the roof underside')
  await runFor(.499)
  assert(Visible.get(laserBeam).visible)
  await tick(.001)
  assertLaserHidden() // 4.00 s after activation, even with the click at 0.50 s.
  assert.equal(state.coreHp[3],mainCoreHp)
  assert.equal(named('Player_Laser_Ray'),laserRay)
  assert.equal(named('Player_Laser_Beam'),laserBeam)
  assert.equal(named('Player_Laser_Contact'),laserContact)

  press(0)
  await tick(.025)
  assertLaserHidden()
  await runFor(1.473)
  press(0)
  await tick(.001)
  assertLaserHidden() // Still on cooldown at 5.499 s.
  aimThroughSe()
  press(0)
  await tick(.001)
  assert(Ray.getOrNull(laserRay),'Laser restarts at 5.50 s')
  noRendererReply = /^Player_Laser_Ray$/
  const closeHp = state.coreHp[3]
  for (let i=0; i<25; i++) {
    assert(len(sub(aimThroughWindowAtPedestal(),pedestalAim)) < 5, 'Pedestal shot is within 5 m')
    await tick(.025)
  }
  assert(state.coreHp[3] < closeHp, 'The laser damages the pedestal through the open window without any RaycastResult')
  assert(runtimeLog.some(line=>line.startsWith('[Cores:hit] PASSED') && line.includes(', laser, pedestal,')))
  assert.equal(Text.get(named(coreNames[3]+'_Status')).text, state.coreHp[3]+' / '+mainCoreHp+' HP')
  assert(Math.abs(Transform.get(named(coreNames[3]+'_HP_Fill')).scale.x - 1.8 * state.coreHp[3]/mainCoreHp) < 1e-6)
  noRendererReply = /$^/

  // Back out between bursts so the boss cannot interrupt the damage-cadence check.
  for (let burst=0;burst<13 && state.coreHp[3]>0;burst++) {
    const before=state.coreHp[3]
    for (let step=1;step<=36 && state.coreHp[3]>0;step++) {
      const lastHp=state.coreHp[3]
      aimThroughSe()
      await tick(.025)
      assert.equal(state.phase,'ACTIVE')
      const change=lastHp-state.coreHp[3]
      assert(change>=0 && change<=3.5,'A frame applies at most one 3.5 HP tick')
    }
    assert(state.coreHp[3]<before,'Tracking the authored openings deals damage')
    if (state.coreHp[3]===0) break
    aimCamera(laserWallFrom,laserWallAim)
    await tick(.025)
    await runFor(5.5-.9-.025-(burst===0 ? .625 : 0),.1)
    assertLaserHidden()
    aimThroughSe()
    press(0)
    await tick()
    assert(Ray.getOrNull(laserRay))
  }
  assertLaserHidden()
  console.log('Passed: the 4 s stream tracks aim, clips and flashes on armor, cools for 1.5 s, and deals 3.5 damage per slit hit.')
  finishCore(3,'laser')
  await tick()
  await capture('mortar',['mortar','mines'])
  assertMineGuideHidden()
  await activeAttacks(['Laser','Mines'])
  const mortarFrom=position(northX,northZ-15)
  const north=position(northX,northZ,.45)
  const northShield=named('Core_1_North_Shield_Mesh')
  const zone=named('Player_Mortar_Aim_Zone')
  const aimDots=namedAll('Player_Mortar_Aim_Dot')
  const aimRays=namedAll('Player_Mortar_Sweep')
  assert.equal(aimDots.length,12)
  assert.equal(aimRays.length,24)
  assert.equal(Transform.get(zone).scale.x,4.8)
  assert.equal(Transform.get(zone).scale.z,4.8)
  for (const entity of [zone,...aimDots]) assert(!Collider.getOrNull(entity))

  function assertMortarPreview(visible) {
    assert.equal(Visible.get(zone).visible,visible)
    assert.deepEqual(namedAll('Player_Mortar_Aim_Dot'),aimDots)
    assert.deepEqual(namedAll('Player_Mortar_Sweep'),aimRays)
    for (const entity of aimDots) assert.equal(Visible.get(entity).visible,visible)
    if (!visible) assert(!rayShots().some(([id])=>aimRays.includes(id)))
  }
  function aimCamera(from,to,camera=from) {
    pose(from.x,from.z,from.y-1.65)
    const heading=sub(to,camera)
    const yaw=Math.atan2(heading.x,heading.z)/2
    const pitch=-Math.atan2(heading.y,Math.hypot(heading.x,heading.z))/2
    const transform=Transform.getMutable(engine.CameraEntity)
    transform.position=camera
    transform.rotation={
      x:Math.sin(pitch)*Math.cos(yaw), y:Math.cos(pitch)*Math.sin(yaw),
      z:-Math.sin(pitch)*Math.sin(yaw), w:Math.cos(pitch)*Math.cos(yaw)
    }
  }
  function assertPoint(actual,expected,description) {
    assert(len(sub(actual,expected))<1e-5,description+' '+JSON.stringify({actual,expected}))
  }
  const releaseMortar=()=>press(0,engine.RootEntity,0)
  async function holdMortar(from,to,camera) {
    aimCamera(from,to,camera)
    press(0)
    await tick()
    await tick()
    assertMortarPreview(true)
  }
  async function checkMortarImpact(expected, beforeImpact) {
    releaseMortar()
    await tick()
    assertMortarPreview(false)
    const projectiles=namedAll('Player_Mortar_Projectile')
    assert.equal(projectiles.length,1)
    const [projectile]=projectiles
    const flight=[pos(projectile)]
    if (beforeImpact) await beforeImpact()
    for (let i=0;i<50 && !namedAll('Player_Mortar_Blast').length;i++) {
      await tick()
      if (Transform.getOrNull(projectile)) flight.push(pos(projectile))
    }
    assert.equal(namedAll('Player_Mortar_Projectile').length,0)
    assertPoint(pos(named('Player_Mortar_Blast')),expected,'Impact agrees with the displayed center')
    await tick()
    return flight
  }

  await waitShot(1.01)
  const rangeFrom=position(34,55)
  await holdMortar(rangeFrom,position(34,56,.45))
  assert.equal(namedAll('Player_Mortar_Projectile').length,0,'Holding LMB only aims')
  assertPoint(pos(zone),position(34,61,.45),'Steep aim clamps to 6 m')
  const shortArc=aimDots.map(id=>vec(pos(id)))
  aimCamera(rangeFrom,position(34,92,2.2))
  await tick()
  await tick()
  assertMortarPreview(true)
  const [rangeX,rangeY,rangeZ]=recorded('Player_Mortar_Sweep').at(-1).end
  assertPoint({x:rangeX,y:rangeY,z:rangeZ},position(34,91,.45),'Aim above the horizon clamps to 36 m before collisions')
  assert.notDeepEqual(aimDots.map(id=>vec(pos(id))),shortArc)
  aimCamera(rangeFrom,position(34,74,.45))
  await tick()
  await tick()
  assertPoint(pos(zone),position(34,74,.45),'Downward look projects to the floor')
  const floorTarget=pos(zone)
  aimCamera(rangeFrom,position(34,67,.45))
  await checkMortarImpact(floorTarget)

  await waitShot(1.01)
  await holdMortar(position(32,69),position(42.5,69,.45))
  const wallTarget=pos(zone)
  assert(wallTarget.x>39 && wallTarget.x<45,'Marker on the authored east wall '+JSON.stringify(wallTarget))
  const wallNormal=norm(sub(worldPoint(zone,{x:0,y:1,z:0}),worldPoint(zone)))
  assert(wallTarget.y>.45 && Math.abs(len(wallNormal)-1)<1e-6,'Marker is on the authored wall surface')
  await checkMortarImpact(wallTarget)
  console.log('Passed: mortar preview updates with pitch and matches floor and wall impacts within 0.00001 m.')

  async function mortarShot(from, hitEntity, destination=north, extraAim, camera=from) {
    await waitShot(1.01)
    const sideHit=cast(from,position(destination.x,destination.z,from.y),new Set([northShield]))[0]
    assert(sideHit,'The authored cup blocks a straight shot')
    const before=recorded('Player_Mortar_Sweep').length
    await holdMortar(from,destination,camera)
    const probes=recorded('Player_Mortar_Sweep').slice(before)
    const contact=probes.find(record=>record.first!==undefined)
    trace(contact,[hitEntity])
    const preview=pos(zone)
    const analytic = sandbox.testCores.trace(
      {x:contact.origin[0], y:contact.origin[1], z:contact.origin[2]},
      {x:contact.end[0], y:contact.end[1], z:contact.end[2]}, 'mortar')
    if (analytic) assertPoint(preview,analytic.position,'Preview is at the analytic core contact')
    const flight=await checkMortarImpact(preview,extraAim)
    assert(Math.max(...flight.map(point=>point.y))>20,'The mortar arcs over the shell')
  }
  const roofTarget=position(northX,northZ-2,.45)
  await mortarShot(mortarFrom,northShield,roofTarget)
  assert.equal(state.coreHp[1],mainCoreHp,'The armored rim blocks an off-centre impact')
  await waitShot(1.01)
  noRendererReply = /^Player_Mortar_(Sweep|Splash)$/
  aimCamera(mortarFrom,north)
  press(0)
  await runFor(.2)
  assertMortarPreview(true)
  const lid = pos(zone)
  assert(Math.abs(lid.y - 2.60) < 1e-5, 'The mortar reaches the top cap of the core cylinder')
  await checkMortarImpact(lid)
  noRendererReply = /$^/
  assert.equal(state.coreHp[1],mainCoreHp-40,'A mortar through the open roof damages the core lid without renderer replies')
  assert.equal(Text.get(named(coreNames[1]+'_Status')).text,(mainCoreHp-40)+' / '+mainCoreHp+' HP')
  assert(runtimeLog.some(line=>line.startsWith('[Cores:hit] PASSED') && line.includes(', mortar, frame,')))
  const nearFrom=position(northX,northZ-16)
  const offsetCamera=position(northX+.65,northZ-16,2.9)
  await mortarShot(nearFrom,targets[1],north,undefined,offsetCamera)
  assert.equal(state.coreHp[1],mainCoreHp-80)
  for (let shot=3; shot<Math.ceil(mainCoreHp/40); shot++) {
    await mortarShot(mortarFrom,targets[1],north)
    assert.equal(state.coreHp[1],mainCoreHp-40*shot)
  }
  await mortarShot(mortarFrom,targets[1],north,async () => {
    await holdMortar(mortarFrom,north)
  })
  assert(mortarPeak>21.9)
  assertMortarPreview(false)
  releaseMortar()
  await tick()
  assert.equal(namedAll('Player_Mortar_Projectile').length,0,'Losing the mortar cancels the held click')
  console.log('Passed: mortar clears the authored cup, hits through its open top and ricochets on its rim.')
  finishCore(1,'mortar')

  await capture('mines',['mines'])
  await activeAttacks(['Laser','Mortar'])
  const [mineX,mineZ]=xz[2]
  const mineAim=position(mineX,mineZ,.45)
  const practiceFrom=position(33,70)
  const practiceAim=position(33,85,.45)

  async function aimMine(from,to) {
    aimCamera(from,to)
    await tick()
    await tick()
  }
  async function fireMine(from,to) {
    await aimMine(from,to)
    press(0)
    await tick()
  }
  async function finishMine(projectile) {
    for(let i=0;i<85 && mineProjectiles().includes(projectile);i++) await tick()
    assert(!mineProjectiles().includes(projectile),'Mine reaches a collision or maximum range')
  }

  await waitShot(.71)
  await aimMine(practiceFrom,practiceAim)
  assert.equal(visibleMineGuide().length,8)
  assert.equal(Ray.get(mineGuideRay).maxDistance,12)
  const guideRays=recorded('Player_Mine_Guide_Ray')
  assert(guideRays.length>0)
  assert(Math.abs(guideRays.at(-1).origin[1]-.70)<1e-6)
  for (const [i,id] of mineGuideMarkers.entries()) {
    assertPoint(pos(id),position(33,70+(i+.5)*1.5,.57),'Evenly spaced markers above the floor')
  }
  const staleCursor=norm(sub(position(16,70),practiceFrom))
  cursor.createOrReplace(engine.RootEntity,{worldRayDirection:staleCursor})
  press(0)
  await tick()
  const [practiceMine]=mineProjectiles()
  const spawn=pos(practiceMine)
  assertPoint(spawn,position(33,70.85,.45),'Mine spawns directly on the floor in the camera direction')
  await runFor(.2)
  assertPoint(pos(practiceMine),spawn,'Mine stays at its spawn position at 0.20 s')
  assert(Transform.get(practiceMine).scale.x>1.2,'Wind-up pulse is visible')
  assert.equal(Transform.get(practiceMine).scale.y,Transform.get(practiceMine).scale.x,'The wind-up preserves proportions')
  verifyAssetSources()
  assert.equal(namedAll('Player_Mine_Blast').length,0)

  await aimMine(practiceFrom,position(47,70,.45))
  const guideWall=last('Player_Mine_Guide_Ray')
  trace(guideWall,[named('Arena_Static')])
  assert(visibleMineGuide().length>0 && visibleMineGuide().length<8,'The guide is truncated by a floor obstacle')
  for (const id of visibleMineGuide()) {
    const marker=Transform.get(id)
    assert(Math.abs(marker.position.z-70)<1e-6,'The guide follows the turned camera')
    assert(marker.position.x+marker.scale.z/2<=guideWall.point.x+1e-6,'The guide ends before the wall')
  }
  await runFor(.15)
  assertPoint(pos(practiceMine),spawn,'The mine remains stationary through 0.40 s')
  assert.equal(namedAll('Player_Mine_Blast').length,0)
  await tick(.025)
  assertPoint(pos(practiceMine),position(spawn.x,spawn.z+.75,.45),'The first moving frame is at 30 m/s along the original heading')
  assert.equal(Transform.get(practiceMine).scale.x,1)
  press(0)
  await tick()
  assert.deepEqual(mineProjectiles(),[practiceMine],'Mine cooldown blocks a second click')
  await finishMine(practiceMine)

  await waitShot(.71)
  const besideWall=position(39.1,85)
  aimCamera(besideWall,position(48,85,.45))
  press(0)
  await tick()
  await tick()
  const [wallMine]=mineProjectiles()
  assert(pos(wallMine).x>=besideWall.x && pos(wallMine).x<39.6,'The mine spawns on the near side of the authored wall')
  await runFor(.40)
  assert(mineProjectiles().includes(wallMine),'A blocked mine still finishes wind-up')
  await tick()
  assert(!mineProjectiles().includes(wallMine))
  trace(last('Player_Mines_Sweep'),[named('Arena_Static')])

  console.log('Passed: mine pulses at 0.20 s, starts at 0.40 s, keeps its camera heading, and uses an 8-marker guide clipped by walls.')

  const mineShell=named('Core_2_SW_Shield_Mesh')
  const minePedestal=named('Core_2_SW_Pedestal')
  const mineYaw = 2 * Math.atan2(Transform.get(mineShell).rotation.y, Transform.get(mineShell).rotation.w)
  function splashAt(distance, angle) {
    const at = position(mineX + distance * Math.sin(angle), mineZ + distance * Math.cos(angle), .70)
    return sandbox.testCores.blast('mines', at, at, 1.2)
  }
  assert.equal(splashAt(2.20,mineYaw)?.entity, minePedestal, 'Splash reaches the foot through a low window')
  assert.equal(splashAt(2.20,mineYaw + Math.PI / 3)?.entity, mineShell, 'A closed sector blocks the same splash')
  assert.equal(splashAt(2.26,mineYaw), undefined, 'Distance is limited to 1.2 m from the cylinder')

  async function mineShot(blocked) {
    await waitShot(.71)
    const coreBase=position(mineX,mineZ,.70)
    const yaw = 2*Math.atan2(Transform.get(mineShell).rotation.y,Transform.get(mineShell).rotation.w)
    // Lead the opening through the wind-up and the short flight.
    const angle = yaw + (blocked ? 82 : 24)*Math.PI/180
    const approach=position(mineX+4*Math.sin(angle),mineZ+4*Math.cos(angle),coreBase.y)
    await fireMine({...approach,y:2.1},mineAim)
    for (let i=0; i<8 && !mineProjectiles().length; i++) await tick()
    const projectiles=mineProjectiles()
    assert.equal(projectiles.length,1)
    await finishMine(projectiles[0])
  }
  await mineShot(true)
  assert.equal(state.coreHp[2],mainCoreHp)
  for(let n=1;n<=Math.ceil(mainCoreHp/30);n++) {
    if (n === 1) noRendererReply = /^Player_Mine/
    await mineShot(false)
    noRendererReply = /$^/
    assert.equal(state.coreHp[2],Math.max(0,mainCoreHp-30*n))
  }
  assertMineGuideHidden()
  assert.equal(mineProjectiles().length,0)
  finishCore(2,'mines')
  emulateCoreCollider=false
  for(const weapon of ['laser','mines','mortar']) {
    assert(runtimeLog.some(line=>line.startsWith('[Combat:fire] '+weapon+' Origin: ') && line.includes(' Direction: ')))
    assert(runtimeLog.some(line=>line.startsWith('[Cores:hit] BLOCKED') && line.includes(', '+weapon+', shield,')))
    assert(runtimeLog.some(line=>line.startsWith('[Cores:hit] PASSED') && (line.includes(', '+weapon+', frame,') || line.includes(', '+weapon+', pedestal,')) && /Damage: [1-9]/.test(line)))
  }
  await tick()
  assert.deepEqual(available(),[])
  assert(hud().some(text=>text.startsWith('BOSS 300')))
  const bossFill = () => coloredUi(255,193,7).find(ui=>ui.height===100 && UiTransform.get(ui.parent).width===420)
  assert.equal(bossFill().width,100,'The exposed boss starts with a full HUD health bar')
  const bodyAim=worldPoint(bossBody)
  const hurtbox=named('Boss_Hurtbox')
  assert.equal(Transform.get(hurtbox).parent,bossRoot)
  assert.equal(Transform.get(hurtbox).scale.x,3.6)
  assert.equal(Collider.get(hurtbox).mesh.$case,'sphere')
  assert.equal(Collider.get(hurtbox).collisionMask,1)
  for(const id of [1,2,3]) for (const shield of shieldParts(id)) {
    assert.equal(Glb.get(shield).visibleMeshesCollisionMask,0)
  }
  assert(!namedAll('Airlock_Exam_Barrier').length)
  assert(kinds.every(kind=>Glb.get(models[kind]).visibleMeshesCollisionMask===1))
  const finalStance=designAim([bossBody,hurtbox],bodyAim)
  const behindWall={x:10,y:2.1,z:10}
  assert(cast(behindWall,bodyAim,lowerGeometry).length,'The partition obstructs the test ray')
  basicContacts=()=>[]
  await fire(behindWall,bodyAim)
  assert.equal(state.bossHp,300,'The geometric fallback is blocked by the wall even without a renderer hit')
  basicContacts=undefined
  const beforeBossShots = combatValues()
  for(let n=1;n<=15;n++) {
    await waitShot()
    if(n===15 && state.playerHp>60) applyPlayerDamage(state.playerHp-60)
    if (n===1) {
      basicContacts=(from,to)=>cast(from,to,new Set([hurtbox]))
      await fire(finalStance,bodyAim)
      trace(last('Player_Basic_Ray'),[hurtbox])
    } else if (n===2) {
      const mountAim=await settledDraftAim([models.laser],worldPoint(models.laser))
      await fire(mountAim.from,mountAim.target)
      trace(last('Player_Basic_Ray'),[models.laser])
    } else if (n===3 || n===4) {
      const offsetAvatar=add(finalStance,{x:6,y:0,z:0})
      basicContacts=()=>[]
      if(n===4) noRendererReply=/^Player_Basic_Ray$/
      await fire(offsetAvatar,bodyAim,finalStance)
      assertPoint(Object.fromEntries(['x','y','z'].map((axis,i)=>[axis,last('Player_Basic_Ray').origin[i]])),
        finalStance,'The shot originates at the offset camera')
      assert.equal(last('Player_Basic_Ray').first,undefined)
    } else {
      await fire(finalStance,bodyAim)
    }
    basicContacts=undefined
    noRendererReply=/$^/
    assert(last('Player_Basic_Ray').length>=90)
    assert.equal(state.bossHp,300-20*n,'Every unblocked shot damages the exposed boss exactly once')
    assert(Math.abs(bossFill().width-state.bossHp/3)<1e-4,'The yellow bar shows remaining boss HP')
  }
  assert(!Collider.getOrNull(hurtbox),'Victory removes the phase-one pointer hurtbox')
  assert.equal(state.phase,'VICTORY')
  assert.equal(combat.status().shotsFired-beforeBossShots.shotsFired,15)
  assert.equal(combat.status().shotsHit-beforeBossShots.shotsHit,15)
  const victoryHp = state.playerHp
  assert(victoryHp>0&&victoryHp<=60)
  const takeoff = {newRelativePosition:{x:16,y:46,z:48},cameraTarget:{x:16,y:47.5,z:64},avatarTarget:{x:16,y:47.5,z:64}}
  const upperArena = named('Phase2_Coliseum')
  const arenaLoading = get('GltfContainerLoadingState')
  const beforeVictoryTransfer = teleports.length
  arenaLoading.createOrReplace(upperArena,{currentState:4})
  await tick(1.6)
  assert.equal(teleports.length,beforeVictoryTransfer,'Victory stays on screen for a short pause')
  assert(hud().includes('VICTORY'))
  arenaLoading.createOrReplace(upperArena,{currentState:1})
  await tick(.25)
  assert.equal(teleports.length,beforeVictoryTransfer,'An unloaded arena delays the transfer')
  assert.equal(rayShots().length,0)
  assertMortarPreview(false)
  assertLaserHidden()
  assertMineGuideHidden()
  assert.equal(mineProjectiles().length,0)
  for(const name of ['Boss_Mortar_Projectile','Boss_Mortar_Marker','Boss_Crawler_Mine','Boss_Mine_Lock']) {
    assert.equal(namedAll(name).length,0,'The lower fight clears '+name)
  }
  assert(!Visible.get(named('Boss_Laser_Beam')).visible)
  arenaLoading.createOrReplace(upperArena,{currentState:4})
  await tick()
  assert.equal(teleports.length,beforeVictoryTransfer+1,'Phase one victory requests the Coliseum checkpoint')
  assert.deepEqual(teleports.at(-1),takeoff)
  await tick(.25)
  assert.equal(teleports.length,beforeVictoryTransfer+1,'An accepted transfer does not request again immediately')
  await tick(1.8)
  assert.equal(teleports.length,beforeVictoryTransfer+2,'An accepted transfer without arrival is retried')
  assert.deepEqual(teleports.at(-1),takeoff)
  const incomingBoss = sandbox.testPhase2Boss
  assert.equal(incomingBoss.status().phase,'inactive','The upper fight waits for the avatar to arrive')
  checkMusic('phase_1')
  pose(takeoff.newRelativePosition.x,takeoff.newRelativePosition.z,takeoff.newRelativePosition.y)
  await tick()
  assert.equal(incomingBoss.status().hp,100)
  assert.equal(incomingBoss.status().bossHp,400)
  assert.equal(incomingBoss.status().round,1)
  assert.equal(incomingBoss.status().phase,'warmup')
  checkMusic('phase_2')
  assert.equal(incomingBoss.status().phaseLeft,2)
  assert(!Visible.get(bossBody).visible && Glb.get(bossBody).visibleMeshesCollisionMask===0)
  incomingBoss.hit('laser',100)
  assert.equal(incomingBoss.status().bossHp,400,'The eye cannot be damaged during the initial warmup')
  await tick()
  assert.equal(bossFill().width,100,'The Coliseum boss starts with a full yellow health bar')
  assert.equal(sandbox.testPhase2Turrets.status().pattern,'clamp')
  assert.equal(state.playerHp,victoryHp,'Phase one keeps its final HP, phase two gets a fresh HP pool')
  console.log('Passed: phase-one victory waits for loading, retries an unconfirmed arrival and starts the Coliseum checkpoint.')
  const hallReturn = {newRelativePosition:{x:16,y:1.45,z:36.05},cameraTarget:{x:16,y:1.95,z:54.05},avatarTarget:{x:16,y:1.95,z:54.05}}
  const poseAt = checkpoint => {
    const {x,y,z} = checkpoint.newRelativePosition
    pose(x,z,y)
  }
  // Complete the first uninterrupted campaign through the real round and rematch transitions.
  for(const [i,gun] of ['laser','laser','mine','mortar'].entries()) {
    assert.equal(incomingBoss.status().round,i+1)
    const center = pos(named('Phase2_Eye'))
    const wait = incomingBoss.status().phase==='returning' ? Math.hypot(center.x-16,center.z-64)/2.2+2 : 2
    incomingBoss.update(wait,{x:16,y:46,z:48})
    assert.equal(incomingBoss.status().phase,'combat')
    assert(incomingBoss.hit(gun,100))
  }
  await tick()
  await runFor(1.25)
  assert(hud().includes('RETRY [E]'))
  press(1)
  await tick()
  assert.deepEqual(teleports.at(-1),hallReturn)
  checkMusic('phase_2',false)
  assert([...engine.getEntitiesWith(Audio)].every(([, source])=>!source.playing),'Rematch clears all old one-shots')
  poseAt(hallReturn)
  await tick()
  checkMusic('phase_1')
  assert.equal(state.phase,'ACTIVE')
  assert.deepEqual(combatValues(),emptyCombat)
  assert.deepEqual(Object.values(state.coreHp),[156,156,156])
  console.log('Passed: one continuous run from the airlock and the exam through the hall and all four Coliseum rounds to victory and E rematch.')

  async function restart() {
    if(state.phase==='DEFEAT') {
      assert.deepEqual(teleports.at(-1),hallReturn)
      poseAt(hallReturn)
    }
    await tick()
    await tick()
    assert.equal(state.phase,'ACTIVE')
    assert.equal(state.bossHp,300)
    assert.equal(state.playerHp,100)
    assert.deepEqual(Object.values(state.coreHp),[mainCoreHp,mainCoreHp,mainCoreHp])
    assert.deepEqual(available(),kinds)
    assert.equal(state.weapon,'basic')
    assert.equal(attack(),undefined)
    assert.deepEqual(vec(pos(bossRoot)),home)
    assert.equal(rayShots().length,0)
    assertMortarPreview(false)
    assertLaserHidden()
    assertMineGuideHidden()
    assert.equal(mineProjectiles().length,0)
    for(const id of Object.values(targets)) assert(Visible.get(id).visible)
    for(const kind of kinds) {
      assert.equal(state.turretUsed[kind],false)
      assert.equal(Glb.get(models[kind]).visibleMeshesCollisionMask,1)
      assert.equal(state.turretHp[kind],80)
      assert(Visible.get(models[kind]).visible)
    }
  }
  await restart()
  await checkHallDraft()
  await capture('mines',kinds)
  await waitShot(.71)
  const openFrom=position(33,67)
  const openAim=position(33,85,.45)
  await fireMine(openFrom,openAim)
  const [activeMine]=mineProjectiles()
  const activeMineSpawn=pos(activeMine)
  await runFor(.71)
  assert(pos(activeMine).z>activeMineSpawn.z)
  await fireMine(openFrom,openAim)
  assert.equal(mineProjectiles().length,2,'One active and one arming mine at defeat')
  assert.equal(visibleMineGuide().length,8)
  const beforeDefeatTransfer = teleports.length
  const hallDeaths = combat.status().deaths
  rejectNextTeleport = true
  applyPlayerDamage(100)
  await tick()
  assert.equal(state.phase,'DEFEAT')
  assert.equal(teleports.length,beforeDefeatTransfer+1,'A hall death requests the hall checkpoint automatically')
  await tick(.95)
  assert.equal(teleports.length,beforeDefeatTransfer+1)
  await tick(.075)
  assert.equal(teleports.length,beforeDefeatTransfer+2,'The rejected hall move is retried')
  assert.deepEqual(teleports.at(-1),hallReturn)
  assert.equal(state.playerHp,0,'Recovery waits for verified arrival')
  assert.equal(combat.status().deaths,hallDeaths+1)
  assert.equal(state.weapon,'basic')
  assert(!Visible.get(bossBody).visible && Glb.get(bossBody).visibleMeshesCollisionMask===0)
  assert(kinds.every(kind=>!Visible.get(models[kind]).visible))
  assert.equal(state.turretUsed.mines,false)
  assert.equal(mineProjectiles().length,0)
  assertMineGuideHidden()
  assert.equal(attack(),undefined)
  await restart()
  assert.equal(combat.status().deaths,hallDeaths+1,'The checkpoint preserves the recorded death')
  assert(!namedAll('Airlock_Exam_Barrier').length)
  assert([...gates].every(id=>!Visible.get(id).visible))
  await checkHallDraft()
  await capture('mortar',kinds)
  await holdMortar(mortarFrom,north)
  applyPlayerDamage(100)
  await tick()
  assert.equal(state.phase,'DEFEAT')
  assertMortarPreview(false)
  await restart()
  releaseMortar()
  await tick()
  assert.equal(namedAll('Player_Mortar_Projectile').length,0)
  assertMortarPreview(false)
  console.log('Passed: death and restart cancel the held mortar preview.')

  async function activateLaserRightAfterRestart() {
    assert(fight.applyTurretDamage('laser',80))
    aimCamera(radialShot(laserShell,laserAim,true,2.1),laserAim)
    press(0)
    await tick()
    await tick()
    checkLaserContact([...armor(3)])
  }
  await activateLaserRightAfterRestart()
  applyPlayerDamage(100)
  await tick()
  assert.equal(state.phase,'DEFEAT')
  assertLaserHidden()
  await restart()
  await activateLaserRightAfterRestart()
  applyPlayerDamage(100)
  await tick()
  await restart()
  console.log('Passed: death hides the laser and a restart clears its remaining cooldown.')

  const bossPhase=()=>sandbox.testBoss.attackStatus()
  const bossMineIds=()=>namedAll('Boss_Crawler_Mine')
  assert.deepEqual(Array.from(sandbox.testBossAttacks.pauseByDestroyedCores),[3.8,2.4,1.7])
  async function untilBoss(condition,description) {
    for(let i=0;i<480;i++) {
      if (condition()) return shieldTime
      await tick(.025)
    }
    assert.fail(description+' (last phase '+bossPhase()+')')
  }
  function checkPauseTime(actual,expected,description) {
    assert(Math.abs(actual-expected)<1e-6,description+' expected '+expected+' s, got '+actual+' s')
  }
  async function checkLaserReturn(base) {
    pose(2,44,3)
    await untilBoss(()=>bossPhase()==='Laser','Boss starts its laser')
    aimCamera(position(2,44,4.65),pos(bossRoot))
    press(2)
    const returnedAt=await untilBoss(()=>bossPhase()==='Returning to center','Boss starts to return')
    assert.notDeepEqual(vec(pos(bossRoot)),home,'The return starts away from the center')
    const arrival=await untilBoss(()=>vec(pos(bossRoot)).every((value,i)=>value===home[i]),'Boss reaches the center')
    assert(arrival-returnedAt>.5,'The flight takes a separate interval')
    assert.equal(bossPhase(),'Pause')
    const nextAttack=await untilBoss(()=>bossPhase()!=='Pause','Next attack after laser')
    checkPauseTime(nextAttack-arrival,base,'Full break after laser return')
  }
  async function checkBossMinePause(base,keepMinesChasing) {
    await untilBoss(()=>bossPhase()==='Mines','Boss deploys its mines')
    assert.equal(bossMineIds().length,2)
    if (keepMinesChasing) pose(44,91,3)
    const pauseStarted=await untilBoss(()=>bossPhase()==='Pause','Break after mine deployment')
    assert(bossMineIds().length>0)
    const before=new Map(bossMineIds().map(id=>[id,pos(id)]))
    let moved=false
    const cleared=await untilBoss(()=>{
      for (const id of bossMineIds()) {
        assert.equal(bossPhase(),'Pause','Next attack cannot start with live mines')
        const start=before.get(id)
        if (start && Math.hypot(start.x-pos(id).x,start.z-pos(id).z)>.1) moved=true
      }
      return bossMineIds().length===0
    },'All boss mines resolve')
    if (keepMinesChasing) assert(moved,'Mines pursue the player during the break')
    const nextAttack=await untilBoss(()=>bossPhase()!=='Pause','Next attack after mines')
    const expected=Math.max(base,cleared-pauseStarted+1.5)
    checkPauseTime(nextAttack-pauseStarted,expected,'Break after mines')
    if (keepMinesChasing && base===2.4) assert(expected>base,'Live mines extend the second-cycle break')
    if (!keepMinesChasing) checkPauseTime(nextAttack-pauseStarted,base,'Immediate contact leaves the base break')
  }

  assert(fight.applyTurretDamage('mortar',80))
  await checkLaserReturn(3.8)
  await checkBossMinePause(3.8,true)

  sandbox.testCores.hit(targets[1],mainCoreHp,'mortar')
  assert.equal(state.coreHp[1],0)
  await tick()
  assert(fight.applyTurretDamage('laser',80))
  pose(-14,34,3)
  await untilBoss(()=>bossPhase()==='Mines — moving','Boss reaches mines after the returned mortar')
  pose(2,44)
  await checkBossMinePause(2.4,false)
  pose(-14,34,3)
  await checkBossMinePause(2.4,true)

  sandbox.testCores.hit(targets[3],mainCoreHp,'laser')
  assert.equal(state.coreHp[3],0)
  await tick()
  assert(fight.applyTurretDamage('mines',80))
  await checkLaserReturn(1.7)
  assert.equal(bossPhase(),'Mortar','The returned mortar follows the returned laser in the third cycle')

  applyPlayerDamage(100)
  await tick()
  await restart()
  await tick()
  checkDraft(kinds)
  assert(fight.applyTurretDamage('mortar',80))
  await checkLaserReturn(3.8)
  await checkBossMinePause(3.8,true)
  console.log('Passed: 3.8 / 2.4 / 1.7 s base breaks, live-mine clearance, and all three draft options and attacks restored at restart.')

  async function startBossAttackTest(heldWeapon) {
    applyPlayerDamage(100)
    await tick()
    await restart()
    assert(fight.applyTurretDamage(heldWeapon,80))
  }

  const bossRay=named('Boss_Laser_Fire_Ray')
  const bossBeam=named('Boss_Laser_Beam')
  const playerShield=named('Player_Shield')
  const beamEnd=()=>worldPoint(bossBeam,{x:0,y:0,z:-1})

  async function sprintAcrossBossLaser(shielded) {
    await startBossAttackTest('mortar')
    pose(16,64)
    await untilBoss(()=>bossPhase()==='Laser','Boss starts laser tracking the player')
    if (shielded) press(2)
    const dt=.1
    for(let step=1;step<=14;step++) {
      const before=pos(engine.PlayerEntity)
      const muzzle=pos(bossRay)
      const away=sub(before,muzzle)
      const across=norm({x:away.z,y:0,z:-away.x})
      const next=add(before,times(across,11*dt))
      aimCamera(position(next.x,next.z,next.y+1.65),muzzle)
      await tick(dt)
      assert(Math.abs(len(sub(pos(engine.PlayerEntity),before))/dt-11)<1e-6)
      assert(Math.abs(dot(across,away))<1e-6,'Sprint is perpendicular to the previous laser ray')
      const confirmedTicks=1+Math.floor(((step-1)*dt+1e-8)/.35)
      assert.equal(state.playerHp,shielded?100:100-confirmedTicks*8,'Each confirmed laser tick deals 8 HP unless blocked')

      if(step===14) {
        assert(!Ray.getOrNull(bossRay))
        assert(!Visible.get(bossBeam).visible)
        continue
      }
      assert(Visible.get(bossBeam).visible)
      const torso=add(next,{x:0,y:1.3,z:0})
      const origin=pos(bossRay)
      const ray=Ray.get(bossRay)
      assertPoint(origin,worldPoint(models.laser,{x:0,y:0,z:1.31967926}),'The beam starts at the new laser emitter')
      assertPoint(add(origin,times(ray.direction.globalDirection,ray.maxDistance)),torso,'Fresh ray targets the current torso')
      if(shielded) {
        assert(Visible.get(playerShield).visible)
        const surface=sub(beamEnd(),pos(playerShield))
        const ellipse=(surface.x**2+surface.z**2)/2.01332426**2+surface.y**2/2.04674411**2
        assert(Math.abs(ellipse-1)<1e-5 && surface.y>=0,'Laser ends on the shield dome')
        assert(len(sub(beamEnd(),origin))<ray.maxDistance-.5)
      } else {
        assertPoint(beamEnd(),torso,'Beam reaches the current torso on the same update')
      }
    }
  }

  await sprintAcrossBossLaser(false)
  assert.equal(state.playerHp,68,'Four laser ticks deal 32 HP in total')
  await sprintAcrossBossLaser(true)
  await startBossAttackTest('mortar')
  pose(16,64)
  bossCover=engine.addEntity()
  Transform.create(bossCover,{position:{x:16,y:5,z:64},scale:{x:30,y:.2,z:30}})
  Collider.create(bossCover,{mesh:{$case:'box',box:{}},collisionMask:3})
  await untilBoss(()=>bossPhase()==='Laser','Boss fires toward the cover')
  await tick(.1)
  assert(Visible.get(bossBeam).visible)
  assert(Math.abs(beamEnd().y-5.1)<1e-5,'The solid face clips the laser')
  pose(17.1,64)
  await tick(.1)
  assert(Math.abs(beamEnd().y-5.1)<1e-5,'The moving beam still ends on the solid face')
  await runFor(1.2,.1)
  assert.equal(state.playerHp,100,'Cover blocks all damage ticks')
  engine.removeEntity(bossCover)
  bossCover=undefined
  console.log('Passed: the boss laser follows perpendicular 11 m/s sprints for all four ticks and is clipped by the shield and solid cover.')

  await startBossAttackTest('laser')
  pose(16,64)
  await untilBoss(()=>bossPhase()==='Mortar','Boss starts a mortar volley')
  const beforeBlast=state.playerHp
  await untilBoss(()=>namedAll('Boss_Mortar_Impact').length>0,'The first mortar shell lands')
  assert.equal(state.playerHp,beforeBlast-16,'One mortar explosion deals 16 HP')

  await startBossAttackTest('laser')
  pose(-14,34,3)
  await untilBoss(()=>bossPhase()==='Mines — moving','Boss prepares to drop mines')
  pose(2,44,1.11)
  await untilBoss(()=>bossPhase()==='Mines','Boss drops its mines')
  const deployedMines=bossMineIds()
  assert.equal(deployedMines.length,2)
  const weaponHits=[['basic',20],['laser',3.5],['mortar',40],['mines',30]]
  for(const [weapon,damage] of weaponHits) {
    for(const mine of deployedMines) assert(sandbox.testBoss.hit(mine,damage,weapon))
    assert.deepEqual(bossMineIds(),deployedMines,'Weapon hits cannot remove mines')
    assert.equal(namedAll('Boss_Mine_Impact').length,0,'Weapon hits cannot detonate mines')
  }
  await untilBoss(()=>namedAll('Boss_Mine_Lock').length>0,'Mine locks before pursuit')
  const firstMine=pos(deployedMines[0])
  const apart=sub(firstMine,pos(deployedMines[1]))
  const besideFirst=add(firstMine,times(norm({x:apart.x,y:0,z:apart.z}),1.5))
  pose(besideFirst.x,besideFirst.z)
  const beforeContact=state.playerHp
  await untilBoss(()=>bossMineIds().length<2,'The first pursuing mine contacts the player')
  assert.deepEqual(bossMineIds(),[deployedMines[1]],'Only one mine makes contact')
  assert.equal(state.playerHp,beforeContact-14,'One mine contact deals 14 HP')
  const mineSite=pos(deployedMines[1])
  pose(mineSite.x,mineSite.z,1.11)
  const beforeJump=state.playerHp
  await untilBoss(()=>bossMineIds().length===0,'The remaining mine finishes its pursuit')
  assert.equal(state.playerHp,beforeJump,'Passing above the mine at Y > 1.10 m avoids damage')
  console.log('Passed: boss damage is 8 HP per laser tick, 16 HP per mortar blast, and 14 HP per mine contact. Mines remain indestructible and jumpable.')

  applyPlayerDamage(100)
  await tick()
  await restart()
  applyPlayerDamage(10)

  assert(fight.applyTurretDamage('mortar',80))
  sandbox.testCores.hit(targets[1],80,'mortar')
  assert.equal(state.playerHp,90,'A surviving main core grants no healing')
  sandbox.testCores.hit(targets[1],mainCoreHp-80,'mortar')
  assert.equal(state.playerHp,100,'Destroying N caps healing at 100 HP')
  assert.equal(healing().lastHealedAmount,10,'The core reward shows only actual HP recovered')

  applyPlayerDamage(40)
  assert(fight.applyTurretDamage('laser',80))
  sandbox.testCores.hit(targets[3],mainCoreHp,'laser')
  assert.equal(state.playerHp,85,'Destroying SE heals 60 to 85 HP')
  assert.equal(healing().lastHealedAmount,25)
  assert(!fight.applyCoreDamage(3,3.5,'laser'))
  assert.equal(state.playerHp,85,'A destroyed core cannot award healing twice')

  applyPlayerDamage(35)
  assert(fight.applyTurretDamage('mines',80))
  sandbox.testCores.hit(targets[2],mainCoreHp,'mines')
  assert.equal(state.playerHp,75,'Destroying SW heals 50 to 75 HP')
  assert.deepEqual(Object.values(state.coreHp),[0,0,0])
  console.log('Passed: each main core heals once by 25 HP up to 100, including 60 → 85 HP and 90 → 100 HP.')

  const eye = named('Phase2_Eye')
  const eyeHome = {x:16,y:47.65,z:64}
  const bossExam = sandbox.testPhase2Boss
  const arsenal = sandbox.testPhase2Arsenal
  const enemy = sandbox.testPhase2Turrets
  const eyeStatus = () => bossExam.status()
  assert.equal(namedAll('Phase2_Eye_Shield').length,0,'The old spherical shield is gone')
  const eyeCollider = named('Phase2_Eye_Collider')
  const eyeHurtbox = named('Phase2_Eye_Hurtbox')
  const barrierParts = kind => [...engine.getEntitiesWith(Name)]
    .filter(([,data])=>data.value.startsWith('Phase2_'+kind+'_Shield_')).map(([id])=>id)
  function assertBarriers(current) {
    for(const [kind,assetName] of [['Laser','laser'],['Mine','mines'],['Mortar','mortar']]) {
      const parts = barrierParts(kind)
      assert.equal(parts.length,1)
      for(const id of parts) {
        assert.equal(Visible.get(id).visible,kind===current)
        const model=Glb.get(id)
        assert(model.src.endsWith('/barrier_'+assetName+'_authored.glb'))
        assert.equal(model.visibleMeshesCollisionMask & 3,kind===current?3:0,'Barrier collider follows visibility')
      }
    }
  }
  const aura = named('Phase2_Eye_Aura')
  const upperGeometry=triangles(Glb.get(named('Phase2_Coliseum')).src)
  function verifyPodiumWeapons(lookTarget) {
    const guns=[...engine.getEntitiesWith(Glb)].filter(([id,model])=>
      /^Phase2_Turret_(laser|mine|mortar)_\d{2}$/.test(Name.getOrNull(id)?.value) && Visible.get(id).visible)
    assert.equal(guns.length,6,'Only six authored podiums carry visible guns')
    for (const [id,model] of guns) {
      const mesh=triangles(model.src)
      const world=mesh.flatMap(triangle=>triangle.map(vertex=>worldPoint(id,vertex)))
      const foot=world.reduce((a,b)=>a.y<b.y?a:b)
      assert(Math.abs(foot.y-55.232544)<.0001,'The lowest point of the gun is flush with the rim')
      assert(cast({...foot,y:foot.y+.1},{...foot,y:foot.y-.1},new Set([named('Phase2_Coliseum')])).length,
        'The lowest point lies over a platform '+JSON.stringify({name:Name.get(id).value,foot,pivot:pos(id)}))
      const origin=worldPoint(id)
      const forward=norm(sub(worldPoint(id,{x:0,y:0,z:1}),origin))
      if(lookTarget) assert(dot(forward,norm(sub(lookTarget,origin)))>.9999,'The barrel tracks the player')
    }
    assert(upperGeometry.length>100)
  }
  verifyPodiumWeapons()
  press(12)
  await tick()
  assert.equal(arsenal.status().weapon,'laser','Number keys cannot select an upper weapon below the arena')
  const beforeDebugTransfer = teleports.length
  pose(18.4,9.13125)
  await tick()
  assert.equal(teleports.length,beforeDebugTransfer,'The release scene has no shortcut to the Coliseum')
  assert(!namedAll('Phase2_Teleport_Pad').length)
  poseAt(takeoff)
  await tick()
  assert.equal(eyeStatus().phase,'inactive','Standing in the upper arena does not unlock phase two')
  async function earnColiseumCheckpoint() {
    poseAt(hallReturn)
    await tick()
    for(const gun of ['mortar','mines','laser']) {
      const core = sandbox.testWeapons[gun].core
      if (state.coreHp[core]===0) continue
      assert(fight.applyTurretDamage(gun,80))
      sandbox.testCores.hit(targets[core],mainCoreHp,gun)
    }
    assert(fight.applyBossDamage(300))
    const before = teleports.length
    await tick()
    await tick(1.75)
    assert.equal(teleports.length,before+1)
    assert.deepEqual(teleports.at(-1),takeoff)
    poseAt(takeoff)
    await tick()
  }
  await earnColiseumCheckpoint()
  verifyPodiumWeapons({x:16,y:47.3,z:48})
  const eyeHull=named('Phase2_Eye_Hull')
  const coliseumEyeAsset = Glb.get(eyeHull).src
  assert.equal(coliseumEyeAsset,'assets/models/authored/coliseum_eye_authored.glb')
  assert.notEqual(coliseumEyeAsset,bossAsset,'The Coliseum and phase one use different models')
  const armorPoints = triangles(coliseumEyeAsset).flat()
  const maxReach = Math.max(...armorPoints.map(len))
  const armorScale = Transform.get(eyeHull).scale
  assert(armorScale.x===armorScale.y && armorScale.y===armorScale.z)
  assert(Math.abs(maxReach*armorScale.x-2.65)<1e-5,'Armor fits inside the unchanged collision radius')
  function checkArmorFloor() {
    const bottom = Math.min(...armorPoints.map(v=>worldPoint(eyeHull,v).y))
    assert(Math.abs(bottom-45)<1e-5,'The authored armor touches the floor at the current roll angle')
  }
  checkArmorFloor()
  const eyeForward=norm(sub(worldPoint(eyeHull,{x:0,y:0,z:1}),worldPoint(eyeHull)))
  assert(dot(eyeForward,norm(sub({x:16,y:47.3,z:48},worldPoint(eyeHull))))>.999999,'The Coliseum pupil faces the player on entry')
  assert.equal(eyeStatus().bossHp,400)
  assert.equal(eyeStatus().hp,100)
  assert.equal(eyeStatus().round,1)
  assertBarriers(undefined)
  assert.equal(Collider.get(eyeCollider).collisionMask,2)
  assert.equal(Collider.get(eyeCollider).mesh.$case,'sphere')
  assert.equal(Transform.get(eyeHurtbox).parent,eye)
  assert.deepEqual(vec(Transform.get(eyeHurtbox).scale),[3.6,3.6,3.6])
  assert.equal(Collider.get(eyeHurtbox).collisionMask,1)
  assert.deepEqual(vec(Transform.get(eyeCollider).scale),[5.3,5.3,5.3])
  const entryPlayer = {x:16,y:48,z:46}
  assert.equal(eyeStatus().phase,'warmup')
  bossExam.hit('mortar',100)
  assert.equal(eyeStatus().bossHp,400)
  bossExam.update(1.999,entryPlayer)
  assertPoint(pos(eye),eyeHome,'Round one starts with 2 seconds of standing still')
  assert.equal(eyeStatus().phase,'warmup')
  bossExam.update(.001,entryPlayer)
  assert.equal(eyeStatus().phase,'combat')
  await tick(.125)
  checkArmorFloor()
  assert(Math.abs(len(sub(pos(eye),eyeHome))-.275)<1e-6,'The eye pursues at 2.2 m/s')
  assertPoint(pos(aura),{x:pos(eye).x,y:45.05,z:pos(eye).z},'The aura follows the eye along the floor')
  const outside = pos(eye)
  pose(outside.x+6.1,outside.z,45)
  await tick(.1)
  assert.equal(eyeStatus().hp,100,'Outside 5.5 m the aura deals no damage')
  const inside = pos(eye)
  pose(inside.x-5.5,inside.z,45)
  await tick(.2)
  assert(Math.abs(eyeStatus().hp-97)<1e-6,'At 5.5 m the aura deals 15 HP/s')
  const stopTest = pos(eye)
  pose(stopTest.x+5.1,stopTest.z,45)
  await tick(.1)
  assert(Math.abs(pos(eye).x-stopTest.x-.1)<1e-6,'Movement stops exactly 5 m away without overshooting')
  const stopped = pos(eye)
  const beforeStoppedAura = eyeStatus().hp
  await tick(.1)
  assertPoint(pos(eye),stopped,'The eye remains stationary inside 5 m')
  assert(Math.abs(eyeStatus().hp-(beforeStoppedAura-1.5))<1e-6,'The aura still deals damage while the eye is stopped')
  pose(stopped.x+7,stopped.z,45)
  await tick(.1)
  assert(Math.abs(pos(eye).x-stopped.x-.22)<1e-6,'The eye resumes pursuit outside 5 m')
  assert.equal(state.playerHp,75,'Upper damage leaves lower player health intact')

  const safeExamPlayer = {x:5,y:45,z:64}
  function finishExamIntro() {
    const status = eyeStatus()
    if(status.phase==='returning') bossExam.update(Math.hypot(pos(eye).x-16,pos(eye).z-64)/2.2+2,safeExamPlayer)
    else if(status.phase==='respite') bossExam.update(status.phaseLeft,safeExamPlayer)
    else if(status.phase==='warmup') bossExam.update(status.phaseLeft,safeExamPlayer)
    assert.equal(eyeStatus().phase,'combat')
  }
  async function restartExam(ready=true) {
    await tick()
    const previousPosition = {...pos(engine.PlayerEntity)}
    const [button] = [...engine.getEntitiesWith(UiText)].find(([,data])=>data.value==='RESTART COLISEUM')
    press(0,button)
    const before = teleports.length
    await tick()
    if(teleports.length===before) await tick()
    assert.equal(teleports.length,before+1)
    assert.deepEqual(teleports.at(-1),takeoff)
    poseAt(takeoff)
    await tick()
    pose(previousPosition.x,previousPosition.z,previousPosition.y)
    assert.equal(eyeStatus().bossHp,400)
    assert.equal(eyeStatus().hp,100)
    assert.equal(eyeStatus().phase,'warmup')
    assert(Math.abs(eyeStatus().phaseLeft-2)<1e-6)
    checkMusic('phase_2')
    assert(!playingSound('sfx_boss_laser.mp3') && !playingSound('sfx_mortar_flyby.mp3'))
    if(ready) finishExamIntro()
  }

  pose(30,64,45)
  await restartExam(false)
  const transitionPlayer = {x:30,y:45,z:64}
  bossExam.update(2,transitionPlayer)
  bossExam.update(1,transitionPlayer)
  assertPoint(pos(eye),{...eyeHome,x:18.2},'The eye moves away from the arena centre during combat')
  const beforeRoundDamage = combat.status().damageTaken
  bossExam.takeDamage(70)
  bossExam.hit('laser',100)
  assert.equal(combat.status().damageTaken-beforeRoundDamage,70,'Round healing does not erase damage taken')
  assert.equal(eyeStatus().hp,80,'Finishing a round restores 50 out of 100 HP')
  assert.equal(healing().lastHealedAmount,50,'Coliseum round healing uses the same feedback')
  assert.equal(eyeStatus().bossHp,300)
  assert.equal(eyeStatus().phase,'returning')
  bossExam.hit('laser',100)
  assert.equal(eyeStatus().bossHp,300,'The returning eye is invulnerable')
  enemy.reset()
  await tick(.5)
  assertPoint(pos(eye),{...eyeHome,x:17.1},'The eye rolls back at 2.2 m/s')
  assert.equal(enemy.status().started,0)
  await tick(.5)
  assertPoint(pos(eye),eyeHome,'The eye finishes its return at the arena centre')
  assert.equal(eyeStatus().phase,'respite')
  assert(Math.abs(eyeStatus().phaseLeft-2)<1e-6)
  await tick(1.999)
  bossExam.hit('laser',100)
  assert.equal(eyeStatus().bossHp,300)
  assert.equal(enemy.status().started,0,'No new pattern during the respite')
  assertPoint(pos(eye),eyeHome,'The eye stands still during the respite')
  await tick(.001)
  assert.equal(eyeStatus().phase,'combat')
  assert.equal(enemy.status().pattern,'pincers','Round two starts its pattern after the respite')
  bossExam.update(.1,transitionPlayer)
  assertPoint(pos(eye),{...eyeHome,x:16.22},'Round two pursues immediately after the respite')
  bossExam.hit('laser',100)
  assert.equal(eyeStatus().bossHp,200)
  assert.equal(eyeStatus().hp,100,'Round recovery caps HP at 100')
  assert.equal(healing().lastHealedAmount,20)
  bossExam.update(0,undefined)
  assert.equal(eyeStatus().phase,'inactive')
  assert.equal(eyeStatus().phaseLeft,0)
  bossExam.update(0,transitionPlayer)
  assert.equal(eyeStatus().phase,'warmup')
  assert(Math.abs(eyeStatus().phaseLeft-2)<1e-6,'Re-entry starts a new warmup')

  pose(16,49,45)
  await restartExam()
  const leftPlayer = {x:5,y:46.65,z:64}
  const gunInputs = { laser:10, mine:11, mortar:12 }
  const floorAim = {x:16,y:45,z:64}
  const frozenTick = async (dt=.025) => {
    Transform.getMutable(eye).position = {...eyeHome}
    enemy.reset()
    await tick(dt)
  }
  async function startShot(gun, from, to) {
    aimCamera(from,to)
    press(gunInputs[gun])
    press(0)
    await frozenTick()
    assert.equal(arsenal.status().weapon,gun)
    if(gun==='mortar') {
      assert.equal(namedAll('Phase2_Player_Mortar_Projectile').length,0,'Mortar waits for release')
      const dots = namedAll('Phase2_Player_Mortar_Aim_Dot')
      assert.equal(dots.length,12)
      assert(dots.every(id=>Visible.get(id).visible))
      const zone = pos(named('Phase2_Player_Mortar_Aim_Zone'))
      if (eyeStatus().round===1) assertPoint(zone,to,'The mortar previews the selected spot')
      assert(Math.max(...dots.map(id=>pos(id).y))>65,'The preview uses the high phase-one trajectory')
      releaseMortar()
      await frozenTick()
      assert(dots.every(id=>!Visible.get(id).visible))
    }
  }
  async function finishProjectile(gun) {
    const name = 'Phase2_Player_'+(gun==='mortar'?'Mortar':'Mine')+'_Projectile'
    assert.equal(namedAll(name).length,1,'The real arsenal launched a model')
    assert(Glb.get(named(name)).src.endsWith(gun==='mortar'?'/proj_mortar_shell.glb':'/proj_mine_authored.glb'))
    for(let frame=0;namedAll(name).length && frame<90;frame++) await frozenTick()
    assert.equal(namedAll(name).length,0)
  }
  function checkWeaponBar(selected, countdown) {
    const [bar, layout] = weaponBar() ?? []
    assert(bar !== undefined,'Weapon selection bar is visible during Coliseum combat')
    assert.equal(layout.pointerFilter,0)
    assert.equal(layout.alignItems,2)
    const slots = [...engine.getEntitiesWith(UiTransform)].filter(([, u])=>u.parent===bar)
    assert.equal(slots.length,3)
    const [purple] = [...engine.getEntitiesWith(UiTransform)].find(([, u])=>u.width===148 && u.height===148)
    const titles = ['LASER','MINE','MORTAR']
    for (const [index, title] of titles.entries()) {
      const [slot, u] = slots[index]
      assert.deepEqual([u.width,u.height,u.marginLeft,u.flexShrink,u.pointerFilter],[102,102,index ? 14 : 0,0,0])
      const frame = layouts().find(child=>child.parent===slot && child.borderTopWidth>=2)
      const active = selected===title
      assert.equal(frame.borderTopWidth,active ? 3 : 2)
      assert.equal(Math.abs(frame.borderTopColor.g-229/255)<1e-6,active)
      assert(labels().some(([id, text])=>UiTransform.get(id).parent===slot && text.value===title))
      assert(labels().some(([id, text])=>UiTransform.getOrNull(UiTransform.get(id).parent)?.parent===slot &&
        text.value===String(index+1)))
      if (active && countdown) {
        const slotLabels = labels().filter(([id])=>UiTransform.getOrNull(UiTransform.get(id).parent)?.parent===slot)
        assert(slotLabels.some(([, text])=>text.value===countdown),
          `The selected slot shows its real cooldown (${countdown}). Found: ${slotLabels.map(([, text])=>text.value)}`)
      }
    }
    assert(labels().some(([id, text])=>UiTransform.get(id).parent===purple && text.value===selected.toUpperCase()),
      'Both weapon displays switch together')
  }
  await startShot('laser',leftPlayer,eyeHome)
  assert(playingSound('sfx_player_laser.mp3'))
  checkWeaponBar('LASER')
  assert(arsenal.status().streaming)
  assert.equal(eyeStatus().bossHp,400,'Damage starts on the first .1 s tick')
  for(let i=0;i<160;i++) {
    if(i===40) press(0)
    await frozenTick()
    if(i===2) assert.equal(eyeStatus().bossHp,400)
    if(i===3) assert(Math.abs(eyeStatus().bossHp-398.7)<1e-6,'A .1 s laser tick deals 1.3 HP')
  }
  assert(!arsenal.status().streaming,'A repeated click does not restart the 4 s flow')
  assert(Math.abs(eyeStatus().bossHp-348)<1e-6,'Forty ticks deal 52 HP over a full stream')
  assert(Math.abs(arsenal.status().cooldown-.6)<1e-6)
  press(0)
  await frozenTick()
  assert(!arsenal.status().streaming,'The .6 s cooldown gates another click')
  checkWeaponBar('LASER','0.6s')
  await restartExam()
  await startShot('mine',leftPlayer,eyeHome)
  assert(playingSound('sfx_shoot.mp3'))
  const playerMine = named('Phase2_Player_Mine_Projectile')
  const mineStart = pos(playerMine)
  assert.equal(mineStart.y,45)
  assert(Math.abs(arsenal.status().cooldown-1.75)<1e-6)
  assert.equal(namedAll('Phase2_Player_Mine_Guide_Marker').length,8)
  await frozenTick()
  checkWeaponBar('MINE','1.8s')
  for(let i=1;i<8;i++) await frozenTick()
  assertPoint(pos(playerMine),mineStart,'The player mine stays put during arming')
  aimCamera(leftPlayer,{x:5,y:46.65,z:50})
  await finishProjectile('mine')
  assert(Math.abs(eyeStatus().bossHp-375)<1e-6,'The player mine follows its stored heading and deals 25 HP')
  await startShot('mortar',leftPlayer,floorAim)
  assert(playingSound('sfx_mortar_flyby.mp3'))
  assert(Math.abs(arsenal.status().cooldown-3.3)<1e-6)
  await frozenTick()
  checkWeaponBar('MORTAR','3.3s')
  await finishProjectile('mortar')
  assert(Math.abs(eyeStatus().bossHp-345)<1e-6,'A mortar landing within the splash radius deals 30 HP')
  const health = eyeStatus().hp
  bossExam.hit('laser')
  assert.equal(eyeStatus().bossHp,300,'The new shield starts at the next 100 HP segment')
  assert.equal(eyeStatus().hp,Math.min(100,health+50))
  const requirements = ['laser','mine','mortar']
  const phaseShield = gun => named('Phase2_'+gun[0].toUpperCase()+gun.slice(1)+'_Shield_Mesh')
  const intensity = id => get('GltfNodeModifiers').getOrNull(id)?.modifiers[0].material.material.pbr.emissiveIntensity
  async function barrierShot(gun, from, to) {
    arsenal.reset()
    await startShot(gun,from,to)
    if(gun==='laser') {
      for(let i=0;i<4;i++) await frozenTick()
    } else {
      await finishProjectile(gun)
    }
  }
  function advanceBarrier(dt) {
    // Advance armor motion without running the arsenal or enemy turrets.
    bossExam.update(dt,{x:5,y:45,z:64})
    Transform.getMutable(eye).position = {...eyeHome}
  }
  function verifyWindowLayout(weapon) {
    const shield=phaseShield(weapon)
    const y=weapon==='laser'?47.4:45.25
    const center={...eyeHome,y}
    const yaw=2*Math.atan2(Transform.get(shield).rotation.y,Transform.get(shield).rotation.w)
    const samples=Array.from({length:72},(_,i)=>{
      const at=yaw+i*Math.PI/36
      const from={x:center.x+8*Math.sin(at),y,z:center.z+8*Math.cos(at)}
      const expected=Boolean(cast(from,center,new Set([shield]))[0])
      assert.equal(bossExam.traceBarrier(from,center)<=1,expected,'In-code trace matches the GLB collider')
      return expected
    })
    const openings=samples.filter((blocked,i)=>!blocked && samples[(i+71)%72]).length
    assert.equal(openings,2,'The '+weapon+' shell retains the two actual openings from Blender')
  }
  let finalShell
  for(const required of requirements) {
    finishExamIntro()
    const entryHp = eyeStatus().bossHp
    assert.equal(eyeStatus().required,required)
    assertBarriers(required[0].toUpperCase()+required.slice(1))
    const armorPiece = phaseShield(required)
    for(const wrong of requirements.filter(gun=>gun!==required)) {
      bossExam.hit(wrong)
      assert.equal(eyeStatus().bossHp,entryHp)
      assert.equal(intensity(armorPiece),3,'A wrong weapon also flashes on the barrier')
      assert(eyeStatus().hint.endsWith('['+(gunInputs[required]-9)+']'))
    }
    if(required!=='mortar') {
      verifyWindowLayout(required)
      const aim=required==='laser'?{...eyeHome,y:47.4}:floorAim
      const contactAim=required==='mine'?{...floorAim,y:45.25}:aim
      const from=blocked=>radialShot(armorPiece,contactAim,blocked,contactAim.y,8,false)
      await barrierShot(required,{...from(true),y:46.65},aim)
      assert.equal(eyeStatus().bossHp,entryHp,'The solid mesh absorbs the shot')
      assert.equal(intensity(armorPiece),3)
      advanceBarrier(.15)
      assert.equal(intensity(armorPiece),3,'Ricochet is visible after .15 s')
      advanceBarrier(.011)
      assert.equal(intensity(armorPiece),undefined,'Ricochet clears after .16 s')
      await barrierShot(required,{...from(false),y:46.65},aim)
      assert(Math.abs(eyeStatus().bossHp-(entryHp-(required==='mine'?25:1.3)))<1e-6,
        'The correct weapon damages the eye through the authored opening')
    } else {
      const above = at => ({...at,y:53})
      assert(bossExam.traceBarrier(above(floorAim),floorAim)>1,'The authored hatch is open')
      const offCentre={x:18.95,y:45,z:64}
      await barrierShot('mortar',leftPlayer,offCentre)
      assert.equal(eyeStatus().bossHp,70,'An off-centre shell that clears the hatch deals 30 HP splash')
      const armoredRim={x:19.7,y:45,z:64}
      assert(bossExam.traceBarrier(above(armoredRim),armoredRim)<=1,'The actual rim blocks a vertical shot')
      await barrierShot('mortar',leftPlayer,armoredRim)
      assert.equal(eyeStatus().bossHp,70,'The armored rim stops the mortar')
      assert.equal(intensity(armorPiece),3)
    }
    arsenal.reset()
    if (required==='mortar') {
      await startShot('mortar',leftPlayer,floorAim)
      finalShell = named('Phase2_Player_Mortar_Projectile')
      assert(namedAll('Phase2_Enemy_Mortar_Marker').length>0,'An enemy telegraph is live before the final hit')
    }
    while(eyeStatus().bossHp>entryHp-100) bossExam.hit(required)
  }
  assertBarriers(undefined)
  assert(!Collider.getOrNull(eyeCollider),'Victory clears the physical eye collider')
  assert(!Collider.getOrNull(eyeHurtbox),'Victory clears the pointer hurtbox')
  assert.equal(eyeStatus().bossHp,0)
  assert.equal(eyeStatus().outcome,'victory')
  assert.equal(eyeStatus().phase,'inactive')
  assert.equal(eyeStatus().phaseLeft,0)
  await tick()
  await tick()
  assert(hud().includes('COLISEUM VICTORY'))
  checkMusic('phase_2',false)
  assert(!playingSound('sfx_boss_laser.mp3') && !playingSound('sfx_mortar_flyby.mp3'))
  assert.equal(enemy.status().started,0,'Victory clears the attack scheduler')
  assert(!Visible.get(named('Phase2_Enemy_Laser')).visible)
  for(const suffix of ['Mortar_Marker','Mortar_Contact','Mortar_Projectile','Crawler_Mine','Mine_Lock']) {
    assert.equal(namedAll('Phase2_Enemy_'+suffix).length,0,'Victory clears enemy projectiles and telegraphs')
  }
  assert.equal(state.playerHp,75)
  assert(!Transform.getOrNull(finalShell),'Victory clears an already flying player shell')
  assert(!layouts().some(ui=>ui.width===76 && ui.height===8),'The shield reticle is hidden during the finale')
  assert(!weaponBar(),'Weapon selection bar is hidden in victory')
  assert(!hud().includes('RETRY [E]'),'The scorecard waits for the final beat')
  const frozenStats = combatValues()
  const frozenHp = eyeStatus().hp
  bossExam.takeDamage(100)
  assert.equal(eyeStatus().hp,frozenHp,'The victorious player cannot take damage')
  const endingBefore = teleports.length
  press(1)
  await tick()
  assert.equal(teleports.length,endingBefore,'E cannot skip the final beat')
  await runFor(1.2)
  assert.deepEqual(combatValues(),frozenStats)
  assert(hud().includes('RETRY [E]') && hud().includes('ACCURACY') && hud().includes('DAMAGE TAKEN'))
  assert(layouts().some(ui=>ui.width===540 && ui.height===440))
  const result = rank(frozenStats)
  assert(hud().includes(result.rank) && hud().includes(result.score+' / 100'))
  assert(!weaponBar() && !layouts().some(ui=>ui.width===76 && ui.height===8))
  const [ratingRow] = [...engine.getEntitiesWith(UiTransform)].find(([, u])=>u.width===460 && u.height===108)
  const [rankBadge] = [...engine.getEntitiesWith(UiTransform)].find(([, u])=>
    u.parent===ratingRow && u.width===96 && u.height===96 && u.flexShrink===0)
  const [ratingColumn] = [...engine.getEntitiesWith(UiTransform)].find(([, u])=>
    u.parent===ratingRow && u.width===240 && u.height===84 && u.marginLeft===24 && u.flexShrink===0)
  assert(labels().some(([id, text])=>UiTransform.get(id).parent===rankBadge && text.value===result.rank))
  for (const [value, height] of [['FINAL RANK',26],[result.score+' / 100',44]]) {
    assert(labels().some(([id, text])=>{
      const u = UiTransform.get(id)
      return u.parent===ratingColumn && u.width===240 && u.height===height && u.flexShrink===0 && text.value===value
    }))
  }
  assert(hud().includes(Math.round(frozenStats.shotsHit/frozenStats.shotsFired*100)+'%'))
  assert(hud().includes(frozenStats.deaths+' / '+Math.ceil(frozenHp)+' HP'))
  const [rematchButton] = [...engine.getEntitiesWith(UiTransform)].find(([,ui])=>ui.width===260 && ui.height===46)
  rejectNextTeleport = true
  press(0,rematchButton)
  await tick()
  await tick()
  assert.equal(teleports.length,endingBefore+1,'The clickable button requests the rematch')
  assert(hud().includes('RETRY [E]'),'A rejected move leaves the result available for retry')
  assert.deepEqual(combatValues(),frozenStats)
  press(1)
  await tick()
  await tick()
  assert.equal(teleports.length,endingBefore+2)
  assert.deepEqual(teleports.at(-1),hallReturn)
  assert(hud().includes('RETURNING…'),'The overlay stays during an accepted move without arrival')
  assert.deepEqual(combatValues(),frozenStats)
  poseAt(hallReturn)
  await tick()
  await tick(0)
  assert.deepEqual(combatValues(),emptyCombat)
  assert(!hud().includes('RETRY [E]'))
  assert.equal(state.playerHp,100)
  assert.equal(state.bossHp,300)
  assert.equal(state.phase,'ACTIVE')
  assert.deepEqual(Object.values(state.coreHp),[156,156,156])
  pose(16,36.05,1.45)
  await tick()
  assert(hud().includes('BOSS SHIELD: DESTROY CORES (0/3)'))
  console.log('Passed: final victory freezes stats, clears hazards, and confirms arrival before committing E rematch.')
  await earnColiseumCheckpoint()
  finishExamIntro()
  assertBarriers(undefined)
  assert.equal(Collider.get(eyeCollider).collisionMask,2)
  bossExam.hit('mortar',100)
  assertBarriers('Laser')
  finishExamIntro()
  await startShot('laser',leftPlayer,{...eyeHome,y:47.4})
  const beforeUpperDeath = combatValues()
  const beforeUpperMove = teleports.length
  bossExam.takeDamage(100)
  assert.equal(eyeStatus().phase,'inactive')
  assert.equal(eyeStatus().phaseLeft,0)
  assertBarriers(undefined)
  assert(!Collider.getOrNull(eyeCollider),'Defeat clears the physical eye collider')
  await tick()
  assert.equal(teleports.length,beforeUpperMove+1,'The Coliseum automatically requests its own checkpoint')
  assert.deepEqual(teleports.at(-1),takeoff)
  assert.equal(eyeStatus().hp,0)
  assert(!arsenal.status().streaming && arsenal.status().cooldown===0)
  assert(!Visible.get(named('Phase2_Player_Laser_Beam')).visible)
  assert.equal(enemy.status().started,0)
  poseAt(takeoff)
  await tick()
  assert.equal(eyeStatus().hp,100)
  assert.equal(eyeStatus().bossHp,400)
  assert.equal(eyeStatus().round,1)
  assert.equal(eyeStatus().phase,'warmup')
  assert.equal(state.phase,'VICTORY','The hall victory stays committed on a Coliseum checkpoint restore')
  assert.deepEqual(Object.values(state.coreHp),[0,0,0])
  assert.equal(combat.status().deaths,beforeUpperDeath.deaths+1)
  assertBarriers(undefined)
  assert.equal(Collider.get(eyeCollider).collisionMask,2)
  finishExamIntro()
  pose(16,48,39)
  const beforeFall = teleports.length
  await tick()
  assert.equal(teleports.length,beforeFall+1,'Falling below the Coliseum uses the Coliseum checkpoint')
  assert.deepEqual(teleports.at(-1),takeoff)
  poseAt(takeoff)
  await tick()
  assert.equal(eyeStatus().hp,100)
  assert.equal(eyeStatus().round,1)
  assert.equal(combat.status().deaths,beforeUpperDeath.deaths+1,'Recovery without a death does not add a death')

  // Measure a clean 100 HP segment through the actual input and projectile systems.
  const cleanHitTimes = {}
  const cadenceFrames = {laser:46,mine:35,mortar:33}
  const expectedSegmentTimes = {laser:8.3,mine:5.9,mortar:11.1}
  for(const gun of requirements) {
    await restartExam()
    aimCamera(leftPlayer,gun==='mortar'?floorAim:eyeHome)
    press(gunInputs[gun])
    for(let frame=0;frame<125;frame++) {
      const withinCadence = frame%cadenceFrames[gun]
      const earlyMine = gun==='mine' && withinCadence===cadenceFrames.mine-2
      if(withinCadence===0 || earlyMine) press(0)
      if(gun==='mortar' && withinCadence===1) releaseMortar()
      const step = gun==='mine'?.05:.1
      await frozenTick(step)
      if(earlyMine) assert.equal(namedAll('Phase2_Player_Mine_Projectile').length,0,'The mine is still on cooldown before 1.75 s')
      if(eyeStatus().bossHp!==300) continue
      cleanHitTimes[gun]=(frame-(gun==='mortar'?1:0))*step
      break
    }
    assert(Math.abs(cleanHitTimes[gun]-expectedSegmentTimes[gun])<=.1,gun+' clean-hit time: '+cleanHitTimes[gun])
  }
  console.log('Passed: clean 100 HP times (s): '+JSON.stringify(cleanHitTimes))
  await restartExam()

  // Drive the real perimeter controller directly to sample exact state boundaries.
  const hits = []
  const target = {x:18,y:45,z:58}
  const enemyMines = () => namedAll('Phase2_Enemy_Crawler_Mine')
  const { mortar: mortarTiming, laser: laserTiming } = sandbox.testBossAttacks
  const enemyFlight = mortarTiming.shotInterval + .08
  const lastImpactAt = (mortarTiming.volleySize-1)*mortarTiming.shotInterval+enemyFlight
  const laserEndAt = lastImpactAt+laserTiming.telegraph+laserTiming.duration
  let blocking = false
  let simulatedRound = 1
  let fightRunning = true
  let mineTestEye = eyeHome
  const testTarget = {
    round:()=>simulatedRound,
    center:()=>mineTestEye,
    running:()=>fightRunning,
    takeDamage:damage=>hits.push(damage),
    blocksFrom:()=>blocking,
    shieldContactDistance:()=>blocking?12:undefined
  }
  // Isolate each attack pattern before testing the complete round schedule.
  const perimeter = sandbox.testNewTurrets(testTarget,['clamp'])
  const assertThreat = (weapon, mount) => {
    const status = perimeter.status()
    assert.equal(status.weapon,weapon)
    if(mount) {
      const id = namedAll('Phase2_Turret_'+mount).at(-1)
      assertPoint(status.source,pos(id),'Warning uses the currently attacking turret')
    } else assert.equal(status.source,undefined)
  }

  perimeter.update(.001,target)
  assertThreat('mortar','01')
  assert.equal(perimeter.status().started,1)
  const seenShells = new Set(namedAll('Phase2_Enemy_Mortar_Projectile'))
  let elapsed = .001
  while(elapsed < lastImpactAt-.001) {
    const dt = Math.min(.01,lastImpactAt-.001-elapsed)
    elapsed += dt
    perimeter.update(dt,target)
    for(const shell of namedAll('Phase2_Enemy_Mortar_Projectile')) seenShells.add(shell)
    assertThreat('mortar','01')
    assert.equal(enemyMines().length,0)
  }
  assert.equal(seenShells.size,3,'The mortar fires the complete three-shell volley')
  assert.equal(namedAll('Phase2_Enemy_Mortar_Projectile').length,1,'The third shell is still in the air')
  assert.deepEqual(hits,[16,16],'Two impacts alone cannot switch the warning')
  assert.equal(perimeter.status().started,1)
  perimeter.update(.001,target)
  assert.equal(namedAll('Phase2_Enemy_Mortar_Projectile').length,0)
  assert.equal(namedAll('Phase2_Enemy_Mortar_Impact').length,1,'The third explosion is already visible')
  assert.deepEqual(hits,[16,16,16])
  assertThreat('laser','02')
  const laserHead = namedAll('Phase2_Turret_laser_02').at(-1)
  const upperMuzzle = worldPoint(laserHead,{x:0,y:0,z:1.3196793})
  const upperTorso={...target,y:target.y+1.3}
  assert(!cast(upperMuzzle,upperTorso,new Set([upperArena])).length,
    'An aimed laser clears the actual podium and wall '+JSON.stringify({upperMuzzle,upperTorso}))
  assert(dot(norm(sub(upperMuzzle,worldPoint(laserHead))),norm(sub(upperTorso,upperMuzzle)))>.9999,
    'The muzzle points at the warning target')
  assert.equal(perimeter.status().started,2,'The next turret starts the laser on the final impact')
  assert(Math.abs(perimeter.status().elapsed)<1e-6)
  perimeter.update(laserTiming.telegraph+laserTiming.duration-.001,target)
  assertThreat('laser','02')
  perimeter.update(.001,target)
  assertThreat(undefined)
  assert.deepEqual(hits.filter(damage=>damage===8),[8,8,8,8])
  const testBeam = namedAll('Phase2_Enemy_Laser').at(-1)
  assert(!Visible.get(testBeam).visible,'The laser effect is gone in the pause')
  const damageAtPause = hits.length
  for(let i=0;i<319;i++) {
    perimeter.update(.01,target)
    assertThreat(undefined)
    assert.equal(perimeter.status().started,2)
    assert.equal(enemyMines().length,0)
  }
  assert.equal(hits.length,damageAtPause,'No damage from turrets during the quiet window')
  perimeter.update(.01,target)
  assertThreat('mortar','03')
  assert.equal(perimeter.status().started,3,'The next volley starts at exactly 3.2 s after the laser')

  perimeter.reset()
  hits.length=0
  perimeter.update(laserEndAt+3.25,target)
  assertThreat('mortar','03')
  assert.equal(perimeter.status().started,3,'A long frame carries time across all pattern boundaries')
  assert(Math.abs(perimeter.status().elapsed-.05)<1e-6)

  // The laser still hits all of its ticks regardless of how the player moves.
  perimeter.reset()
  hits.length=0
  for(let i=0;i<Math.ceil(laserEndAt/.025);i++) {
    perimeter.update(.025,{...target,z:target.z+i*.025*11})
    if ((i+1)*.025 < lastImpactAt+laserTiming.telegraph) assert(!hits.includes(8))
  }
  assert.deepEqual(hits.filter(damage=>damage===8),[8,8,8,8],'The moving player takes all four laser ticks')

  perimeter.reset()
  hits.length=0
  blocking=true
  perimeter.update(lastImpactAt+laserTiming.telegraph+.05,target)
  assert.equal(Transform.get(testBeam).scale.z,12,'The active laser terminates at the F plane')
  perimeter.update(laserTiming.duration-.05,{...target,z:target.z+10})
  assert(!hits.includes(8),'A facing F shield blocks all laser ticks')
  blocking=false

  perimeter.reset()
  hits.length=0
  perimeter.update(.025,target)
  const mortarMarker = named('Phase2_Enemy_Mortar_Marker')
  const mortarShell = named('Phase2_Enemy_Mortar_Projectile')
  const mortarContact = named('Phase2_Enemy_Mortar_Contact')
  assert(Glb.get(mortarMarker).src.endsWith('/telegraph_zone.glb'))
  assert(Glb.get(mortarShell).src.endsWith('/proj_mortar_shell.glb'))
  assertPoint(pos(mortarMarker),{...target,y:45.02},'Mortar marks its ground impact at launch')
  const initialFill = Transform.get(mortarContact).scale.x
  perimeter.update(.25,target)
  assert(pos(mortarShell).y>48.6,'Mortar rises from the turret along its ballistic arc')
  assert(Transform.get(mortarContact).scale.x>initialFill,'The telegraph fills during flight')
  assert.deepEqual(hits,[])
  perimeter.update(enemyFlight-.275,target)
  const explosion = named('Phase2_Enemy_Mortar_Impact')
  assertPoint(pos(explosion),{...target,y:45.06},'The shell explodes over the marked floor')
  assert.deepEqual(hits,[16])
  perimeter.reset()
  hits.length=0
  perimeter.update(.3,target)
  perimeter.update(enemyFlight-.3,{...target,x:target.x+9})
  assert.deepEqual(hits,[],'Exiting the mortar zone avoids the hit')
  perimeter.reset()

  console.log('Passed: isolated Clamp remains selectable, with the third explosion triggering the laser and a 3.2 s pause.')

  // Isolate Pincers.
  const pincers = sandbox.testNewTurrets(testTarget,['pincers'])
  const trackingTime = laserTiming.telegraph+laserTiming.duration
  const mortarShells = () => namedAll('Phase2_Enemy_Mortar_Projectile')
  const warningSource = mount => pos(namedAll('Phase2_Turret_'+mount).at(-1))
  function laneClearance(from,to,eye=mineTestEye) {
    const dx=to.x-from.x, dz=to.z-from.z
    const span=dx*dx+dz*dz
    const t=span?Math.max(0,Math.min(1,((eye.x-from.x)*dx+(eye.z-from.z)*dz)/span)):0
    return Math.hypot(from.x+t*dx-eye.x,from.z+t*dz-eye.z)
  }
  hits.length=0
  pincers.update(trackingTime-.001,target)
  assert.equal(pincers.status().weapon,'laser')
  assertPoint(pincers.status().source,warningSource('01'),'Laser warning points to the first turret')
  assert.deepEqual(hits,[8,8,8,8])
  assert.equal(enemyMines().length,0,'No mine launches while the laser is still firing')
  assert.equal(mortarShells().length,0,'Only Pincers runs in this fixture')

  pincers.update(.001,target)
  const pair = enemyMines()
  assert.equal(pair.length,2,'Both mines launch immediately after the laser ends')
  assert.equal(pincers.status().weapon,'mine')
  assert(['01','02','03','04','05','06'].some(mount=>laneClearance(warningSource(mount),target)<4.15),'The fixture includes a turret behind the eye')
  assert(laneClearance(pincers.status().source,target)>4.15,'The warning points to a clear turret')
  assert(pair.every(id=>laneClearance(pos(id),target)>4.15),'Both drop points have clear lanes')
  assert(!Visible.get(namedAll('Phase2_Enemy_Laser').at(-1)).visible)
  assert(pair.every(id=>Glb.get(id).src.endsWith('/proj_mine_authored.glb')&&pos(id).y>45))

  pincers.update(Math.max(...pair.map(id=>pos(id).y-45))/24+.02,target)
  assert.equal(namedAll('Phase2_Enemy_Mine_Lock').length,2,'Both mines drop and acquire the player')
  assert(pair.every(id=>pos(id).y===45))
  let sawOneMine = false
  for(let i=0;enemyMines().length && i<3000;i++) {
    pincers.update(.001,target)
    const remaining = enemyMines().length
    if(remaining===1) sawOneMine = true
    if(remaining>0) assert.equal(pincers.status().weapon,'mine','Completion waits for the whole pair')
  }
  assert(sawOneMine,'The fixture includes a period where only one mine remains')
  assert.equal(enemyMines().length,0)
  assert.deepEqual(hits,[8,8,8,8,14,14],'Both grounded contacts use phase-one damage')
  assert.equal(pincers.status().weapon,undefined)
  assert.equal(pincers.status().source,undefined)
  assert.equal(pincers.status().started,2)
  pincers.update(3.199,target)
  assert.equal(pincers.status().started,2)
  assert.equal(pincers.status().weapon,undefined)
  assert.deepEqual(hits,[8,8,8,8,14,14])
  pincers.update(.001,target)
  assert.equal(pincers.status().started,3)
  assert.equal(pincers.status().weapon,'laser','The next cycle starts after 3.2 s of quiet')
  assert.equal(mortarShells().length,0)

  pincers.reset()
  hits.length=0
  const jumping = {...target,y:45.66}
  pincers.update(trackingTime,jumping)
  for(let i=0;enemyMines().length && i<120;i++) pincers.update(.025,jumping)
  assert.equal(pincers.status().weapon,undefined,'The pair can finish without a hit')
  assert.deepEqual(hits,[8,8,8,8],'A jump clears both mines')
  pincers.reset()

  console.log('Passed: isolated Pincers remains selectable, with four laser ticks, a jumpable mine pair and a 3.2 s pause.')

  // Isolate Double Barrier.
  const doubleBarrier = sandbox.testNewTurrets(testTarget,['doubleBarrier'])
  const barrierTarget = {x:23,y:45,z:61.5}
  const stand = dt => doubleBarrier.update(dt,barrierTarget)
  hits.length=0
  stand(.001)
  assert.equal(enemyMines().length,2)
  assert.equal(doubleBarrier.status().weapon,'mine')
  const mineWarningSource = doubleBarrier.status().source
  assert(laneClearance(mineWarningSource,barrierTarget)>4.15,'Marker starts on the visible minelayer')
  assert.equal(mortarShells().length,0)
  const doubleBeam = namedAll('Phase2_Enemy_Laser').at(-1)
  let oneMineLeft = false
  for(let i=0;enemyMines().length && i<3000;i++) {
    stand(.001)
    assert(!Visible.get(doubleBeam).visible)
    if(enemyMines().length===1) oneMineLeft = true
    if(enemyMines().length>0) {
      assert.equal(doubleBarrier.status().weapon,'mine')
      assert.equal(mortarShells().length,0,'Mortar waits while either mine is still active')
    }
  }
  assert(oneMineLeft,'The fixture observes one mine finishing before the other')
  assert.equal(enemyMines().length,0)
  assert.deepEqual(hits,[14,14])
  assert.equal(mortarShells().length,1,'First shell launches as the second mine disappears')
  assert.equal(doubleBarrier.status().weapon,'mortar')
  assert(len(sub(doubleBarrier.status().source,mineWarningSource))>1,'Marker moves to a different turret')
  const mortarElapsed = doubleBarrier.status().elapsed
  stand(lastImpactAt-mortarElapsed-.001)
  assert.equal(doubleBarrier.status().weapon,'mortar')
  assert.equal(mortarShells().length,1)
  assert.deepEqual(hits,[14,14,16,16],'No pause while the last shell is still flying')
  stand(.001)
  assert.equal(mortarShells().length,0)
  assert.deepEqual(hits,[14,14,16,16,16])
  assert.equal(doubleBarrier.status().weapon,undefined)
  assert.equal(doubleBarrier.status().source,undefined)
  assert.equal(doubleBarrier.status().started,2)
  stand(3.199)
  assert.equal(doubleBarrier.status().weapon,undefined)
  assert.equal(doubleBarrier.status().started,2)
  assert.equal(enemyMines().length,0)
  assert.deepEqual(hits,[14,14,16,16,16],'The quiet phase has no further damage')
  stand(.001)
  assert.equal(doubleBarrier.status().started,3)
  assert.equal(doubleBarrier.status().weapon,'mine')
  assert.equal(enemyMines().length,2,'The next pair launches after exactly 3.2 s')
  doubleBarrier.reset()

  console.log('Passed: isolated Double Barrier waits for both mines before starting the mortar volley.')

  // Move the eye into an initially clear lane after both mines have started moving.
  hits.length=0
  doubleBarrier.update(.87,barrierTarget)
  const detourPair = enemyMines()
  assert.equal(detourPair.length,2)
  assert(detourPair.every(id=>pos(id).y===45))
  const beforeTurn = pos(detourPair[0])
  const direct = {x:barrierTarget.x-beforeTurn.x,z:barrierTarget.z-beforeTurn.z}
  const directLength = Math.hypot(direct.x,direct.z)
  assert(directLength>10)
  mineTestEye = {x:beforeTurn.x+direct.x/2,y:eyeHome.y,z:beforeTurn.z+direct.z/2}
  assert(laneClearance(beforeTurn,barrierTarget)<.001)
  const previous = new Map(detourPair.map(id=>[id,pos(id)]))
  let wentAround = false
  let continuedBeyondEye = false
  for(let i=0;i<220 && enemyMines().length;i++) {
    doubleBarrier.update(.01,barrierTarget)
    for(const id of enemyMines()) {
      const at = pos(id)
      assert(laneClearance(previous.get(id),at)>=2.65+.340485-1e-6,'A moving mine never crosses the eye hitbox')
      if(id===detourPair[0]) {
        const lateral = Math.abs((at.x-beforeTurn.x)*direct.z-(at.z-beforeTurn.z)*direct.x)/directLength
        const along = ((at.x-beforeTurn.x)*direct.x+(at.z-beforeTurn.z)*direct.z)/directLength
        if(lateral>1 && along>0 && along<directLength) wentAround = true
        if(along>directLength/2+1) continuedBeyondEye = true
      }
      previous.set(id,at)
    }
  }
  assert(wentAround&&continuedBeyondEye,'A mine takes an arc around a newly obstructed lane and continues past the eye')
  assert(hits.includes(14),'Rerouting preserves the chase and contact damage')
  doubleBarrier.reset()
  mineTestEye=eyeHome
  console.log('Passed: Coliseum mines select open turrets and arc around the eye if it crosses their lane.')

  // Isolate Carpet and check its two volleys.
  const carpet = sandbox.testNewTurrets(testTarget,['carpet'])
  const carpetBeam = namedAll('Phase2_Enemy_Laser').at(-1)
  hits.length=0
  carpet.update(.001,target)
  for(const [volley,mount] of ['01','02'].entries()) {
    const before = carpet.status()
    assert.equal(before.weapon,'mortar')
    assert.equal(before.started,volley+1)
    assertPoint(before.source,warningSource(mount),'The current volley uses the expected mount')
    assert.equal(mortarShells().length,1,'Each volley opens with one launch')
    carpet.update(lastImpactAt-before.elapsed-.001,target)
    assert.equal(carpet.status().started,volley+1,'The next phase waits for the last explosion')
    assertPoint(carpet.status().source,warningSource(mount),'The warning stays on the firing turret')
    assert.equal(mortarShells().length,1,'The final shell is still in flight')
    const outgoing = mortarShells()[0]
    assert.deepEqual(hits,Array(volley*3+2).fill(16))
    carpet.update(.001,target)
    assert(!mortarShells().includes(outgoing),'The final shell detonates at the transition')
    assert.deepEqual(hits,Array((volley+1)*3).fill(16))
    assert.equal(enemyMines().length,0)
    assert(!Visible.get(carpetBeam).visible)
  }
  assert.equal(mortarShells().length,0)
  assert.equal(carpet.status().weapon,undefined)
  assert.equal(carpet.status().source,undefined)
  carpet.update(3.199,target)
  assert.equal(carpet.status().started,2)
  assert.equal(carpet.status().weapon,undefined)
  assert.equal(mortarShells().length,0)
  assert.deepEqual(hits,Array(6).fill(16))
  carpet.update(.001,target)
  assert.equal(carpet.status().started,3,'The next cycle starts after exactly 3.2 s of quiet')
  assert.equal(carpet.status().weapon,'mortar')
  assertPoint(carpet.status().source,warningSource('03'),'The new cycle advances to the next mount')
  assert.equal(mortarShells().length,1)
  carpet.reset()

  const schedule = sandbox.testNewTurrets(testTarget)
  const expectedByRound = [
    ['clamp','pincers'],
    ['pincers','clamp','pincers'],
    ['doubleBarrier','pincers','doubleBarrier'],
    ['carpet','clamp','doubleBarrier']
  ]
  const expectedAttacks = {
    clamp:['mortar','laser'], pincers:['laser','mine'],
    doubleBarrier:['mine','mortar'], carpet:['mortar','mortar']
  }

  function finishPattern(pattern) {
    for(const [index,weapon] of expectedAttacks[pattern].entries()) {
      const status = schedule.status()
      assert.equal(status.pattern,pattern)
      assert.equal(status.weapon,weapon)
      assert(status.source,'An attack identifies the firing turret')
      if(weapon==='mine') {
        for(let i=0;i<120 && schedule.status().weapon==='mine';i++) schedule.update(.025,target)
        assert.equal(enemyMines().length,0,'The next phase waits for both mines')
      } else {
        const length = weapon==='mortar'?lastImpactAt:trackingTime
        schedule.update(length-status.elapsed,target)
        const nextShell = expectedAttacks[pattern][index+1]==='mortar'?1:0
        assert.equal(mortarShells().length,nextShell,'Only the new volley may have a shell in flight')
      }
    }
    assert.equal(schedule.status().pattern,pattern)
    assert.equal(schedule.status().weapon,undefined)
    assert.equal(schedule.status().source,undefined)
  }

  function finishQuiet(next) {
    const status = schedule.status()
    const hitCount = hits.length
    schedule.update(3.2-status.elapsed-.001,target)
    assert.equal(schedule.status().pattern,status.pattern)
    assert.equal(schedule.status().weapon,undefined)
    assert.equal(schedule.status().started,status.started)
    assert.equal(hits.length,hitCount,'No turret damage during the 3.2 s quiet phase')
    schedule.update(.001,target)
    assert.equal(schedule.status().pattern,next)
    assert.equal(schedule.status().started,status.started+1)
  }

  for(const [index,sequence] of expectedByRound.entries()) {
    simulatedRound=index+1
    schedule.reset()
    schedule.update(.001,target)
    for(const [i,pattern] of sequence.entries()) {
      finishPattern(pattern)
      finishQuiet(sequence[(i+1)%sequence.length])
    }
  }

  // Change rounds during a volley, an active laser and a live mine pair.
  simulatedRound=1
  schedule.reset()
  schedule.update(.2,target)
  assert.equal(mortarShells().length,1)
  simulatedRound=2
  schedule.update(.1,target,Infinity)
  assert.equal(schedule.status().pattern,undefined)
  assert.equal(mortarShells().length,0,'The previous volley is cancelled on the HP boundary')
  schedule.update(.15,target,.1)
  assert.equal(schedule.status().pattern,'pincers')
  assert(Math.abs(schedule.status().elapsed-.05)<1e-6,'Only elapsed time after the respite reaches the new pattern')
  schedule.update(1,target)
  const scheduleBeam=namedAll('Phase2_Enemy_Laser').at(-1)
  assert(Visible.get(scheduleBeam).visible)
  assert.equal(Transform.get(scheduleBeam).scale.x,laserTiming.fireWidth)
  simulatedRound=3
  schedule.update(.025,target,Infinity)
  assert(!Visible.get(scheduleBeam).visible,'An active laser stops immediately')
  schedule.update(.025,target)
  assert.equal(schedule.status().pattern,'doubleBarrier')
  assert.equal(enemyMines().length,2)
  simulatedRound=4
  schedule.update(.025,target,Infinity)
  assert.equal(enemyMines().length,0,'The live mine pair is removed')
  schedule.update(.025,target)
  assert.equal(schedule.status().pattern,'carpet')
  fightRunning=false
  schedule.update(.025,target)
  assert.equal(schedule.status().pattern,undefined)
  assert.equal(schedule.status().started,0)
  assert.equal(mortarShells().length,0)
  fightRunning=true
  simulatedRound=1
  schedule.update(.025,target)
  assert.equal(schedule.status().pattern,'clamp','A reset starts from the first round entry')
  schedule.reset()

  // The scene clears the current pattern at each HP boundary and resumes actual pursuit.
  pose(30,64,45)
  await restartExam()
  for(let i=0;i<16;i++) await tick(.025)
  assert.equal(enemy.status().weapon,'mortar')
  assert.equal(mortarShells().length,1)
  assert(hud().includes('ATTACK: MORTAR'))
  const realBeam = namedAll('Phase2_Enemy_Laser')[0]
  const visibleWarnings = () => hud().some(label=>label==='!'||label==='! BEHIND !'||label.startsWith('ATTACK: '))
  for(const [gun,nextRound,pattern,shield] of [
    ['laser',2,'pincers','Laser'],
    ['laser',3,'doubleBarrier','Mine'],
    ['mine',4,'carpet','Mortar']
  ]) {
    assert(visibleWarnings())
    bossExam.hit(gun,100)
    assert.equal(eyeStatus().round,nextRound)
    assert.equal(eyeStatus().phase,'returning')
    await tick(.025)
    assert.equal(enemy.status().started,0)
    assert.equal(enemy.status().source,undefined)
    assert(!Visible.get(realBeam).visible)
    assert(!visibleWarnings(),'The HUD warning is hidden on the transition frame')
    for(const suffix of ['Mortar_Marker','Mortar_Contact','Mortar_Projectile','Crawler_Mine','Mine_Lock']) {
      assert.equal(namedAll('Phase2_Enemy_'+suffix).length,0,'The transition clears '+suffix)
    }
    const distanceHome = Math.hypot(pos(eye).x-eyeHome.x,pos(eye).z-eyeHome.z)
    await tick(distanceHome/2.2+1.9)
    assert.equal(eyeStatus().phase,'respite')
    assertPoint(pos(eye),eyeHome,'The eye stands at the centre during the respite')
    assert.equal(enemy.status().started,0,'The turrets stay quiet throughout the respite')
    await tick(eyeStatus().phaseLeft)
    assert.equal(eyeStatus().phase,'combat')
    assert.equal(eyeStatus().phaseLeft,0)
    assert.equal(enemy.status().pattern,pattern)
    assertBarriers(shield)
    assertPoint(pos(eye),eyeHome,'The respite ends at the centre')
    await tick(.1)
    assertPoint(pos(eye),{...eyeHome,x:16.22},'The shielded eye immediately pursues the player in round '+nextRound)
    if(nextRound===2) {
      for(let i=0;i<38;i++) await tick(.025)
      assert(Visible.get(realBeam).visible)
      assert.equal(Transform.get(realBeam).scale.x,laserTiming.fireWidth)
    }
    if(nextRound===3) assert.equal(enemyMines().length,2)
  }
  await restartExam()
  assert.equal(eyeStatus().round,1)
  await tick(.025)
  assert.equal(enemy.status().pattern,'clamp')
  assert.equal(enemy.status().started,1)
  console.log('Passed: four-round schedules, 3.2 s within-round pauses, immediate hazard and HUD cleanup, and pursuit resumes in rounds 2–4.')

  assert.deepEqual(runtimeErrors,[])
  console.log('Passed: 3/2/1 weapon choices, exclusive boss attacks, all three physical weapons through moving armor, cooldowns, final boss victory, defeat cleanup, and restart.')
}

run().then(()=>process.stdout.write('',()=>process.exit(0)),error=>{
  console.error(error)
  process.stderr.write('',()=>process.exit(1))
})
