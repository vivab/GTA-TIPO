import { StainField } from './stain-field.js'
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { ground } from './room.js'
const V = T.Vector3
const MAX_DROPS = 128,
  MAX_SPOTS = 1024
const down = new V(0, -1, 0)
// A small shared alpha mask with a broken rim and satellite specks.
function spatter() {
  const n = 96,
    rgba = new Uint8Array(n * n * 4)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = (x / n) * 2 - 1,
        v = (y / n) * 2 - 1,
        a = Math.atan2(v, u)
      const r =
        Math.hypot(u, v * (1 + 0.26 * u)) *
        (1 +
          0.065 * Math.sin(7 * a) +
          0.074 * Math.sin(11 * a + 0.5) +
          0.047 * Math.sin(29 * a) +
          0.055 * Math.sin(x * 63 + y * 111))
      let f = 1 - T.MathUtils.smoothstep(r, 0.48, 0.54)
      for (let i = 0; i < 13; i++) {
        const radius = 0.56 + 0.32 * Math.abs(Math.sin(i * 107))
        const q = Math.hypot(u - radius * Math.cos(i * 17), v - radius * Math.sin(i * 17))
        f = Math.max(f, 1 - T.MathUtils.smoothstep(q, 0.012, 0.03 + 0.035 * Math.abs(Math.cos(i * 29))))
      }
      const idx = 4 * (x + y * n)
      rgba.fill(214 + 35 * (1 - r) + 6 * Math.sin(x * 23 + y * 38), idx, idx + 3)
      rgba[idx + 3] = 255 * f
    }
  const map = new T.DataTexture(rgba, n, n)
  map.magFilter = T.LinearFilter
  map.generateMipmaps = true
  map.minFilter = T.LinearMipMapLinearFilter
  map.needsUpdate = true
  return map
}
// Taper the rear of a rounded drop and darken its edge. Stretch along
// velocity at render time without drawing opaque triangles at close range.
function dropShape() {
  const geometry = new T.SphereGeometry(1, 7, 5)
  const p = geometry.attributes.position
  const colors = []
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i),
      width = 1 - 0.28 * y
    p.setXYZ(i, p.getX(i) * width, y, p.getZ(i) * width)
    colors.push(1 - 0.24 * y, 1 - 0.23 * y, 1 - 0.2 * y)
  }
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  return geometry
}
export class Drops {
  constructor(scene, npc) {
    this.npc = npc
    this.scene = scene
    const skeleton = npc.root.getObjectByName('Skin').skeleton
    this.transforms = new Map(
      skeleton.bones.map((b, i) => [b.name, { bone: b, inv: skeleton.boneInverses[i] }]),
    )
    this.particles = new T.InstancedMesh(
      dropShape(),
      new T.MeshBasicMaterial({
        color: 0x73080b,
        vertexColors: true,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
      }),
      MAX_DROPS,
    )
    this.spots = new T.InstancedMesh(
      new T.PlaneGeometry(),
      new T.MeshStandardMaterial({
        map: spatter(),
        color: 0x55080c,
        roughness: 0.39,
        alphaTest: 0.12,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      MAX_SPOTS,
    )
    this.clock = { value: 0 }
    this.deposit = new T.InstancedBufferAttribute(new Float32Array(MAX_SPOTS), 1)
    this.spots.geometry.setAttribute('deposit', this.deposit)
    this.spots.material.onBeforeCompile = (shader) => {
      shader.uniforms.stainClock = this.clock
      shader.vertexShader =
        'attribute float deposit; varying float wet; uniform float stainClock;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n wet=1.-smoothstep(1.,38.,stainClock-deposit);',
        )
      shader.fragmentShader =
        'varying float wet;\n' +
        shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            '#include <color_fragment>\n diffuseColor.rgb*=mix(vec3(.43,.58,.52),vec3(1.45,1.,1.),wet);',
          )
          .replace(
            '#include <roughnessmap_fragment>',
            '#include <roughnessmap_fragment>\n roughnessFactor=mix(.96,.41,wet);',
          )
    }
    this.spots.receiveShadow = true
    for (const obj of [this.spots, this.particles]) {
      obj.frustumCulled = false
      obj.instanceMatrix.setUsage(T.DynamicDrawUsage)
      scene.add(obj)
    }
    const crown = new RoundedBoxGeometry(0.0085, 0.012, 0.006, 2, 0.0023)
    const ivory = new T.MeshStandardMaterial({ color: 0xe5d6b7, roughness: 0.36 })
    this.teeth = [1, 2].map(() => {
      const mesh = new T.Mesh(crown, ivory)
      mesh.castShadow = true
      scene.add(mesh)
      return { mesh, v: new V(), rest: false }
    })
    this.temp = new T.Object3D()
    this.reset()
  }
  reset() {
    for (const t of this.teeth) t.mesh.visible = false
    this.clock.value = 0
    this.deadTime = 0
    this.npc.trauma.bloodOpacity = 1
    this.field?.reset()
    this.spots.material.opacity = 1
    this.flying = []
    this.outlets = []
    this.spots.count = this.particles.count = this.cursor = 0
  }
  // Sample a cone around the spray axis. Small fast flecks travel further
  // than the heavier centre, with a different spread for each burst.
  spray(p, axis, count, speed, spread, scale = 1) {
    const floor = ground(p.x, p.z)
    const tangent = new V()
      .crossVectors(axis, Math.abs(axis.y) > 0.9 ? new V(1, 0, 0) : new V(0, 1, 0))
      .normalize()
    const up = new V().crossVectors(tangent, axis)
    for (let i = 0; i < count && this.flying.length < MAX_DROPS; i++) {
      const size = Math.random() ** 2
      const angle = Math.random() * Math.PI * 2
      const radius = Math.sqrt(Math.random()) * spread
      const v = axis
        .clone()
        .addScaledVector(tangent, Math.cos(angle) * radius)
        .addScaledVector(up, Math.sin(angle) * radius * 0.66)
        .normalize()
        .multiplyScalar(speed * (0.5 + 0.65 * Math.random()) * (1 - 0.38 * size))
      v.y += 0.21
      if (p.y - floor < 0.19) v.y = Math.max(v.y, -0.22 * v.y)
      const r = scale * (0.00095 + 0.003 * size)
      this.flying.push({ p: p.clone(), v, r })
    }
  }
  spit() {
    const head = this.npc.b.head
    const mouth = head.localToWorld(new V(0, -0.031, 0.127))
    const forward = new V(0, -0.17, 1).transformDirection(head.matrixWorld)
    this.spray(mouth, forward, 17, 2.6, 0.38)
  }
  // Sample both moving edges in their own local frames. Initial jets
  // break into smaller, slower bursts as the two sides move apart.
  jet(outlet, initial) {
    const { bone, axis, local, size, age } = outlet
    const p = bone.localToWorld(local.clone())
    const aim = axis.clone().transformDirection(bone.matrixWorld)
    const pressure = Math.exp(-0.32 * age)
    const floor = ground(p.x, p.z)
    if (!initial && p.y < floor + 0.125) {
      // Low outlets feed a pool instead of launching every drop upward.
      const offset = size * (0.018 + 0.11 * (1 - pressure)) * Math.sqrt(Math.random())
      const angle = Math.random() * Math.PI * 2
      this.stain(
        p.clone().add(new V(Math.sin(angle) * offset, 0, Math.cos(angle) * offset)),
        (0.009 + 0.011 * Math.random()) * size,
        down,
      )
      if (age > 0.6 && Math.random() > 0.3) {
        outlet.next = 0.14 + 0.26 * (1 - pressure)
        return
      }
    }
    const pulse = 0.68 + 0.32 * Math.sin(age * 8)
    const speed = (initial ? 4.7 : 0.38 + pressure * pulse * 3.4) * (p.y < floor + 0.12 ? 0.66 : 1)
    aim.y += initial ? 0.14 : -0.53 * (1 - pressure)
    this.spray(
      p,
      aim.normalize(),
      Math.ceil(size * (initial ? 44 : 2 + pressure * 9)),
      speed,
      0.5 + Math.random() * 0.55,
      Math.sqrt(size) * (initial ? 1.13 : 1.55),
    )
    outlet.next = (0.06 + 0.025 * Math.random() + 0.38 * (1 - pressure)) * (size < 0.5 ? 2.4 : 1)
  }
  splash(hit, dir) {
    if (this.deadTime >= 120) return
    if (hit.outlets) {
      for (const source of hit.outlets) {
        const outlet = { ...source, age: 0 }
        this.outlets.push(outlet)
        this.jet(outlet, true)
      }
      return
    }
    const stage = hit.mark?.stage ?? hit.stage
    if (stage < 3 || hit.mark?.delay > 0 || hit.surface === 'Shoes') return
    const force = Math.min(
      1,
      (hit.sharp ? 0.81 : 0.51) + hit.charge * 0.48 + (hit.severity || 0) * 0.014,
    )
    const axis = dir.clone().normalize().negate()
    const start = hit.world.clone().addScaledVector(axis, 0.012)
    if (hit.tooth) {
      const t = this.teeth[hit.tooth - 1]
      t.mesh.visible = true
      t.rest = false
      t.mesh.position.copy(start)
      t.v.copy(axis).multiplyScalar(1 + force)
      t.v.y += 0.62
      t.v.x += hit.tooth === 1 ? -0.53 : 0.53
    }
    const cloth = hit.surface === 'Sport'
    const speed = (cloth ? 1.8 : 3.85) * force
    const count = Math.floor((hit.sharp ? 46 : cloth ? 16 : 33) * force * (stage === 4 ? 1.3 : 1))
    const side = new V().crossVectors(axis, new V(0, 1, 0)).normalize()
    for (const k of [-1, 1]) {
      const aim = axis.clone().addScaledVector(side, k * 0.58)
      aim.y += Math.random() * 0.32
      this.spray(start, aim.normalize(), Math.ceil(count / 2), speed, 1.15)
    }
  }
  stain(p, r, v) {
    if (this.spots.count === MAX_SPOTS) {
      this.field ??= new StainField(this.scene)
      this.field.stamp(p, r)
      return
    }
    const t = this.temp
    t.position.set(p.x, ground(p.x, p.z) + 0.0045, p.z)
    const lateral = Math.hypot(v.x, v.z)
    const stretch = Math.min(2.22, 1 + lateral / Math.max(1.05, Math.abs(v.y)))
    t.rotation.set(-Math.PI / 2, 0, -Math.atan2(v.z, v.x) + 0.33 * (Math.random() - 0.5))
    const width = r * (5.6 + Math.random() * 3.8 + Math.min(3, Math.abs(v.y) * 0.65))
    t.scale.set(width * stretch, width * (0.72 + Math.random() * 0.33), 1)
    this.deposit.setX(this.cursor, this.clock.value)
    this.deposit.needsUpdate = true
    this.spots.setColorAt(this.cursor, new T.Color().setScalar(0.64 + Math.random() * 0.62))
    this.spots.instanceColor.needsUpdate = true
    t.updateMatrix()
    this.spots.setMatrixAt(this.cursor, t.matrix)
    this.spots.instanceMatrix.needsUpdate = true
    this.cursor = (this.cursor + 1) % MAX_SPOTS
    this.spots.count = Math.min(MAX_SPOTS, this.spots.count + 1)
  }
  tick(dt) {
    this.clock.value += dt
    for (const t of this.teeth) {
      if (!t.mesh.visible || t.rest) continue
      const p = t.mesh.position
      t.v.y -= 9.81 * dt
      p.addScaledVector(t.v, dt)
      t.mesh.rotation.x += 17 * dt
      t.mesh.rotation.z += dt * 6
      const floor = ground(p.x, p.z) + 0.004
      if (p.y <= floor) {
        p.y = floor
        t.v.multiplyScalar(0.54)
        t.v.y *= -0.51
        if (t.v.y < 0.22) {
          t.rest = true
          t.mesh.rotation.x = Math.PI / 2
        }
      }
    }
    if (this.npc.health.dead) this.deadTime += dt
    const opacity = 1 - T.MathUtils.smoothstep(this.deadTime, 115, 120)
    this.npc.trauma.bloodOpacity = opacity
    this.field?.tick(dt, opacity)
    if (this.deadTime >= 120) {
      if (this.spots.count) this.field?.reset()
      this.spots.count = this.particles.count = this.flying.length = 0
      return
    }
    this.spots.material.opacity = opacity
    for (const outlet of this.outlets) {
      outlet.age += dt
      outlet.next -= dt
      if (outlet.next <= 0 && this.flying.length < MAX_DROPS) this.jet(outlet, false)
    }
    for (const m of this.npc.trauma.marks) {
      const duration = m.sharp ? 70 : m.stage === 4 ? 54 : m.cloth ? 25 : 34
      if (m.stage < 3 || m.delay > 0) continue
      const aged = Math.min(1, m.fresh / duration)
      const residual = 1 - 0.78 * Math.min(1, this.deadTime / 115)
      const { bone, inv } = this.transforms.get(m.bone)
      const frame = new T.Matrix4().multiplyMatrices(bone.matrixWorld, inv)
      const n = m.normal
      // Capture the downhill tangent when the wound starts to run. The old
      // trail stays on the skin even after the character changes orientation.
      if (m.flowAngle == null) {
        const h = new V()
          .crossVectors(Math.abs(n.y) > 0.95 ? new V(0, 0, 1) : new V(0, 1, 0), n)
          .normalize()
        const v = new V().crossVectors(n, h)
        const g = down.clone().transformDirection(frame.clone().invert())
        m.flowAngle = Math.atan2(g.dot(h), -g.dot(v))
      }
      const care = this.npc.care
      const pressing =
        care?.mark === m &&
        care.age > 1.5 &&
        care.age < care.duration - 0.4 &&
        !this.npc.trauma.sleep &&
        !this.npc.health.arms[care.hand] &&
        this.npc.b['hand' + care.hand]
          .getWorldPosition(new V())
          .distanceTo(this.npc.b[care.bone].localToWorld(care.local.clone())) < 0.165
      m.bleedIn -= dt * (pressing ? 0.18 : 1)
      if (m.bleedIn > 0 || this.flying.length >= MAX_DROPS) continue
      const interval = m.sharp ? 0.36 : m.stage === 4 ? 0.5 : 0.68
      m.bleedIn =
        ((interval * (1 + 2.45 * aged ** 1.4)) / residual) *
        (m.cloth ? 1.55 : 1) *
        (0.73 + Math.random() * 0.54)
      const normal = n.clone().transformDirection(frame)
      const p = m.center.clone().applyMatrix4(frame).addScaledVector(normal, 0.01)
      const speed = (m.sharp ? 1.8 : 1.15) * (1 - 0.55 * aged) * residual
      normal.y -= aged * 0.55
      this.spray(p, normal, pressing ? 2 : m.sharp ? 6 : 4, speed, 1.38, 0.85)
    }
    const t = this.temp
    let count = 0
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const { p, v, r } = this.flying[i]
      // Finer particles decelerate faster. Intersect the actual path
      // with the ground so the imprint stays at first contact.
      v.multiplyScalar(1 / (1 + (dt * 0.00019 * v.length()) / r))
      v.y -= 9.81 * dt
      p.addScaledVector(v, dt)
      const h = ground(p.x, p.z) + r
      const floorTime = p.y <= h && v.y < 0 ? Math.min(dt, (p.y - h) / v.y) : -1
      if (floorTime >= 0) {
        p.addScaledVector(v, -floorTime)
        this.stain(p, r, v)
        this.flying.splice(i, 1)
        continue
      }
      t.position.copy(p)
      t.quaternion.setFromUnitVectors(down, v.clone().normalize())
      t.scale.set(r, Math.min(0.023, r + v.length() * 0.0034), r)
      t.updateMatrix()
      this.particles.setMatrixAt(count++, t.matrix)
    }
    this.particles.count = count
    if (count) this.particles.instanceMatrix.needsUpdate = true
  }
}
