import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// Bake coloured details into one mesh per moving assembly. The sight dots,
// muzzle flash and player's hand have their own lighting.
function assembly(material) {
  const parts = []
  function box(color, x, y, z, width, height, length, radius = 0.001, angle = 0) {
    const geo = new RoundedBoxGeometry(width, height, length, 1, radius)
    geo.rotateX(angle)
    geo.translate(x, y, z)
    const rgb = new T.Color(color)
    const tint = []
    for (let i = 0; i < geo.attributes.position.count; i++) tint.push(rgb.r, rgb.g, rgb.b)
    geo.setAttribute('color', new T.Float32BufferAttribute(tint, 3))
    parts.push(geo)
  }
  return {
    box,
    build() {
      const mesh = new T.Mesh(mergeGeometries(parts), material)
      for (const g of parts) g.dispose()
      return mesh
    },
  }
}

function receiver() {
  const { box, build } = assembly(new T.MeshStandardMaterial({ roughness: 0.7, vertexColors: true }))
  const lower = 0x252a30,
    grip = 0x181b1e,
    pin = 0x71777a
  box(lower, 0, -0.024, -0.042, 0.035, 0.021, 0.164, 0.004)
  box(lower, 0, -0.064, 0.014, 0.032, 0.105, 0.05, 0.009, -0.15)
  box(grip, 0, -0.118, 0.023, 0.036, 0.011, 0.058, 0.004, -0.15)
  // Recessed guard and trigger.
  box(grip, 0, -0.061, -0.028, 0.017, 0.005, 0.051, 0.002, -0.09)
  box(grip, 0, -0.047, -0.052, 0.019, 0.032, 0.006, 0.003, -0.12)
  box(pin, 0, -0.043, -0.021, 0.009, 0.021, 0.006, 0.002, 0.2)
  box(pin, 0, -0.052, -0.023, 0.009, 0.007, 0.006, 0.002, -0.45)
  for (const s of [-1, 1]) {
    box(grip, s * 0.014, -0.079, 0.015, 0.006, 0.068, 0.045, 0.003, -0.15)
    for (let i = 0; i < 9; i++)
      box(
        0x32353a,
        s * 0.017,
        -0.053 - i * 0.006,
        0.011 + i * 0.0009,
        0.0015,
        0.002,
        0.033,
        0.0007,
        -0.15,
      )
    box(pin, s * 0.017, -0.028, -0.006, 0.004, 0.006, 0.021, 0.001)
    box(grip, s * 0.016, -0.025, -0.091, 0.004, 0.005, 0.048)
  }
  return build()
}

function slide() {
  const { box, build } = assembly(
    new T.MeshStandardMaterial({ roughness: 0.42, metalness: 0.37, vertexColors: true }),
  )
  const steel = 0x454e58,
    black = 0x171b23,
    edge = 0x69717c,
    brass = 0xc58a44
  box(steel, 0, 0, -0.047, 0.034, 0.031, 0.192, 0.004)
  box(black, 0, -0.014, -0.043, 0.035, 0.003, 0.177)
  box(black, 0, 0.001, 0.049, 0.024, 0.022, 0.004, 0.002)
  box(steel, 0, 0.001, 0.051, 0.019, 0.018, 0.002, 0.001)
  box(black, 0, 0.015, -0.044, 0.021, 0.002, 0.172)
  box(edge, 0, 0.014, -0.023, 0.032, 0.005, 0.036, 0.002)
  box(black, 0, 0.015, -0.023, 0.026, 0.004, 0.033)
  box(brass, 0, 0.015, -0.023, 0.015, 0.005, 0.029, 0.001)
  box(black, 0, 0.019, -0.129, 0.006, 0.009, 0.012)
  box(black, 0, 0.016, 0.034, 0.032, 0.005, 0.013)
  for (const s of [-1, 1]) {
    box(edge, s * 0.014, 0.013, -0.045, 0.002, 0.002, 0.18)
    box(black, s * 0.01, 0.02, 0.034, 0.011, 0.009, 0.015)
    for (const z of [0.041, 0.034, 0.027, 0.02, 0.013, 0.006, -0.09, -0.097, -0.104, -0.111, -0.118]) {
      box(black, s * 0.017, 0.0005, z, 0.002, 0.021, 0.003, 0.0008, -0.25)
      box(edge, s * 0.017, 0.0005, z - 0.002, 0.0015, 0.021, 0.001, 0.0004, -0.25)
    }
    box(brass, s * 0.017, -0.006, -0.046, 0.001, 0.002, 0.026)
  }
  const moving = build()
  const sights = assembly(new T.MeshBasicMaterial({ vertexColors: true }))
  for (const s of [-1, 1]) sights.box(0xdaf6db, s * 0.009, 0.021, 0.042, 0.003, 0.003, 0.001)
  sights.box(0xffad38, 0, 0.021, -0.123, 0.003, 0.004, 0.001)
  moving.add(sights.build())
  return moving
}

function flashSprite() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const ctx = canvas.getContext('2d')
  const glow = ctx.createRadialGradient(48, 48, 1, 48, 48, 47)
  glow.addColorStop(0, '#ffffeb')
  glow.addColorStop(0.21, '#ffe7a7')
  glow.addColorStop(0.43, '#ffb83c99')
  glow.addColorStop(1, '#ff7b1300')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 96, 96)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  const flash = new T.Sprite(
    new T.SpriteMaterial({ map, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false }),
  )
  flash.position.set(0, 0, -0.17)
  return flash
}
export function sidearm(camera, hand) {
  const rig = new T.Group()
  rig.name = 'KineticPistol'
  const moving = slide(),
    flash = flashSprite()
  hand.visible = true
  hand.scale.setScalar(0.85)
  hand.position.set(0.033, -0.08, 0.058)
  hand.rotation.order = 'YXZ'
  hand.rotation.set(0.38, 0.38, -1.34)
  rig.add(receiver(), moving, flash, hand)
  rig.visible = false
  camera.add(rig)
  let equipped = false,
    age = 1,
    clock = 0
  return {
    get equipped() {
      return equipped
    },
    equip(value) {
      equipped = value
      this.tick(0)
    },
    fire() {
      if (!equipped || age < 0.28) return false
      age = 0
      this.tick(0)
      return true
    },
    tick(dt, hidden = false) {
      age += dt
      clock += dt
      rig.visible = equipped && !hidden
      if (!rig.visible) return
      const recoil = (1 - Math.exp(-65 * (age + 0.01))) * Math.exp(-14 * age)
      const scale = 1 / camera.zoom
      const x = Math.min(0.143, 0.153 * camera.aspect)
      rig.scale.setScalar(scale)
      rig.position.set(
        (x + 0.002 * Math.cos(clock * 1.65)) * scale,
        (-0.088 + 0.003 * Math.sin(clock * 1.98) + recoil * 0.022) * scale,
        -0.379 + recoil * 0.044,
      )
      rig.rotation.set(0.066 + 0.29 * recoil, x * 0.94, -0.046 - 0.037 * recoil)
      moving.position.z = 0.036 * Math.exp(-24 * age)
      flash.visible = age < 0.063
      flash.material.opacity = 1 - T.MathUtils.smoothstep(age, 0.015, 0.063)
      flash.scale.setScalar(0.11 + 0.06 * recoil)
    },
  }
}
