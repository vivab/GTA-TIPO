import test from 'node:test'
import { pick } from '../src/impact.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Scene, Vector3 as V } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import R from '@dimforge/rapier3d-compat'
import { Person } from '../src/person.js'

await R.init()
const file = readFileSync('public/actor.glb')
const end = 20 + file.readUInt32LE(12)
const gltf = JSON.parse(file.subarray(20, end))
// Node runs the production skeleton and physics without loading GPU textures.
gltf.materials = gltf.materials.map(({ name }) => ({ name }))
gltf.buffers[0].uri = 'data:application/octet-stream;base64,' + file.subarray(end + 8).toString('base64')
globalThis.ProgressEvent = class {}
globalThis.document = {
  createElement: () => ({
    getContext: () => ({
      createRadialGradient: () => ({ addColorStop() {} }),
      fillRect() {},
    }),
  }),
}
function near(actual, want, epsilon = 0.025) {
  assert.ok(Math.abs(actual - want) < epsilon, actual + ' expected near ' + want)
}
async function create() {
  const { scene } = await new GLTFLoader().parseAsync(JSON.stringify(gltf), '')
  const world = new R.World({ x: 0, y: -9.81, z: 0 })
  world.numSolverIterations = 8
  world.createCollider(R.ColliderDesc.cuboid(10, 0.1, 10).setTranslation(0, -0.1, 0))
  const npc = new Person(new Scene(), scene, world, R, [])
  const step = (count, cam = new V(0, 1.47, 2.77)) => {
    for (let i = 0; i < count; i++) {
      npc.tick(1 / 60, cam)
      world.step()
      npc.sync()
    }
  }
  return { npc, step, world }
}
test('18 links with 80 kg of mass and stable foot support', async () => {
  const { npc, step, world } = await create()
  step(240)
  assert.equal(npc.body.parts.length, 18)
  near(
    npc.body.parts.reduce((n, p) => n + p.body.mass(), 0),
    80,
  )
  for (const name of ['head', 'pelvis', 'hand_l', 'foot_l', 'calf_r']) {
    const p = npc.b[name].getWorldPosition(new V())
    console.log(name, p.toArray())
  }
  near(npc.b.head.getWorldPosition(new V()).y, 1.62)
  near(npc.b.foot_l.getWorldPosition(new V()).y, 0.09)
  assert.ok(npc.body.parts.every(({ body }) => body.isDynamic()))
  world.free()
})
test('compensating step, stress, sound and personal space', async () => {
  const { npc, step, world } = await create()
  step(10)
  npc.push(new V(0, 0, -1), 0.7)
  step(20)
  assert.equal(npc.phase, 'stumble')
  assert.ok(npc.state.balance < 0.9 && npc.state.stress > 0)
  assert.ok(npc.root.position.z < -0.08)
  step(90)
  assert.equal(npc.phase, 'idle')
  npc.reset()
  step(30, new V(0, 1.5, 0.51))
  assert.ok(npc.root.position.z < -0.1)
  npc.hear(new V(3, 1, 0))
  step(30)
  assert.ok(npc.root.rotation.y > 0.4)
  world.free()
})
test('opposite impacts give opposite falls, followed by recovery', async () => {
  const { npc, step, world } = await create()
  for (const dir of [new V(0, 0, -1), new V(0, 0, 1), new V(-1, 0, 0), new V(1, 0, 0)]) {
    npc.reset()
    step(40)
    npc.push(dir, 2.4, 'spine_03')
    step(105)
    assert.equal(npc.phase, 'fall')
    const hip = npc.b.pelvis.getWorldPosition(new V())
    console.log('impact', dir.toArray(), hip.toArray())
    assert.ok(hip.y < 0.46 && hip.y > 0 && hip.dot(dir) > 0.3)
    step(310) // Includes recovery from the secondary floor impact.
    assert.equal(npc.phase, 'idle')
    near(npc.b.head.getWorldPosition(new V()).y, 1.62, 0.06)
  }
  world.free()
})
test('blink, breathing, fingers and defensive IK', async () => {
  const { npc, step, world } = await create()
  const z = npc.b.index_02_l.rotation.z
  step(125)
  assert.ok(npc.root.getObjectByName('Skin').morphTargetInfluences[0] > 0.8)
  assert.notEqual(npc.b.spine_03.scale.z, 1)
  assert.notEqual(npc.b.index_02_l.rotation.z, z)
  step(10, new V(0, 1.5, 0.4))
  assert.ok(npc.guard > 0.7)
  const arm = npc.b.hand_l.getWorldPosition(new V())
  assert.ok(arm.y > 0.97)
  npc.reset()
  npc.root.position.x = -6.55
  npc.pose(0, new V(-6.55, 1.5, 2))
  npc.body.follow(true)
  npc.push(new V(-1, 0, 0), 0.7)
  step(12, new V(-6.55, 1.5, 2))
  assert.equal(npc.support[-1].weight, 0) // No invisible wall to lean on.
  world.free()
})
test('approaching prop triggers a defensive response and impact', async () => {
  const { npc, step, world } = await create()
  const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, 1.56, 1.04))
  const col = world.createCollider(R.ColliderDesc.ball(0.17).setMass(2), body)
  npc.props.push({ body, col, size: 0.17 })
  body.setLinvel(new V(0, 0, -6), true)
  step(8)
  assert.ok(npc.guard > 0.3)
  assert.equal(npc.trauma.last, null)
  step(1)
  assert.equal(npc.trauma.last.source, 'ball')
  assert.ok(npc.state.balance < 0.9)
  world.free()
})
function headRay(npc, x, y) {
  const bone = npc.b.head
  const to = bone.localToWorld(new V(x, y - 1.6347, 0.1))
  const from = bone.localToWorld(new V(x, y - 1.6347, 0.74))
  return pick(npc.root, from, to.sub(from))
}
test('surface hit follows the actual face and preserves its bind coordinates', async () => {
  const { npc, step, world } = await create()
  step(25)
  for (const [x, y, key] of [
    [0, 1.635, 'nose'],
    [-0.031, 1.673, 'eye_r'],
    [0.03, 1.673, 'eye_l'],
    [0, 1.604, 'teeth'],
    [0, 1.596, 'lips'],
    [0, 1.575, 'jaw'],
    [0, 1.709, 'forehead'],
    [0.073, 1.65, 'ear_l'],
    [-0.073, 1.65, 'ear_r'],
    [0.042, 1.645, 'cheek_l'],
    [0, 1.544, 'neck'],
  ]) {
    const hit = headRay(npc, x, y)
    assert.equal(hit?.key, key)
    near(hit.point.x, x, 0.003)
    near(hit.point.y, y, 0.004)
  }
  assert.equal(pick(npc.root, new V(0, 1.7, 3), new V(0, 0, -1)), null)
  world.free()
})
test('independent zones, blink asymmetry and a full reset', async () => {
  const { npc, step, world } = await create()
  step(10)
  const dir = new V(0, 0, -1)
  for (let i = 1; i <= 4; i++) {
    const hit = headRay(npc, 0.029, 1.672)
    assert.equal(npc.strike(hit, dir).stage, i)
    assert.equal(npc.strike(hit, dir), null)
    // A bleeding wound stays covered longer than a bruise.
    step(i === 3 ? 580 : 184)
  }
  const influences = npc.root.getObjectByName('Skin').morphTargetInfluences
  assert.ok(influences[0] > influences[2])
  assert.equal(npc.trauma.level('eye_r'), 0)
  assert.equal(npc.trauma.marks.length, 1)
  npc.reset()
  assert.equal(npc.skin.uniforms.markCount.value, 0)
  assert.equal(npc.trauma.regions.size, 0)
  world.free()
})
test('knockdown and knockout have distinct consciousness and recovery times', async () => {
  const { npc, step, world } = await create()
  for (const [key, power, kind] of [
    ['chest', 1, 'kd'],
    ['nose', 1, 'ko'],
  ]) {
    npc.reset()
    step(20)
    const hit = () =>
      key === 'nose' ? headRay(npc, 0, 1.633) : pick(npc.root, new V(0, 1.3, 1), new V(0, 0, -1))
    for (let i = 0; i < 2; i++) {
      const target = hit()
      assert.equal(target?.zone, key)
      npc.strike(target, new V(0, 0, -1), power)
      step(26)
    }
    assert.equal(npc.phase, 'fall')
    assert.equal(npc.trauma.down, kind)
    assert.equal(npc.state.consciousness === 0, kind === 'ko')
    step(310)
    assert.equal(npc.phase, kind === 'ko' ? 'fall' : 'idle')
    step(370)
    assert.equal(npc.phase, 'idle')
    assert.ok(npc.state.consciousness > 0.5)
  }
  world.free()
})
test('the jaw and the tooth chip are restored with the actor', async () => {
  const { npc, step, world } = await create()
  step(15)
  for (let i = 0; i < 3; i++) {
    const hit = headRay(npc, 0.002, 1.604)
    assert.equal(hit.zone, 'teeth')
    npc.strike(hit, new V(0, 0, -1), 0)
    step(184)
  }
  assert.ok(Math.abs(npc.skin.chip.value) === 1)
  assert.ok(npc.root.getObjectByName('Teeth').morphTargetInfluences[0] > 0.4)
  npc.reset()
  assert.equal(npc.skin.chip.value, 0)
  assert.equal(npc.root.getObjectByName('Teeth').morphTargetInfluences[0], 0)
  world.free()
})

