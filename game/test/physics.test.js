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
    getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }),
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
    step(290)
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
  assert.ok(npc.support[-1].weight > 0.65)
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
    step(60)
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
    step(51)
  }
  assert.ok(Math.abs(npc.skin.chip.value) === 1)
  assert.ok(npc.root.getObjectByName('Teeth').morphTargetInfluences[0] > 0.4)
  npc.reset()
  assert.equal(npc.skin.chip.value, 0)
  assert.equal(npc.root.getObjectByName('Teeth').morphTargetInfluences[0], 0)
  world.free()
})
