import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

// Original first-person chef's knife. The bevel follows the curved edge
// all the way to the tip. Dimensions are in metres.
function blade() {
  const profile = new T.Shape()
  profile.moveTo(0.062, -0.014)
  profile.lineTo(0.18, -0.013)
  profile.quadraticCurveTo(0.232, -0.012, 0.272, -0.004)
  profile.bezierCurveTo(0.228, 0.032, 0.168, 0.034, 0.069, 0.034)
  profile.lineTo(0.069, 0.008)
  profile.lineTo(0.062, 0.008)
  profile.closePath()
  const geo = new T.ExtrudeGeometry(profile, {
    depth: 0.002,
    bevelSegments: 2,
    bevelSize: 0.00056,
    bevelThickness: 0.0005,
    curveSegments: 18,
  })
  geo.translate(0, 0, -0.001)
  const metal = new T.MeshStandardMaterial({ color: 0x768592, roughness: 0.43, metalness: 0.31 })
  // Narrow bands of reflected room light across the brushed steel.
  const colors = [],
    v = geo.attributes.position
  for (let i = 0; i < v.count; i++) {
    const u = v.getX(i) + 0.33 * v.getY(i)
    const sheen = 0.63 + 0.42 * Math.cos(54 * u) + 0.14 * Math.sin(135 * u)
    colors.push(sheen, sheen, sheen)
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  metal.vertexColors = true
  const mesh = new T.Mesh(geo, metal)
  const edge = new T.Shape()
  edge.moveTo(0.069, 0.034)
  edge.bezierCurveTo(0.168, 0.034, 0.228, 0.032, 0.272, -0.004)
  edge.bezierCurveTo(0.228, 0.026, 0.168, 0.028, 0.069, 0.028)
  edge.closePath()
  const bevel = new T.Mesh(
    new T.ShapeGeometry(edge, 20),
    new T.MeshStandardMaterial({
      color: 0xe9f1f3,
      roughness: 0.14,
      metalness: 0.21,
      side: T.DoubleSide,
    }),
  )
  bevel.position.z = 0.00162
  mesh.add(bevel)
  return mesh
}
export function kitchenKnife(camera, hand) {
  const rig = new T.Group(),
    knife = new T.Group()
  rig.name = 'KitchenKnife'
  const steel = new T.MeshStandardMaterial({ color: 0xb9c2ca, roughness: 0.31, metalness: 0.48 })
  const handle = new T.Mesh(
    new RoundedBoxGeometry(0.13, 0.027, 0.02, 3, 0.007),
    new T.MeshStandardMaterial({ color: 0x241e1b, roughness: 0.54 }),
  )
  const ferrule = new T.Mesh(new RoundedBoxGeometry(0.016, 0.029, 0.021, 3, 0.004), steel)
  ferrule.position.x = 0.059
  knife.add(handle, ferrule, blade())
  for (const x of [-0.048, -0.007, 0.035]) {
    const rivet = new T.Mesh(new T.CylinderGeometry(0.0034, 0.0034, 0.0208, 12), steel)
    rivet.position.x = x
    rivet.rotation.x = Math.PI / 2
    knife.add(rivet)
  }
  // Extend only the cropped forearm behind the wrist, outside the frustum
  // even when a wide screen and the swing put the wrist near centre.
  hand.geometry = hand.geometry.clone()
  const vertices = hand.geometry.attributes.position
  for (let i = 0; i < vertices.count; i++) {
    const z = vertices.getZ(i)
    if (z > 0.065) vertices.setZ(i, z + (z - 0.065) * 1.25)
  }
  hand.geometry.computeVertexNormals()
  hand.visible = true
  hand.scale.setScalar(0.79)
  hand.position.set(0.052, -0.006, 0.048)
  hand.rotation.set(0.63, 0.65, -0.34)
  knife.rotation.order = 'ZXY'
  rig.add(hand, knife)
  camera.add(rig)
  rig.visible = false
  const aim = new T.Vector3()
  let age = 1,
    clock = 0,
    charge = 0
  return {
    get equipped() {
      return rig.visible
    },
    equip(value) {
      rig.visible = value
      age = 1
      this.tick(0)
    },
    swing(dir, power) {
      age = 0
      charge = power
      aim.copy(dir).applyQuaternion(camera.quaternion.clone().invert())
      return 1
    },
    tick(dt) {
      if (!rig.visible) return
      age += dt
      clock += dt
      const contact = 0.1 + 0.033 * charge
      const swing = T.MathUtils.smoothstep(age, 0, contact + 0.09)
      const back = T.MathUtils.smoothstep(age, contact + 0.09, 0.47)
      const arc = swing * (1 - back)
      const extend = Math.sin(swing * Math.PI) * (1 - back)
      const scale = 1 / camera.zoom
      rig.position.set(
        0.194 - 0.224 * arc,
        -0.121 + 0.004 * Math.sin(2.1 * clock) + 0.123 * extend - 0.041 * arc,
        -0.386,
      )
      rig.position.addScaledVector(aim, extend * (0.112 + 0.039 * charge))
      rig.position.x *= scale
      rig.position.y *= scale
      rig.scale.setScalar(scale)
      rig.rotation.z = 0.11 * arc
      knife.position.z = -0.022 * arc
      hand.rotation.x = 0.63 + 0.33 * extend
      knife.rotation.set(0.035, 0.68 + 0.31 * extend, 2.4 + 0.04 * Math.sin(clock * 1.35) + 0.87 * arc)
    },
  }
}