test('strikes on the ground delay recovery and a strong hit interrupts an active get-up', async () => {
  const { npc, step, world } = await create()
  step(10)
  npc.push(new V(0, 0, -1), 2.1)
  step(102)
  const strike = (power = 0) => {
    const center = npc.b.spine_03.getWorldPosition(new V())
    const hit = pick(npc.root, center.add(new V(0, 1.35, 0)), new V(0, -1, 0))
    assert.ok(hit)
    assert.ok(npc.strike(hit, new V(0, -1, 0), power))
  }
  for (let i = 0; i < 4; i++) {
    strike()
    step(64)
    assert.equal(npc.phase, 'fall')
    assert.ok(npc.riseDelay > 0)
    assert.ok(npc.b.pelvis.getWorldPosition(new V()).y < 0.43)
  }
  step(120)
  assert.equal(npc.phase, 'rise')
  const hip = npc.b.pelvis.getWorldPosition(new V())
  strike(1)
  assert.equal(npc.phase, 'fall')
  assert.ok(npc.body.parts.every(({ body }) => body.isDynamic()))
  step(1)
  assert.ok(hip.distanceTo(npc.b.pelvis.getWorldPosition(new V())) < 0.1)
  // Include the seated pause after repeated hits.
  step(455)
  assert.equal(npc.phase, 'idle')
  world.free()
})

test('an actual hit by a box or a tumbling rod injures the body once, a near miss does not', async () => {
  for (const type of ['box', 'rod', 'miss']) {
    const { npc, step, world } = await create()
    step(15)
    const rod = type === 'rod'
    const body = world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(type === 'miss' ? 1.1 : 0, 1.46, 1.6)
        .setCcdEnabled(true),
    )
    const col = world.createCollider(
      (rod ? R.ColliderDesc.capsule(0.43, 0.05) : R.ColliderDesc.cuboid(0.38, 0.37, 0.38)).setMass(
        rod ? 3.8 : 12,
      ),
      body,
    )
    npc.props.push({ body, col, size: rod ? 0.105 : 0.37, type })
    let count = 0
    npc.onImpact = () => count++
    body.setLinvel(new V(0, 0, -7.7), true)
    if (rod) body.setAngvel(new V(2, 0, 0), true)
    step(25)
    if (type === 'miss') {
      assert.equal(count, 0)
      assert.equal(npc.state.pain, 0)
    } else {
      assert.equal(count, 1, type)
      assert.equal(npc.trauma.last.source, type)
      assert.ok(npc.state.pain > 0.07)
      assert.ok(npc.trauma.last.stage >= 2)
    }
    world.free()
  }
})
test('conscious falling NPC reaches for a nearby rail, grips briefly and releases', async () => {
  const { npc, step, world } = await create()
  npc.supports.push({
    fixed: true,
    col: world.createCollider(
      R.ColliderDesc.cuboid(0.033, 0.033, 0.69).setTranslation(-0.76, 0.94, -1.03),
    ),
  })
  step(20)
  npc.push(new V(0, 0, -1), 2.0)
  let reached = 0,
    latched = 0
  for (let i = 0; i < 85; i++) {
    step(1)
    if (npc.grip.current) reached++
    if (npc.grip.current?.latched) latched++
  }
  console.log({ reached, latched })
  assert.ok(reached > 0 && latched > 1)
  assert.equal(npc.grip.current, null)
  npc.reset()
  step(10)
  npc.push(new V(0, 0, -1), 2.0)
  npc.trauma.sleep = 5
  step(9)
  assert.equal(npc.grip.current, null)
  world.free()
})

test('the hand grips the rim of a loose crate and lets go when the player picks it up', async () => {
  const { npc, step, world } = await create()
  const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0.85, 0.37, -0.95))
  const col = world.createCollider(R.ColliderDesc.cuboid(0.38, 0.37, 0.38).setMass(12), body)
  const crate = { type: 'box', body, col, size: 0.37 }
  npc.props.push(crate)
  step(30)
  npc.push(new V(0, 0, -1), 2)
  let peak = 0
  for (let i = 0; i < 32; i++) {
    step(1)
    if (npc.grip.current?.latched) peak = Math.max(peak, new V().copy(body.linvel()).length())
    if (peak > 0.025 && i >= 21) break
  }
  console.log('crate peak speed', peak)
  assert.equal(npc.grip.current?.latched, true)
  assert.equal(npc.grip.current.p, crate)
  assert.ok(peak > 0.025)
  crate.held = true
  step(2)
  assert.equal(npc.grip.current, null)
  world.free()
})

test('a prop hitting a prone body postpones getting up even while the fist is on cooldown', async () => {
  const { npc, step, world } = await create()
  step(20)
  npc.push(new V(0, 0, -1), 2)
  step(96)
  const chest = npc.b.spine_03.getWorldPosition(new V())
  const body = world.createRigidBody(
    R.RigidBodyDesc.dynamic()
      .setTranslation(chest.x, chest.y + 0.65, chest.z)
      .setCcdEnabled(true),
  )
  const col = world.createCollider(R.ColliderDesc.ball(0.17).setMass(1.8), body)
  npc.props.push({ type: 'ball', body, col, size: 0.17 })
  body.setLinvel(new V(0, -4, 0), true)
  npc.trauma.wait = 0.25
  step(12)
  assert.equal(npc.trauma.last?.source, 'ball')
  assert.ok(npc.riseDelay > 2)
  step(60)
  assert.equal(npc.phase, 'fall')
  world.free()
})
test('neck and head stay within the parent joint stops during ragdoll', async () => {
  const { npc, step, world } = await create()
  step(20)
  npc.push(new V(0, 0, -1), 2)
  const { Quaternion, Euler } = await import('three')
  for (let i = 0; i < 105; i++) {
    if (i % 20 === 0) npc.body.parts[5].body.setAngvel(new V(32, 70, -42), true)
    step(1)
    for (const { body, parent, name, off } of npc.body.parts) {
      if (!body.isDynamic() || !/^upperarm|^thigh/.test(name)) continue
      const dir = off
        .clone()
        .normalize()
        .applyQuaternion(new Quaternion().copy(body.rotation()))
        .applyQuaternion(new Quaternion().copy(parent.body.rotation()).invert())
      assert.ok(dir.z >= (name.startsWith('upperarm') ? -0.551 : -0.381), name)
    }
    for (const { body, parent, limit } of npc.body.parts.slice(4, 6)) {
      const q = new Quaternion()
        .copy(parent.body.rotation())
        .invert()
        .multiply(new Quaternion().copy(body.rotation()))
      const a = new Euler().setFromQuaternion(q, 'YXZ')
      for (const [j, k] of ['x', 'y', 'z'].entries()) assert.ok(Math.abs(a[k]) <= limit[j] + 0.001)
    }
  }
  world.free()
})
test('lasting injuries limit recovery to sitting, then lying, with death and manual reset', async () => {
  const { npc, step, world } = await create()
  step(30)
  const hit = pick(npc.root, new V(0, 1.3, 1), new V(0, 0, -1))
  const add = (count) => {
    for (let i = 0; i < count; i++) {
      npc.strike({ ...hit, world: npc.b.spine_03.getWorldPosition(new V()) }, new V(0, -1, 0), 1)
      step(22)
    }
  }
  add(10)
  assert.equal(npc.health.sit, false)
  add(30)
  step(850)
  assert.equal(npc.phase, 'sit')
  assert.ok(npc.b.pelvis.getWorldPosition(new V()).y < 0.3)
  assert.ok(npc.trauma.marks.some((m) => m.cloth))
  add(22)
  step(850)
  assert.equal(npc.phase, 'fall')
  assert.equal(npc.health.dead, false)
  add(36)
  step(700)
  assert.equal(npc.health.dead, true)
  assert.equal(npc.state.consciousness, 0)
  npc.reset()
  assert.equal(npc.health.chance, 100)
  world.free()
})

test('locomotion keeps the animation root near the physical body at a barrier', async () => {
  const { npc, step, world } = await create()
  world.createCollider(R.ColliderDesc.cuboid(1, 1.1, 0.12).setTranslation(0, 1.1, 1.5))
  npc.hostile = true
  npc.enemy = new V(0, 1.4, 4)
  for (let i = 0; i < 240; i++) {
    step(1)
    const hip = npc.b.pelvis.getWorldPosition(new V())
    assert.ok(hip.sub(npc.root.position).setY(0).length() < 0.32)
  }
  assert.ok(npc.root.position.z < 1.65)
  assert.ok(npc.b.pelvis.getWorldPosition(new V()).z < 1.4)
  assert.ok(npc.walk < 0.25)
  world.free()
})

