import * as T from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
const V = T.Vector3
// Pose a copy of the right arm, then bake just that patch. The view model
// shares the character's skin texture and has no separate simulation.
export function makeFist(model, camera) {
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
  // The four fingers close towards the palm. Keep the thumb outside
  // the curled fingers. Axes are expressed in the wrist's local frame.
  const frame = basis.clone().invert()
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
      bone.quaternion.copy(parent.clone().invert().multiply(final))
      parent = final
    }
  }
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
  camera.add(arm)
  arm.visible = false
  let age = 1,
    aim = new V()
  return {
    grip(tool) {
      const grip = arm.clone()
      grip.visible = true
      grip.scale.setScalar(0.68)
      grip.rotation.set(0.38, 0.15, -0.35)
      grip.position.set(0.007, -0.086, 0.059)
      tool.add(grip)
    },
    swing(direction) {
      age = 0
      aim.copy(direction).applyQuaternion(camera.quaternion.clone().invert())
    },
    reset() {
      age = 1
      arm.visible = false
    },
    tick(dt) {
      age += dt
      arm.visible = age < 0.31
      if (!arm.visible) return
      const t =
        age < 0.113
          ? T.MathUtils.smoothstep(age, 0, 0.113)
          : 1 - T.MathUtils.smoothstep(age, 0.113, 0.31)
      const scale = 1 / camera.zoom
      arm.scale.setScalar(scale)
      arm.position
        .copy(aim)
        .multiplyScalar(0.14 + 0.24 * t)
        .addScaledVector(new V(0.21 - 0.144 * t, -0.26 + 0.223 * t, 0), scale)
      arm.rotation.set(0.74 - 0.24 * t, 0.68 - 0.13 * t, -0.36 + 0.19 * t)
    },
  }
}
