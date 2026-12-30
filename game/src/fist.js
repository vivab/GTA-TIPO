import * as T from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
const V = T.Vector3
// Pose a copy of the right arm, then bake just that patch. The view model
// shares the character's skin texture and has no separate simulation.
function bakeHand(model, pistol = false) {
  const rig = clone(model),
    get = (n) => rig.getObjectByName(n + '_r')
  const skin = rig.getObjectByName('Skin')
  skin.skeleton.pose()
  rig.updateMatrixWorld(true)
  const g = skin.geometry,
    attr = g.attributes
  const p = (bone) => bone.getWorldPosition(new V())
  const across = p(get('index_01'))
    .sub(p(get('pinky_01')))
    .normalize()
  const wrist = p(get('hand')),
    z = p(get('lowerarm')).sub(wrist).normalize()
  const x = across.clone().negate()
  const y = new V().crossVectors(z, x).normalize()
  x.crossVectors(y, z).normalize()
  const basis = new T.Matrix4().makeBasis(x, y, z).invert()
  const pose = fingerPose(get, basis.clone().invert(), pistol)
  for (const [name, q] of Object.entries(pose)) rig.getObjectByName(name).quaternion.copy(q)
  rig.updateMatrixWorld(true)
  const indices = [],
    xyz = [],
    uv = [],
    used = new Map(),
    tmp = new V()
  const index = g.index.array
  for (let i = 0; i < index.length; i += 3) {
    if (attr.position.getX(index[i]) > -0.348) continue
    for (let n = i; n < i + 3; n++) {
      const id = index[n]
      if (!used.has(id)) {
        used.set(id, xyz.length / 3)
        skin.getVertexPosition(id, tmp).applyMatrix4(skin.matrixWorld).sub(wrist).applyMatrix4(basis)
        xyz.push(...tmp)
        uv.push(attr.uv.getX(id), attr.uv.getY(id))
      }
      indices.push(used.get(id))
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const arm = new T.Mesh(geo, new T.MeshStandardMaterial({ map: skin.material.map, roughness: 0.71 }))
  return arm
}

export function makeFist(model, camera) {
  const arm = bakeHand(model)
  const hands = [arm, arm.clone()]
  camera.add(...hands)
  for (const hand of hands) hand.visible = false
  let active = 1,
    power = 0,
    holding = false
  let age = 1,
    aim = new V()
  return {
    makeHand(grip) {
      return grip === 'pistol' ? bakeHand(model, true) : arm.clone()
    },
    grip(tool) {
      const grip = arm.clone()
      grip.visible = true
      grip.scale.setScalar(0.68)
      grip.rotation.set(0.38, 0.15, -0.35)
      grip.position.set(0.007, -0.086, 0.059)
      tool.add(grip)
    },
    swing(direction, force, grabbed) {
      holding = grabbed
      power = force
      active = holding ? 0 : 1 - active
      age = 0
      aim.copy(direction).applyQuaternion(camera.quaternion.clone().invert())
      return active === 0 ? 1 : -1
    },
    reset() {
      age = 1
      for (const hand of hands) hand.visible = false
    },
    tick(dt) {
      age += dt
      const scale = 1 / camera.zoom
      const contact = 0.1 + power * 0.033
      const t =
        age < contact
          ? T.MathUtils.smoothstep(age, 0, contact)
          : 1 - T.MathUtils.smoothstep(age, contact, 0.32 + power * 0.07)
      const lower = T.MathUtils.smoothstep(age, 0.41, 0.69)
      for (const [i, hand] of hands.entries()) {
        const k = i === 0 ? 1 : -1
        hand.visible = age < 0.69 && (!holding || i === 0)
        if (!hand.visible) continue
        const reach = i === active ? t : 0
        const arc = power * Math.sin(Math.PI * reach)
        hand.scale.set(k * scale, scale, scale)
        hand.position
          .set(
            k * (0.158 - 0.108 * reach + 0.046 * arc),
            -0.145 + 0.107 * reach - 0.17 * lower - 0.018 * (t - reach),
            -0.272,
          )
          .multiplyScalar(scale)
        hand.position.addScaledVector(aim, (0.16 + 0.064 * power) * reach * scale)
        hand.rotation.set(
          0.85 - 0.39 * reach,
          k * (0.61 - 0.2 * reach + 0.31 * arc),
          k * (-0.46 + 0.47 * reach + 0.14 * arc),
        )
      }
    },
  }
}

function fingerPose(get, frame, pistol = false) {
  // The four fingers close towards the palm. Keep the thumb outside
  // the curled fingers. Axes are expressed in the wrist's local frame.
  const pose = {}
  for (const [finger, spread] of [
    ['index', 0.13],
    ['middle', 0.035],
    ['ring', -0.045],
    ['pinky', -0.1],
    ['thumb', 0],
  ]) {
    const dirs =
      finger === 'thumb'
        ? [
            [-0.25, -0.85, -0.54],
            [0.46, -0.64, -0.83],
            [1, -0.16, -0.46],
          ]
        : [
            [spread, -1, -0.18],
            [spread, -0.13, 1],
            [spread, 0.84, 0.64],
          ]
    // A straighter thumb rests against the frame, while the
    // index finger sits further forward than the other three.
    if (pistol && finger === 'thumb')
      dirs.splice(0, 3, [-0.28, -0.85, -0.54], [-0.35, -0.65, -0.8], [-0.21, -0.19, -1])
    if (pistol && finger === 'index')
      dirs.splice(0, 3, [0.15, -0.58, -0.8], [0.16, -1, 0.18], [0.2, -0.18, 0.92])
    let parent = new T.Quaternion()
    for (let i = 0; i < 3; i++) {
      const bone = get(finger + '_0' + (i + 1))
      const initial = (i === 2 ? bone : get(finger + '_0' + (i + 2))).position
        .clone()
        .normalize()
        .applyQuaternion(parent)
      const dir = new V(...dirs[i]).transformDirection(frame)
      const turn = new T.Quaternion().setFromUnitVectors(initial, dir)
      const final = turn.multiply(parent)
      pose[bone.name] = parent.clone().invert().multiply(final)
      parent = final
    }
  }

  return pose
}

export function fists(b) {
  const get = (name) => b[name + '_r']
  const x = get('pinky_01').position.clone().sub(get('index_01').position).normalize()
  const z = get('hand').position.clone().negate().normalize()
  const y = new V().crossVectors(z, x).normalize()
  x.crossVectors(y, z).normalize()
  const pose = fingerPose(get, new T.Matrix4().makeBasis(x, y, z))
  for (const [name, q] of Object.entries(pose))
    pose[name.slice(0, -1) + 'l'] = new T.Quaternion(q.x, -q.y, -q.z, q.w)
  return pose
}