test('coordinated foot placement keeps a planted foot still while alternating steps', async () => {
  const { npc, step, world } = await create()
  npc.hostile = true
  npc.enemy = new V(0, 1.4, 6)
  const steps = { 1: 0, '-1': 0 }
  for (let i = 0; i < 230; i++) {
    const snapshot = Object.fromEntries(
      [1, -1].map((k) => [k, { phase: npc.plants[k].phase, point: npc.plants[k].point.clone() }]),
    )
    step(1)
    assert.ok([1, -1].some((k) => npc.plants[k].phase === 1))
    for (const k of [1, -1]) {
      const foot = npc.plants[k]
      if (foot.phase === 0 && snapshot[k].phase === 1) steps[k]++
      if (foot.phase === 1 && snapshot[k].phase === 1)
        near(foot.point.distanceTo(snapshot[k].point), 0, 0.00001)
    }
  }
  assert.ok(npc.root.position.z > 3)
  assert.ok(steps[1] > 4 && steps[-1] > 4)
  assert.ok(Math.abs(steps[1] - steps[-1]) <= 1)
  world.free()
})

test('the meadow stays flat across the old stair footprint', async () => {
  const { npc, step, world } = await create()
  const { ground } = await import('../src/room.js')
  npc.home = new V(4.1, 0, 0.2)
  npc.reset()
  npc.hostile = true
  npc.enemy = new V(4.1, 1.3, -4.6)
  step(300)
  assert.ok(npc.root.position.z < -2)
  near(npc.root.position.y, 0)
  assert.equal(ground(4.1, -4), 0)
  world.free()
})
test('get-up recenters without a pose snap and hands off to dynamic bodies', async () => {
  const { npc, step, world } = await create()
  const tracked = ['pelvis', 'head', 'foot_l', 'foot_r', 'hand_l', 'hand_r']
  step(40)
  npc.push(new V(1, 0, 0), 2.4)
  let reached = false,
    resumed = false
  for (let i = 0; i < 420; i++) {
    const before = npc.phase
    const points = tracked.map((key) => npc.b[key].getWorldPosition(new V()))
    step(1)
    if (before === 'fall' && npc.phase === 'rise') {
      reached = true
      for (let j = 0; j < tracked.length; j++)
        assert.ok(points[j].distanceTo(npc.b[tracked[j]].getWorldPosition(new V())) < 0.1)
    }
    if (before === 'rise' && npc.phase === 'rise')
      for (let j = 0; j < tracked.length; j++)
        assert.ok(points[j].distanceTo(npc.b[tracked[j]].getWorldPosition(new V())) < 0.12)
    if (before === 'rise' && npc.phase === 'idle') {
      resumed = true
      assert.ok(npc.body.parts.every(({ body }) => body.isDynamic()))
      assert.equal(npc.pendingResume, false)
    }
  }
  assert.ok(reached && resumed)
  const pos = npc.root.position.clone()
  npc.tick(0, new V())
  assert.equal(pos.distanceTo(npc.root.position), 0)
  world.free()
})
test('fractures accumulate independently, disable support and clear on reset', async () => {
  const { npc, step, world } = await create()
  const { identify } = await import('../src/impact.js')
  const damage = (point, count) => {
    const region = identify(point)
    for (let i = 0; i < count; i++) {
      const hit = {
        ...region,
        point,
        world: npc.b[region.bone].getWorldPosition(new V()),
        normal: new V(0, 0, 1),
        surface: 'Skin',
      }
      npc.strike(hit, new V(0, 0, -1), 1)
      step(18)
    }
  }
  step(21)
  const arm = new V(0.38, 1.3, 0)
  damage(arm, 5)
  assert.equal(npc.health.fractures.size, 0)
  damage(arm, 12)
  assert.equal(npc.health.arms._l, true)
  assert.equal(npc.health.arms._r, false)
  damage(new V(-0.1, 0.33, 0), 17)
  assert.ok(npc.health.sit && npc.health.legs._r && !npc.health.prone)
  damage(new V(0.1, 0.33, 0), 17)
  assert.ok(npc.health.prone && !npc.health.dead)
  npc.reset()
  step(20)
  damage(new V(0, 1.72, 0.13), 24)
  assert.ok(npc.health.fractures.has('skull') && npc.trauma.sleep > 8)
  assert.equal(npc.health.dead, false)
  npc.reset()
  world.free()
})
test('conscious defense stops during a blackout and strength recovers gradually', async () => {
  const { npc, step, world } = await create()
  const { defend } = await import('../src/defense.js')
  step(20)
  npc.threat = 1
  defend(npc, [npc], 1 / 60)
  assert.ok(npc.defending)
  for (let i = 0; i < 4 && !npc.trauma.sleep; i++) {
    npc.strike(headRay(npc, 0, 1.633), new V(0, 0, -1), 1)
    step(26)
  }
  assert.equal(npc.trauma.down, 'ko')
  defend(npc, [npc], 1 / 60)
  assert.ok(!npc.defending)
  step(Math.floor(npc.trauma.sleep * 60) + 2)
  assert.ok(npc.state.consciousness > 0 && npc.state.consciousness < 0.08)
  const strength = npc.state.strength
  step(440)
  assert.ok(npc.state.strength > strength && npc.state.strength < 1)
  assert.equal(npc.phase, 'idle')
  world.free()
})
test('conscious victim can counter a nearby aggressive NPC from the ground', async () => {
  const { npc, world } = await create()
  const { fight } = await import('../src/actors.js')
  const { defend } = await import('../src/defense.js')
  const { scene } = await new GLTFLoader().parseAsync(JSON.stringify(gltf), '')
  const attacker = new Person(new Scene(), scene, world, R, [])
  attacker.hostile = true
  attacker.home = new V(2, 0, 1)
  attacker.reset()
  const actors = [npc, attacker],
    player = new V(0, 1.47, 2.77),
    dt = 1 / 60
  let swings = 0,
    covered = 0
  for (let i = 0; i < 1800; i++) {
    for (const n of actors) {
      fight(n, actors, dt)
      defend(n, actors, dt)
      n.tick(dt, player)
    }
    world.step()
    for (const n of actors) n.sync()
    if (npc.phase === 'fall' && npc.defending) covered++
    if (npc.counterTime > 0) swings++
    if (npc.trauma.sleep) assert.equal(npc.counterTime, 0)
    if (attacker.health.total > 0) break
  }
  console.log({ swings, covered, counterDamage: attacker.health.total })
  assert.ok(swings && covered && attacker.health.total > 0)
  world.free()
})
test('a passive body stays dead after contact until reset', async () => {
  const { npc, step, world } = await create()
  step(20)
  npc.trauma.regions.set('chest', { load: 151, stage: 4, zone: 'chest' })
  const hit = pick(npc.root, new V(0, 1.3, 1), new V(0, 0, -1))
  npc.strike(hit, new V(0, 0, -1), 1)
  step(180)
  assert.ok(npc.health.dead)
  const total = npc.health.total
  const center = npc.b.spine_03.getWorldPosition(new V())
  npc.strike({ ...hit, world: center }, new V(0, -1, 0), 1)
  step(720)
  assert.equal(npc.phase, 'fall')
  assert.equal(npc.state.consciousness, 0)
  assert.equal(npc.health.total, total)
  assert.equal(npc.trauma.sleep, Infinity)
  npc.reset()
  assert.equal(npc.health.dead, false)
  world.free()
})
test('droplets settle on the floor, persist and clear with the scene', async () => {
  const { Drops } = await import('../src/drops.js')
  const { npc, world } = await create()
  const drops = new Drops(new Scene(), npc)
  const hit = { stage: 4, charge: 1, world: new V(0, 1.5, 0), surface: 'Sport' }
  drops.splash(hit, new V(0, 0, -1))
  assert.ok(drops.flying.length > 1)
  const count = drops.flying.length
  for (let i = 0; i < 600; i++) drops.tick(1 / 60)
  assert.equal(drops.spots.count, count)
  assert.equal(drops.flying.length, 0)
  drops.reset()
  assert.equal(drops.spots.count, 0)
  world.free()
})
test('conscious recovery pauses seated, then returns to the feet', async () => {
  const { npc, step, world } = await create()
  step(20)
  npc.push(new V(0, 0, -1), 2.3)
  let frames = 0
  for (let i = 0; i < 420; i++) {
    step(1)
    if (npc.phase === 'sit') {
      frames++
      assert.ok(npc.b.pelvis.getWorldPosition(new V()).y < 0.26)
    }
  }
  assert.ok(frames > 35)
  assert.equal(npc.phase, 'idle')
  world.free()
})
test('wounds keep their locations, and a conscious NPC reaches and presses the injury', async () => {
  const { npc, step, world } = await create()
  const { careGoal } = await import('../src/care.js')
  step(20)
  const hit = pick(npc.root, new V(0.06, 1.31, 1), new V(0, 0, -1))
  const dir = new V(0, 0, -1)
  const first = npc.strike(hit, dir).mark
  const center = first.center.clone()
  step(60)
  const nearby = { ...hit, point: hit.point.clone().add(new V(0.024, 0, 0)) }
  npc.strike(nearby, dir)
  step(60)
  const deep = npc.strike(nearby, dir)
  assert.equal(deep.stage, 3)
  step(111)
  const goal = careGoal(npc, npc.care.hand)
  assert.ok(goal && goal.weight > 0.97)
  const distance = npc.b['hand' + npc.care.hand].getWorldPosition(new V()).distanceTo(goal.point)
  console.log('pressure distance', distance)
  assert.ok(distance < 0.16)
  assert.equal(deep.mark.fresh > 1.5, true)
  npc.trauma.tick(600)
  npc.face()
  assert.equal(npc.skin.uniforms.markCount.value, 2)
  assert.equal(first.center.distanceTo(center), 0)
  assert.ok(first.age >= 600)
  assert.ok(npc.trauma.marks.includes(first))
  world.free()
})
test('front teeth leave the mesh once each and settle on the floor', async () => {
  const { Drops } = await import('../src/drops.js')
  const { npc, step, world } = await create()
  npc.blood = new Drops(new Scene(), npc)
  step(15)
  const hit = headRay(npc, 0.002, 1.604)
  for (let i = 0; i < 6; i++) {
    npc.strike(hit, new V(0, 0, -1))
    step(30)
  }
  assert.equal(npc.skin.missing.value, 3)
  assert.equal(npc.trauma.last.tooth, 0)
  for (let i = 0; i < 200; i++) npc.blood.tick(1 / 60)
  assert.ok(npc.blood.teeth.every((t) => t.mesh.visible && t.rest))
  npc.reset()
  npc.blood.reset()
  assert.equal(npc.skin.missing.value, 0)
  assert.ok(npc.blood.teeth.every((t) => !t.mesh.visible))
  world.free()
})
test('dragging a wrist pulls the rest of the body and prevents recovery until release', async () => {
  const { npc, step, world } = await create()
  const { PerspectiveCamera } = await import('three')
  const { Carry } = await import('../src/carry.js')
  const camera = new PerspectiveCamera()
  camera.position.set(1, 1.42, 1.75)
  const carry = new Carry(camera, world, R, () => {})
  step(20)
  const wrist = npc.body.parts.find((p) => p.name === 'hand_l')
  const before = npc.body.center()
  carry.grab(wrist, npc)
  for (let i = 0; i < 250; i++) {
    carry.update(1 / 60)
    step(1)
  }
  assert.equal(npc.phase, 'fall')
  assert.equal(carry.actor, npc)
  assert.ok(npc.body.center().distanceTo(before) > 0.25)
  assert.ok(npc.body.parts.every(({ body }) => Number.isFinite(body.translation().y)))
  carry.grab(null)
  assert.equal(npc.grabbed, false)
  step(520)
  assert.equal(npc.phase, 'idle')
  world.free()
})
test('new marks cannot evict older ones even at the shader limit', async () => {
  const { Trauma, maxMarks } = await import('../src/impact.js')
  const t = new Trauma()
  const add = (i) =>
    t.record(
      {
        point: new V(i * 0.023, 1.34, 0.14),
        key: 'chest',
        zone: 'chest',
        normal: new V(0, 0, 1),
        bone: 'spine_03',
        surface: 'Sport',
      },
      0,
      { pain: 0, stress: 0, stamina: 1, fear: 0, aggression: 0, balance: 1, strength: 1, fatigue: 0 },
    )
  const first = add(0).mark
  for (let i = 1; i <= maxMarks + 5; i++) add(i)
  assert.equal(t.marks.length, maxMarks)
  assert.equal(t.marks[0], first)
  assert.equal(add(0).mark, first)
  assert.equal(first.center.x, 0)
})
test('player stops at a crate, slides along its face and can back out without camera shake', async () => {
  const { PlayerMotion } = await import('../src/movement.js')
  const world = new R.World(new V(0, -9.81, 0))
  const col = world.createCollider(R.ColliderDesc.cuboid(0.38, 0.37, 0.38).setTranslation(0, 0.37, 0))
  const box = { col }
  const movement = new PlayerMotion(R, [box], [])
  const run = new V(0, 0, -5)
  let p = new V(0, 1.47, 1.3)
  const move = (v = run, held = null) => {
    p = movement.step(p, v, [], held, false, 1 / 60)
  }
  for (let i = 0; i < 30; i++) move()
  near(p.z, 0.631, 0.002)
  const at = p.clone()
  for (let i = 0; i < 100; i++) move()
  assert.ok(at.distanceTo(p) < 0.0003 && Math.abs(movement.bob) < 0.0001)
  for (let i = 0; i < 4; i++) move(new V(3, 0, -3))
  assert.ok(p.x > 0.18 && p.z > 0.625)
  move(new V(0, 0, 4))
  assert.ok(p.z > 0.68)
  p.set(0, 1.47, 0.5)
  move(new V())
  near(p.z, 0.5)
  move(new V(0, 0, 4))
  assert.ok(p.z > 0.55)
  move(run, box)
  assert.ok(p.z < 0.5)
  world.free()
})
test('a friendly NPC targets an aggressor and leaves peaceful NPCs alone', async () => {
  const { npc, world } = await create()
  const { fight } = await import('../src/actors.js')
  async function add(x, z) {
    const { scene } = await new GLTFLoader().parseAsync(JSON.stringify(gltf), '')
    const n = new Person(new Scene(), scene, world, R, [])
    n.home = new V(x, 0, z)
    n.reset()
    return n
  }
  const ally = await add(1, 0)
  ally.friendly = true
  fight(ally, [npc, ally], 1 / 60)
  assert.equal(ally.enemy, null)
  const aggressor = await add(1, 1.52)
  aggressor.hostile = true
  const group = [npc, ally, aggressor]
  for (let i = 0; i < 240 && !aggressor.health.total; i++) {
    for (const a of group) {
      fight(a, group, 1 / 60)
      a.tick(1 / 60, new V(0, 1.47, 4))
    }
    world.step()
    for (const a of group) a.sync()
  }
  assert.ok(aggressor.health.total > 0)
  assert.equal(npc.health.total, 0)
  aggressor.trauma.sleep = 5
  fight(ally, group, 1 / 60)
  assert.equal(ally.enemy, null)
  assert.equal(ally.attackPoint, null)
  world.free()
})
test('fabric tears dry, then seeps only where repeatedly damaged', async () => {
  const { npc, world, step } = await create()
  const { Drops } = await import('../src/drops.js')
  const drops = new Drops(new Scene(), npc)
  step(15)
  const dir = new V(0, 0, -1)
  const hit = pick(npc.root, new V(0.06, 1.31, 1), dir)
  const record = (h) => npc.trauma.record(h, 0, npc.state)
  assert.equal(hit.surface, 'Sport')
  assert.equal(record(hit).event, 'Потёртость')
  assert.equal(record(hit).event, 'Разрыв ткани')
  for (let i = 0; i < 3; i++) {
    const dry = record(hit)
    assert.equal(dry.mark.stage, 2)
    drops.splash(dry, dir)
  }
  const seep = record(hit)
  assert.equal(seep.mark.stage, 3)
  drops.splash(seep, dir)
  assert.equal(drops.flying.length, 0)
  npc.trauma.tick(1)
  drops.tick(1 / 60)
  assert.equal(seep.mark.flowAge, 0)
  assert.equal(record({ ...hit, point: hit.point.clone().add(new V(-0.09, 0, 0)) }).mark.stage, 1)
  for (let i = 0; i < 900; i++) {
    npc.trauma.tick(1 / 60)
    drops.tick(1 / 60)
  }
  assert.ok(drops.spots.count > 10)
  const count = drops.spots.count
  for (let i = 0; i < 300; i++) {
    npc.trauma.tick(1 / 60)
    drops.tick(1 / 60)
  }
  assert.ok(drops.spots.count > count)
  world.free()
})
test('blade opens a cut, keeps dripping and does not add blunt fracture load', async () => {
  const { npc, world, step } = await create()
  const { Drops } = await import('../src/drops.js')
  const drops = new Drops(new Scene(), npc)
  step(20)
  const hit = { ...headRay(npc, 0.042, 1.645), weapon: 'knife' }
  const impact = npc.trauma.record(hit, 0, npc.state)
  assert.equal(impact.event, 'Порез')
  assert.equal(npc.trauma.regions.get(hit.key).blunt, 0)
  assert.ok(impact.mark.sharp)
  drops.splash(impact, new V(0, 0, -1))
  assert.ok(drops.flying.length >= 22)
  for (let i = 0; i < 1300; i++) {
    npc.trauma.tick(1 / 60)
    drops.tick(1 / 60)
  }
  const count = drops.spots.count
  for (let i = 0; i < 600; i++) {
    npc.trauma.tick(1 / 60)
    drops.tick(1 / 60)
  }
  assert.ok(drops.spots.count > count + 5)
  world.free()
})
test('mouth reaction pauses while unconscious and emits once from the face', async () => {
  const { npc, world, step } = await create()
  const { Drops } = await import('../src/drops.js')
  npc.blood = new Drops(new Scene(), npc)
  step(20)
  const mouth = headRay(npc, 0.002, 1.604)
  for (let i = 0; i < 3; i++) npc.trauma.record(mouth, 0, npc.state)
  npc.trauma.sleep = 2
  npc.state.consciousness = 0
  step(90)
  assert.equal(npc.blood.flying.length, 0)
  assert.equal(npc.trauma.spitPose, 0)
  step(175)
  assert.equal(npc.blood.flying.length, 17)
  assert.ok(npc.trauma.spitCooldown > 0)
  step(100)
  assert.equal(npc.blood.flying.length, 17)
  world.free()
})
test('server toggle, range, cover and defender priority', async () => {
  const { npc, world, step } = await create()
  const { PlayerTarget } = await import('../src/encounter.js')
  const { fight } = await import('../src/actors.js')
  const player = new PlayerTarget(new V(0, 1.47, 0.73))
  npc.hostile = true
  step(12)
  const advance = (count) => {
    for (let i = 0; i < count; i++) {
      fight(npc, [npc], 1 / 60, player)
      npc.tick(1 / 60, player.position, player.enabled)
      world.step()
      npc.sync()
    }
  }
  advance(30)
  assert.equal(npc.target, null)
  player.enabled = true
  const barrier = world.createCollider(R.ColliderDesc.cuboid(1, 1, 0.04).setTranslation(0, 1, 0.4))
  advance(32)
  assert.equal(npc.target, player)
  assert.equal(player.hits, 0)
  world.removeCollider(barrier, true)
  advance(70)
  assert.ok(player.hits >= 1 && player.recoil.length() > 0 && player.flash > 0)
  const ally = await create()
  ally.npc.friendly = true
  // Leave more than the target retention margin even after a lateral hop.
  ally.npc.root.position.set(3, 0, 0)
  const other = await create()
  other.npc.hostile = true
  other.npc.root.position.set(3, 0, 0.7)
  const group = [npc, ally.npc, other.npc]
  fight(ally.npc, group, 1 / 60, player)
  assert.ok(ally.npc.target === npc)
  player.enabled = false
  const hits = player.hits
  advance(100)
  assert.equal(player.hits, hits)
  assert.equal(npc.target, null)
  fight(ally.npc, group, 1 / 60, player)
  assert.ok(ally.npc.target === other.npc)
  for (const w of [world, ally.world, other.world]) w.free()
})
test('crowd makes space for a fallen NPC to recover under a bystander', async () => {
  const { npc, world, step } = await create()
  const { planCrowd } = await import('../src/encounter.js')
  npc.id = 1
  step(15)
  npc.push(new V(0, 0, -1), 2.3)
  step(105)
  const { scene } = await new GLTFLoader().parseAsync(JSON.stringify(gltf), '')
  const other = new Person(new Scene(), scene, world, R, [])
  other.id = 2
  other.home = npc.b.spine_03
    .getWorldPosition(new V())
    .setY(0)
    .add(new V(0.31, 0, 0))
  other.reset()
  const actors = [npc, other]
  planCrowd(actors)
  assert.ok(npc.spaceBlocked)
  for (let i = 0; i < 460; i++) {
    planCrowd(actors)
    for (const n of actors) n.tick(1 / 60, new V(0, 1.47, 3), false)
    world.step()
    for (const n of actors) n.sync()
  }
  const gap = npc.root.position.distanceTo(other.root.position)
  console.log('gap after recovering', gap, npc.phase)
  assert.equal(npc.phase, 'idle')
  assert.ok(gap > 0.5)
  world.free()
})
test('neck cut interrupts attacks, changes breathing and is cleared by reset', async () => {
  const { npc, world, step } = await create()
  const { fight } = await import('../src/actors.js')
  step(20)
  const hit = headRay(npc, 0, 1.544)
  assert.equal(hit.zone, 'neck')
  const result = npc.strike({ ...hit, weapon: 'knife' }, new V(0, 0, -1), 0)
  assert.ok(result.sharp && npc.trauma.airway > 0)
  assert.equal(npc.care.bone, 'neck_01')
  step(42)
  assert.ok(npc.trauma.gasp > 0 && npc.state.stamina < 0.85)
  npc.hostile = true
  fight(npc, [npc], 1 / 60)
  assert.equal(npc.attackPoint, null)
  npc.trauma.sleep = 1
  step(2)
  assert.equal(npc.trauma.gasp, 0)
  npc.reset()
  assert.equal(npc.trauma.airway, 0)
  assert.equal(npc.trauma.gasp, 0)
  world.free()
})
test('spray fans outward and leaves persistent marks', async () => {
  const { npc, world } = await create()
  const { Drops } = await import('../src/drops.js')
  const spray = new Drops(new Scene(), npc)
  spray.splash(
    { sharp: true, stage: 4, world: new V(0, 1.3, 0), charge: 1, surface: 'Skin' },
    new V(0, 0, -1),
  )
  assert.ok(spray.flying.length > 48)
  const spread = spray.flying.map((f) => f.v.x)
  assert.ok(Math.max(...spread) - Math.min(...spread) > 1.5)
  assert.equal(spray.particles.geometry.type, 'SphereGeometry')
  const count = spray.flying.length
  for (let i = 0; i < 240; i++) spray.tick(1 / 60)
  assert.equal(spray.spots.count, count)
  world.free()
})
test('combat footwork, player knockdown, blackout, reduced strength and recovery', async () => {
  const { PlayerTarget, planCrowd } = await import('../src/encounter.js')
  const { fight } = await import('../src/actors.js')
  const { npc, step, world } = await create()
  const player = new PlayerTarget(new V(0, 1.47, 2.4))
  npc.hostile = true
  npc.id = 2
  player.enabled = true
  step(10)
  let kd = false,
    flight = 0,
    stagger = 0,
    dip = 0
  // Allow for the longer kick recovery in the standing combination.
  for (let i = 0; i < 540 && player.down !== 'ko'; i++) {
    player.step(1 / 60)
    player.position.addScaledVector(player.recoil, 1 / 60)
    player.position.y += ((player.down ? 0.235 : 1.47) - player.position.y) * 0.13
    planCrowd([npc], player)
    fight(npc, [npc], 1 / 60, player)
    npc.tick(1 / 60, player.position, true)
    world.step()
    npc.sync()
    if (player.down === 'kd') kd = true
    if (npc.stance.lift > 0)
      flight = Math.max(
        flight,
        Math.min(...['l', 'r'].map((s) => npc.b['foot_' + s].getWorldPosition(new V()).y)),
      )
    stagger = Math.max(stagger, Math.abs(npc.plants[1].point.z - npc.plants[-1].point.z))
    dip = Math.max(dip, npc.stance.dip)
  }
  assert.ok(flight > 0.134 && stagger > 0.21 && dip > 0.04)
  assert.ok(kd)
  assert.equal(player.down, 'ko')
  assert.equal(player.available, false)
  const hits = player.hits
  player.strike({}, new V(0, 0, 1), 1)
  assert.equal(player.hits, hits)
  const time = player.duration
  for (let i = 0; i < 40; i++) player.hurry()
  assert.ok(player.progress > 0.51 && player.progress < 0.55)
  for (let i = 0; i < time * 0.58 * 60; i++) player.step(1 / 60)
  assert.equal(player.down, null)
  assert.ok(player.state.strength < 0.85)
  world.free()
})
test('same damage budget for player and NPC, long recovery for more damage, no movement after death', async () => {
  const { PlayerTarget } = await import('../src/encounter.js')
  const { Trauma } = await import('../src/impact.js')
  const { assess, freshState } = await import('../src/health.js')
  const t = new Trauma(),
    s = freshState(),
    p = new PlayerTarget(new V())
  p.enabled = true
  let initial = 0,
    last = 0
  for (let i = 0; i < 130 && !p.health.dead; i++) {
    const h = { zone: 'chest', key: 'chest', point: new V(), normal: new V(0, 0, 1), surface: 'Sport' }
    p.strike(h, new V(0, 0, 1), 1)
    t.record(h, 1, s)
    const health = assess(t)
    assert.equal(p.health.total, health.total)
    assert.equal(p.health.dead, health.dead)
    if (p.down === 'kd') {
      initial ||= p.duration
      last = p.duration
    }
    for (let j = 0; j < 1100; j++) p.step(1 / 60)
  }
  assert.ok(last > initial + 2)
  assert.equal(p.down, 'dead')
  p.hurry()
  assert.equal(p.available, false)
  assert.ok(p.health.dead)
})
test('rear mesh hits distinguish occiput, back and lower back, including hair marks', async () => {
  const { npc, step, world } = await create()
  step(20)
  const hits = [1.68, 1.34, 1.13].map((y) => pick(npc.root, new V(0.02, y, -1), new V(0, 0, 1)))
  console.log(
    'rear',
    hits.map((h) => [h?.zone, h?.surface]),
  )
  assert.deepEqual(
    hits.map((h) => h.zone),
    ['occiput', 'back', 'lumbar'],
  )
  for (const h of hits) {
    const result = npc.trauma.record({ ...h, weapon: 'knife' }, 0.9, npc.state)
    assert.ok(result.mark && result.mark.stage >= 3)
  }
  npc.face()
  assert.equal(npc.skin.layers.Sport.markCount.value, 2)
  assert.equal(npc.skin.layers[hits[0].surface].markCount.value, 1)
  assert.equal(npc.trauma.regions.size, 3)
  world.free()
})
test('continuous flow beyond ten minutes and 1024 marks, clears two minutes after death', async () => {
  const { npc, step, world } = await create()
  const { Drops } = await import('../src/drops.js')
  const blood = (npc.blood = new Drops(new Scene(), npc))
  step(9)
  const hit = pick(npc.root, new V(0.02, 1.68, -1), new V(0, 0, 1))
  npc.trauma.record({ ...hit, weapon: 'knife' }, 1, npc.state)
  const advance = (seconds) => {
    let airborne = 0
    for (let i = 0; i < seconds * 30; i++) {
      npc.trauma.tick(1 / 30)
      blood.tick(1 / 30)
      airborne += blood.flying.length
    }
    return airborne
  }
  advance(600)
  assert.ok(advance(8) > 0)
  assert.equal(blood.spots.count, 1024)
  assert.ok(blood.field.mesh.visible && blood.field.pixels.some((v) => v > 0))
  npc.health.dead = true
  advance(100)
  assert.ok(advance(12) > 0)
  assert.ok(blood.spots.count > 0)
  advance(9)
  assert.equal(blood.spots.count, 0)
  assert.equal(blood.particles.count, 0)
  assert.equal(npc.trauma.bloodOpacity, 0)
  assert.ok(!blood.field.mesh.visible)
  npc.reset()
  assert.equal(blood.deadTime, 0)
  assert.equal(npc.trauma.bloodOpacity, 1)
  world.free()
})
test('seated NPC counters in reach, stops when unconscious and respects server switch', async () => {
  const { npc, step, world } = await create()
  const { defend } = await import('../src/defense.js')
  const { fight } = await import('../src/actors.js')
  const { PlayerTarget } = await import('../src/encounter.js')
  step(20)
  npc.hostile = true
  // Use an actual existing injury; a landing reassesses the health model.
  npc.trauma.regions.set('shin_r', { zone: 'shin', load: 25, stage: 4 })
  npc.health.sit = true
  npc.push(new V(0, 0, -1), 2.1)
  step(300)
  assert.equal(npc.phase, 'sit')
  const player = new PlayerTarget(npc.root.localToWorld(new V(0.2, 1.47, 0.56)))
  function run(count) {
    for (let i = 0; i < count; i++) {
      fight(npc, [npc], 1 / 60, player)
      defend(npc, [npc], 1 / 60, player)
      npc.tick(1 / 60, player.position, player.enabled)
      world.step()
      npc.sync()
      player.step(1 / 60)
    }
  }
  run(75)
  assert.equal(player.hits, 0)
  player.enabled = true
  run(20)
  assert.ok(npc.counterPose)
  run(26)
  assert.equal(player.hits, 1)
  npc.trauma.sleep = 5
  run(160)
  assert.equal(player.hits, 1)
  assert.equal(npc.counterTime, 0)
  world.free()
})
test('hip abduction and forward fold remain bounded after repeated leg impulses', async () => {
  const { npc, world, step } = await create()
  step(25)
  npc.push(new V(0.32, 0, -1), 2.2)
  npc.trauma.sleep = 8
  const hips = npc.body.parts.filter((p) => p.name.startsWith('thigh'))
  const axis = (part, y) => new V(0, y, 0).applyQuaternion(part.body.rotation())
  let spread = 0,
    bend = 0
  for (let i = 0; i < 300; i++) {
    if (i % 34 === 0) {
      hips.forEach((p, j) => p.body.applyTorqueImpulse(new V(0.12, 0.06, j ? -1.35 : 1.35), true))
      npc.body.parts[3].body.applyTorqueImpulse(new V(2, 0.1, 0.3), true)
    }
    step(1)
    const pelvis = npc.body.parts[0]
    const lateral = new V(1, 0, 0).applyQuaternion(pelvis.body.rotation())
    for (const p of hips) spread = Math.max(spread, Math.abs(axis(p, -1).dot(lateral)))
    bend = Math.max(bend, axis(pelvis, 1).angleTo(axis(npc.body.parts[3], 1)))
    assert.ok(pelvis.body.translation().y > 0)
  }
  console.log('max lateral component, torso bend', spread, bend)
  assert.ok(spread < 0.81 && bend < 1.17)
  world.free()
})
test('a blocked aggressor steps around a crate and resumes the pursuit', async () => {
  const { npc, world, step } = await create()
  const { PlayerTarget, planCrowd } = await import('../src/encounter.js')
  const { fight } = await import('../src/actors.js')
  npc.hostile = true
  npc.id = 2
  const player = new PlayerTarget(new V(0, 1.47, 3.8))
  player.enabled = true
  world.createCollider(R.ColliderDesc.cuboid(0.4, 0.55, 0.31).setTranslation(0, 0.55, 1.42))
  step(5)
  let detour = false
  for (let i = 0; i < 560 && !player.hits; i++) {
    planCrowd([npc], player)
    fight(npc, [npc], 1 / 60, player)
    if (npc.route?.turn > 0) detour = true
    npc.tick(1 / 60, player.position, true)
    world.step()
    npc.sync()
    player.step(1 / 60)
  }
  console.log('crate detour', npc.root.position.toArray(), player.hits)
  assert.ok(detour && player.hits)
  world.free()
})

test('after a real knockout, a tap pauses a seated recovery and a heavy impact knocks the NPC back down', async () => {
  const { npc, step, world } = await create()
  step(20)
  for (let i = 0; i < 2; i++) {
    npc.strike(headRay(npc, 0, 1.633), new V(0, 0, -1), 1)
    step(26)
  }
  assert.ok(npc.trauma.sleep > 0)
  for (let i = 0; i < 800 && npc.phase !== 'sit'; i++) step(1)
  assert.equal(npc.phase, 'sit')
  assert.equal(npc.trauma.sleep, 0)
  const tap = () => npc.strike(headRay(npc, 0, 1.633), new V(0, 0, -1), 0)
  assert.ok(tap())
  assert.equal(npc.phase, 'sit')
  assert.equal(npc.trauma.down, null)
  assert.ok(npc.flinchDelay > 0)
  step(18)
  assert.ok(npc.strike(headRay(npc, 0, 1.633), new V(0, 0, -1), 1))
  assert.equal(npc.phase, 'fall')
  assert.ok(npc.body.parts.every((p) => p.body.isDynamic()))
  world.free()
})

test('floor impact records a local bruise, resting contact causes no further damage', async () => {
  const { npc, step, world } = await create()
  const events = []
  npc.onImpact = (hit) => events.push(hit)
  step(60)
  assert.equal(npc.health.total, 0)
  npc.push(new V(0, 0, -1), 2.4)
  step(105)
  assert.equal(events.length, 1)
  const hit = events[0]
  assert.equal(hit.source, 'fall')
  assert.ok(hit.mark && hit.world.y < 0.15 && hit.severity > 0)
  assert.equal(hit.mark.stage, 1)
  assert.ok(npc.health.total > 0)
  const total = npc.health.total
  step(350)
  assert.equal(npc.health.total, total)
  assert.equal(npc.phase, 'idle')
  world.free()
})

function bladeHit(npc, zone, bone) {
  const skeleton = npc.root.getObjectByName('Skin').skeleton
  const node = npc.b[bone]
  const point = new V().setFromMatrixPosition(
    skeleton.boneInverses[skeleton.bones.indexOf(node)].clone().invert(),
  )
  return {
    zone,
    bone,
    key: bone,
    digit: bone.includes('_01_') ? bone : undefined,
    weapon: 'knife',
    world: node.getWorldPosition(new V()),
    point,
    normal: new V(0, 0, 1),
    surface: ['hand', 'forearm', 'neck'].includes(zone) ? 'Skin' : zone === 'foot' ? 'Shoes' : 'Sport',
  }
}
function strikeBlade(npc, hit, count) {
  for (let i = 1; i <= count; i++) {
    npc.trauma.wait = 0
    const result = npc.strike(hit, new V(1, 0, 0), 0.5)
    assert.ok(result)
    assert.equal(result.separated, i === count ? hit.bone : undefined)
  }
}
function checkTopology(npc) {
  for (const [mesh, base] of npc.sections.originals) {
    const g = mesh.geometry
    const { skinIndex: ids, skinWeight: ws, position } = g.attributes
    assert.notEqual(g, base)
    assert.equal(g.morphAttributes.position?.length, base.morphAttributes.position?.length)
    const groups = mesh.skeleton.bones.map((b) => {
      for (; b; b = b.parent) if (npc.trauma.lost.has(b.name)) return b.name
      return 'body'
    })
    const connected = []
    for (let i = 0; i < position.count; i++) {
      let sum = 0
      for (let k = i * 4; k < i * 4 + 4; k++) {
        if (!ws.array[k]) continue
        const group = groups[ids.array[k]]
        connected[i] ??= group
        assert.equal(connected[i], group, 'a vertex spans disconnected bones')
        sum += ws.array[k]
      }
      near(sum, 1, 0.00001)
    }
    const idx = g.index.array
    for (let i = 0; i < idx.length; i += 3) {
      assert.equal(connected[idx[i]], connected[idx[i + 1]], 'a face spans disconnected bones')
      assert.equal(connected[idx[i]], connected[idx[i + 2]], 'a face spans disconnected bones')
    }
  }
}
test('finger picking, independent blade thresholds, disconnected mesh and full reset', async () => {
  const { npc, step, world } = await create()
  const { Drops } = await import('../src/drops.js')
  npc.blood = new Drops(new Scene(), npc)
  const skin = npc.root.getObjectByName('Skin'),
    original = skin.geometry
  step(10)
  const tip = npc.b.index_03_l.getWorldPosition(new V())
  const finger = pick(npc.root, tip.clone().add(new V(0.024, 0, 0)), new V(-1, 0, 0), 0.05)
  assert.equal(finger?.digit, 'index_01_l')
  const blade = bladeHit(npc, 'hand', 'index_01_l')
  npc.strike({ ...blade, weapon: undefined }, new V(1, 0, 0), 0)
  assert.equal(npc.sections.hits.size, 0)
  strikeBlade(npc, blade, 2)
  assert.equal(world.bodies.len(), 19)
  assert.equal(npc.health.arms._l, false)
  assert.ok(npc.blood.flying.length > 15)
  const health = npc.health.total
  npc.trauma.wait = 0
  assert.equal(npc.strike(blade, new V(1, 0, 0), 1), null)
  assert.equal(npc.health.total, health)
  for (const [zone, name, count] of [
    ['hand', 'hand_l', 4],
    ['forearm', 'lowerarm_r', 6],
    ['arm', 'upperarm_l', 8],
    ['foot', 'foot_r', 5],
    ['shin', 'calf_l', 9],
    ['thigh', 'thigh_r', 11],
    ['neck', 'neck_01', 10],
    ['lumbar', 'spine_02', 15],
  ]) {
    strikeBlade(npc, bladeHit(npc, zone, name), count)
    step(5)
    npc.blood.tick(1 / 60)
    assert.ok(npc.body.parts.find((p) => p.name === name).separated)
    assert.ok(npc.sections.caps.length === 2 * npc.trauma.lost.size)
  }
  assert.equal(npc.health.dead, true)
  assert.equal(npc.health.arms._r, true)
  assert.equal(npc.health.prone, true)
  assert.equal(world.impulseJoints.len(), 9)
  checkTopology(npc)
  step(120)
  for (const { body, bone, separated } of npc.body.parts)
    if (separated) {
      assert.ok(bone.getWorldPosition(new V()).distanceTo(body.translation()) < 0.001)
      assert.ok(body.isDynamic())
    }
  assert.ok(npc.sections.digits[0].body.translation().y < 0.08)
  assert.equal(npc.blood.outlets.length, 18)
  npc.reset()
  step(15)
  assert.equal(skin.geometry, original)
  assert.equal(npc.blood.outlets.length, 0)
  assert.equal(npc.sections.caps.length, 0)
  assert.equal(world.bodies.len(), 18)
  assert.equal(world.impulseJoints.len(), 17)
  assert.equal(npc.health.total, 0)
  assert.equal(npc.phase, 'idle')
  assert.ok(npc.b.head.getWorldPosition(new V()).y > 1.55)
  world.free()
})
test('a severed arm stays on the ground through recovery, a lost leg prevents standing', async () => {
  const { npc, step, world } = await create()
  step(10)
  strikeBlade(npc, bladeHit(npc, 'forearm', 'lowerarm_l'), 6)
  step(700)
  assert.equal(npc.phase, 'idle')
  assert.ok(npc.health.arms._l)
  assert.ok(npc.b.hand_l.getWorldPosition(new V()).y < 0.17)
  strikeBlade(npc, bladeHit(npc, 'shin', 'calf_r'), 9)
  step(760)
  assert.equal(npc.phase, 'sit')
  assert.ok(npc.health.legs._r)
  assert.ok(npc.b.foot_r.getWorldPosition(new V()).y < 0.15)
  world.free()
})
test('spray crosses the former wall and both moving cut surfaces continue emitting', async () => {
  const { npc, world } = await create()
  const { Drops } = await import('../src/drops.js')
  const blood = (npc.blood = new Drops(new Scene(), npc))
  blood.spray(new V(12.99, 1, 0), new V(1, 0, 0), 5, 4, 0.02)
  blood.tick(1 / 60)
  assert.equal(blood.spots.count, 0)
  assert.ok(blood.flying.every((d) => d.p.x > 13))
  blood.reset()
  strikeBlade(npc, bladeHit(npc, 'neck', 'neck_01'), 10)
  assert.equal(npc.health.dead, true)
  assert.equal(blood.outlets.length, 2)
  for (let i = 0; i < 150; i++) blood.tick(1 / 60)
  assert.ok(blood.spots.count > 100)
  assert.ok(blood.flying.length > 0)
  blood.deadTime = 120
  blood.tick(1 / 60)
  assert.equal(blood.spots.count, 0)
  assert.equal(blood.flying.length, 0)
  world.free()
})

test('light hits during both phases of recovery do not restart the sitting animation', async () => {
  const { npc, step, world } = await create()
  step(20)
  npc.push(new V(0, 0, -1), 2.4)
  for (let i = 0; i < 320 && npc.phase !== 'sit'; i++) step(1)
  for (const phase of ['sit', 'rise']) {
    assert.equal(npc.phase, phase)
    const hit = bladeHit(npc, 'forearm', 'lowerarm_r')
    delete hit.weapon
    assert.ok(npc.strike(hit, new V(1, 0, 0), 0))
    assert.equal(npc.phase, phase)
    for (let i = 0; i < 165 && npc.phase === phase; i++) step(1)
  }
  assert.equal(npc.phase, 'idle')
  assert.ok(npc.b.head.getWorldPosition(new V()).y > 1.55)
  world.free()
})
test('a later cut on a detached arm cannot knock down or injure the owner', async () => {
  const { npc, step, world } = await create()
  step(20)
  strikeBlade(npc, bladeHit(npc, 'arm', 'upperarm_l'), 8)
  step(700)
  assert.equal(npc.phase, 'idle')
  const total = npc.health.total
  strikeBlade(npc, bladeHit(npc, 'hand', 'hand_l'), 4)
  step(45)
  checkTopology(npc)
  assert.equal(npc.health.total, total)
  assert.equal(npc.phase, 'idle')
  assert.equal(world.impulseJoints.len(), 15)
  npc.reset()
  assert.equal(world.impulseJoints.len(), 17)
  world.free()
})

test('passive hits paint the actual surface without changing health or waking a dead NPC', async () => {
  const { npc, step, world } = await create()
  step(20)
  npc.trauma.regions.set('chest', { load: 151, stage: 4, zone: 'chest' })
  npc.strike(pick(npc.root, new V(0, 1.3, 1), new V(0, 0, -1)), new V(0, 0, -1), 1)
  step(130)
  const total = npc.health.total
  assert.ok(npc.health.dead)
  for (const [zone, name, surface] of [
    ['forearm', 'lowerarm_r', 'Skin'],
    ['thigh', 'thigh_l', 'Sport'],
    ['foot', 'foot_l', 'Shoes'],
  ]) {
    const hit = bladeHit(npc, zone, name)
    hit.surface = surface
    if (zone === 'forearm') delete hit.weapon
    const before = npc.trauma.marks.length
    npc.strike(hit, new V(0, -1, 0), 0.7)
    step(30)
    assert.equal(npc.trauma.marks.length, before + 1)
    assert.equal(npc.trauma.marks.at(-1).layer, surface)
    assert.ok(npc.skin.layers[surface].markCount.value > 0)
  }
  assert.equal(npc.health.total, total)
  assert.equal(npc.trauma.sleep, Infinity)
  npc.reset()
  for (const layer of Object.values(npc.skin.layers)) assert.equal(layer.markCount.value, 0)
  world.free()
})
test('new surface marks remain distinct beyond the old 48 hit limit', async () => {
  const { npc, world } = await create()
  for (let i = 0; i < 60; i++) {
    const h = bladeHit(npc, 'thigh', 'thigh_l')
    h.point.set(0.08 + (i % 6) * 0.025, 0.55 + Math.floor(i / 6) * 0.025, 0.1)
    npc.trauma.passive(h, 0.7)
  }
  npc.face()
  const layer = npc.skin.layers.Sport
  assert.equal(layer.markCount.value, 60)
  near(layer.woundTable.value.image.data[59 * 12], 0.205)
  world.free()
})
test('fighters may share both grounded and standing targets', async () => {
  const { npc, world } = await create()
  const { fight } = await import('../src/actors.js')
  const { copyRig } = await import('../src/actors.js')
  const model = await new GLTFLoader().parseAsync(JSON.stringify(gltf), '')
  const group = [npc]
  for (const x of [-1, 1]) {
    const n = new Person(new Scene(), copyRig(model.scene, true), world, R, [])
    n.home = new V(x, 0, 1)
    n.hostile = true
    n.reset()
    group.push(n)
  }
  for (const phase of ['fall', 'idle']) {
    npc.phase = phase
    for (const n of group.slice(1)) {
      n.root.position.set(Math.sign(n.home.x) * 0.69, 0, 0)
      n.root.lookAt(0, 0, 0)
      n.cool = 0
      n.swingTime = 0
      fight(n, group, 1 / 60)
      assert.equal(n.target, npc)
      assert.ok(n.swingTime > 0)
    }
  }
  world.free()
})

import { live } from '../src/life.js'
import { planCrowd as planNeighbors } from '../src/encounter.js'
async function bystanders(distance) {
  const { npc, world } = await create()
  const { scene } = await new GLTFLoader().parseAsync(JSON.stringify(gltf), '')
  const helper = new Person(new Scene(), scene, world, R, [])
  npc.id = 1
  helper.id = 2
  helper.home = new V(distance, 0, 0)
  helper.reset()
  const actors = [npc, helper]
  const player = { enabled: false, position: new V(0, 1.47, 3) }
  const step = (count, callback = () => {}) => {
    for (let i = 0; i < count; i++) {
      planNeighbors(actors, player)
      live(actors, player, 1 / 60)
      for (const n of actors) n.tick(1 / 60, player.position, player.enabled)
      world.step()
      for (const n of actors) n.sync()
      callback(i)
    }
  }
  return { npc, helper, world, actors, step, player }
}
test('bystanders take turns speaking, then react to danger and eventually resume walking', async () => {
  const { npc, helper, world, step, player } = await bystanders(3)
  const speakers = new Set()
  step(390, () => {
    for (const n of [npc, helper]) if (n.intent?.speaking) speakers.add(n.id)
  })
  assert.equal(speakers.size, 2)
  player.enabled = true
  helper.hear(player.position)
  helper.alarm = 3
  const d = helper.root.position.distanceTo(player.position)
  step(100)
  assert.equal(helper.intent.kind, 'flee')
  assert.ok(!npc.life.pair)
  assert.ok(helper.root.position.distanceTo(player.position) > d + 1)
  let walked = false
  step(570, () => {
    walked ||= helper.intent?.kind === 'walk'
  })
  assert.ok(walked)
  world.free()
})
test('bystander pulls a fallen NPC with physics, releases and stops on reset', async () => {
  const { npc, helper, world, step } = await bystanders(1.7)
  step(20)
  npc.push(new V(0, 0, -1), 2)
  npc.trauma.sleep = 9
  const mid = () => new V().copy(npc.armLinks.spine_03.body.worldCom())
  let start,
    travel = 0
  step(430, () => {
    if (npc.dragged) {
      assert.equal(helper.intent.kind, 'drag')
      start ??= mid()
      travel = Math.max(travel, mid().distanceTo(start))
    }
  })
  console.log({ travel })
  assert.ok(start && travel > 1)
  assert.equal(npc.dragged, false)
  helper.reset()
  npc.reset()
  step(4)
  assert.ok(!npc.rescuer && !helper.life.help)
  world.free()
})

test('both hands physically cover the head face-up and face-down, releasing on knockout', async () => {
  const { npc, world, step } = await create()
  const { defend } = await import('../src/defense.js')
  const center = (name) => new V().copy(npc.armLinks[name].body.worldCom())
  for (const sign of [-1, 1]) {
    npc.reset()
    step(20)
    npc.push(new V(0, 0, sign), 2.1)
    npc.riseDelay = 6
    step(94)
    npc.threat = 4
    npc.care = null
    for (let i = 0; i < 96; i++) {
      defend(npc, [npc], 1 / 60)
      step(1)
    }
    assert.equal(npc.phase, 'fall')
    assert.ok(npc.defending)
    for (const side of ['_l', '_r']) assert.ok(center('hand' + side).distanceTo(center('head')) < 0.3)
    npc.trauma.sleep = 5
    defend(npc, [npc], 1 / 60)
    assert.ok(!npc.defending && !npc.counterPose)
  }
  world.free()
})

test('only an engaged aggressor can finish a single nearby follow-up after knockout', async () => {
  const { npc, world, step } = await create()
  const { fight } = await import('../src/actors.js')
  const { defend } = await import('../src/defense.js')
  const { scene } = await new GLTFLoader().parseAsync(JSON.stringify(gltf), '')
  const a = new Person(new Scene(), scene, world, R, [])
  a.hostile = true
  a.id = 2
  npc.id = 1
  npc.reset()
  a.home = new V(8, 0, 8)
  a.reset()
  step(10)
  npc.push(new V(0, 0, -1), 2.1)
  npc.trauma.sleep = 8
  npc.trauma.down = 'ko'
  step(120)
  a.home = npc.b.spine_03
    .getWorldPosition(new V())
    .setY(0)
    .add(new V(0.7, 0, 0))
  a.reset()
  const actors = [npc, a]
  const dt = 1 / 60
  fight(a, actors, dt)
  assert.equal(a.target, null)
  a.target = npc
  a.state.aggression = 0.6
  a.cool = 0.45
  let contacts = 0
  npc.onImpact = (hit) => {
    if (hit.source !== 'fall') contacts++
  }
  for (let i = 0; i < 180; i++) {
    planNeighbors(actors)
    fight(a, actors, dt)
    for (const n of actors) {
      defend(n, actors, dt)
      n.tick(dt, new V(0, 1.47, 2.77), false)
    }
    world.step()
    for (const n of actors) n.sync()
  }
  assert.equal(contacts, 1)
  assert.ok(!a.target && !a.swingTime && npc.trauma.sleep > 0)
  world.free()
})

test('NPC lifts a foot for one contact and avoids kicking with poor balance or a damaged leg', async () => {
  const { npc, world } = await create()
  const { fight } = await import('../src/actors.js')
  const { planCrowd } = await import('../src/encounter.js')
  const { defend } = await import('../src/defense.js')
  const { scene } = await new GLTFLoader().parseAsync(JSON.stringify(gltf), '')
  const a = new Person(new Scene(), scene, world, R, [])
  const actors = [a, npc]
  const dt = 1 / 60
  a.id = 2
  npc.id = 1
  a.hostile = true
  a.home = new V(0, 0, -0.8)
  a.reset()
  a.combo = 1
  let contacts = 0,
    height = 0
  npc.onImpact = (h) => {
    if (h.weapon === 'kick') contacts++
  }
  for (let i = 0; i < 55; i++) {
    planCrowd(actors)
    fight(a, actors, dt)
    for (const n of actors) {
      defend(n, actors, dt)
      n.tick(dt, new V(0, 1.47, 2.77), false)
    }
    world.step()
    for (const n of actors) n.sync()
    if (a.kick) height = Math.max(height, a.armLinks['foot' + a.kick.side].body.worldCom().y)
  }
  assert.ok(height > 0.47)
  assert.equal(contacts, 1)
  assert.ok(!a.kick)
  for (const key of ['balance', 'leg']) {
    a.reset()
    npc.reset()
    a.combo = 1
    if (key === 'balance') a.state.balance = 0.27
    else a.health.legs._r = true
    fight(a, actors, dt)
    assert.ok(!a.kick)
  }
  world.free()
})

test('a civilian can see a drawn pistol, raise his hands and break away only with player reactions enabled', async () => {
  const { npc, world, step, player } = await bystanders(6)
  player.aimedAt = npc
  step(12)
  assert.notEqual(npc.intent?.kind, 'yield')
  player.enabled = true
  step(60)
  assert.equal(npc.intent?.kind, 'yield')
  assert.ok(npc.intent.hands._l.y > 1.6 && npc.intent.hands._r.y > 1.6)
  for (const side of ['_l', '_r']) assert.ok(npc.b['hand' + side].getWorldPosition(new V()).y > 1.26)
  step(165)
  assert.equal(npc.intent?.kind, 'flee')
  // Timers can expire between fixed steps even if the exit is blocked.
  npc.life.flight = 0.001
  live([npc], player, 1 / 60)
  assert.equal(npc.life.flight, 0)
  npc.life.rest = 0
  player.position
    .copy(npc.root.position)
    .addScaledVector(npc.root.getWorldDirection(new V()), 2)
    .setY(1.47)
  live([npc], player, 1 / 60)
  assert.equal(npc.intent?.kind, 'yield')
  world.free()
})

test('pursuit remembers the last position, not unseen changes behind the fighter', async () => {
  const { npc, world } = await create()
  const { PlayerTarget } = await import('../src/encounter.js')
  const { fight } = await import('../src/actors.js')
  npc.hostile = true
  const player = new PlayerTarget(new V(0, 1.47, 8))
  player.enabled = true
  function select() {
    fight(npc, [npc], 1 / 60, player)
    live([npc], player, 1 / 60)
  }
  select()
  assert.equal(npc.target, player)
  player.position.z = -9
  select()
  assert.equal(npc.target, null)
  assert.equal(npc.intent.kind, 'search')
  assert.equal(npc.intent.goal.z, 8)
  npc.t += 5
  select()
  assert.equal(npc.trail, null)
  assert.notEqual(npc.intent?.kind, 'search')
  player.position.z = -2
  select()
  assert.equal(npc.target, player)
  player.enabled = false
  select()
  assert.equal(npc.target, null)
  assert.equal(npc.trail, null)
  world.free()
})
