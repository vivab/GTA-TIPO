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
      const r = Math.hypot(u, v) * (1 + 0.065 * Math.sin(7 * a) + 0.074 * Math.sin(11 * a + 0.5))
      let f = 1 - T.MathUtils.smoothstep(r, 0.48, 0.54)
      for (let i = 0; i < 13; i++) {
        const radius = 0.56 + 0.32 * Math.abs(Math.sin(i * 107))
        const q = Math.hypot(u - radius * Math.cos(i * 17), v - radius * Math.sin(i * 17))
        f = Math.max(f, 1 - T.MathUtils.smoothstep(q, 0.012, 0.03 + 0.035 * Math.abs(Math.cos(i * 29))))
      }
      const idx = 4 * (x + y * n)
      rgba.fill(255, idx, idx + 3)
      rgba[idx + 3] = 255 * f
    }
  const map = new T.DataTexture(rgba, n, n)
  map.magFilter = T.LinearFilter
  map.generateMipmaps = true
  map.minFilter = T.LinearMipMapLinearFilter
  map.needsUpdate = true
  return map
}
export class Drops {
  constructor(scene, npc) {
    this.npc = npc
    const skeleton = npc.root.getObjectByName('Skin').skeleton
    this.transforms = new Map(
      skeleton.bones.map((b, i) => [b.name, { bone: b, inv: skeleton.boneInverses[i] }]),
    )
    this.particles = new T.InstancedMesh(
      new T.SphereGeometry(1, 7, 5),
      new T.MeshStandardMaterial({ color: 0x850d0a, roughness: 0.2 }),
      MAX_DROPS,
    )
    this.spots = new T.InstancedMesh(
      new T.PlaneGeometry(),
      new T.MeshStandardMaterial({
        map: spatter(),
        color: 0x55080c,
        roughness: 0.58,
        alphaTest: 0.12,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      MAX_SPOTS,
    )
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
    this.flying = []
    this.spots.count = this.particles.count = this.cursor = 0
  }
  spit() {
    const head = this.npc.b.head
    const mouth = head.localToWorld(new V(0, -0.031, 0.127))
    const forward = new V(0, -0.17, 1).transformDirection(head.matrixWorld)
    for (let i = 0; i < 17 && this.flying.length < MAX_DROPS; i++) {
      const v = forward.clone().multiplyScalar(1.1 + Math.random() * 1.7)
      v.addScaledVector(new V().randomDirection(), 0.09 + 0.26 * Math.random())
      this.flying.push({ p: mouth.clone(), v, r: 0.002 + Math.random() * 0.004 })
    }
  }
  splash(hit, dir) {
    const stage = hit.mark?.stage ?? hit.stage
    if (stage < 3 || hit.mark?.delay > 0 || ['Hair', 'Shoes'].includes(hit.surface)) return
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
    const count = Math.floor((hit.sharp ? 34 : cloth ? 10 : 24) * force * (stage === 4 ? 1.45 : 1))
    const floor = ground(start.x, start.z)
    for (let i = 0; i < count && this.flying.length < MAX_DROPS; i++) {
      const side = new V().randomDirection()
      const v = side
        .multiplyScalar(0.52 + Math.random())
        .addScaledVector(axis, 0.32 + Math.random() * 0.54)
      v.y += 0.21
      v.multiplyScalar((cloth ? 0.63 : 1) * (0.72 + Math.random() * 1.14) * force)
      if (start.y - floor < 0.24) v.y = Math.abs(v.y)
      const r = 0.0019 + 0.0052 * Math.random() ** 2
      this.flying.push({ p: start.clone(), v, r })
    }
  }
  stain(p, r, v) {
    if (this.spots.count === MAX_SPOTS) return
    const t = this.temp
    t.position.set(p.x, ground(p.x, p.z) + 0.0045, p.z)
    const lateral = Math.hypot(v.x, v.z)
    const stretch = Math.min(2.4, 1 + lateral / Math.max(0.7, Math.abs(v.y)))
    t.rotation.set(-Math.PI / 2, 0, -Math.atan2(v.z, v.x) + 0.33 * (Math.random() - 0.5))
    t.scale.set(r * (10 + Math.random() * 5) * stretch, r * (9 + Math.random() * 4), 1)
    this.spots.setColorAt(this.cursor, new T.Color().setScalar(0.64 + Math.random() * 0.62))
    this.spots.instanceColor.needsUpdate = true
    t.updateMatrix()
    this.spots.setMatrixAt(this.cursor, t.matrix)
    this.spots.instanceMatrix.needsUpdate = true
    this.cursor = (this.cursor + 1) % MAX_SPOTS
    this.spots.count = Math.min(MAX_SPOTS, this.spots.count + 1)
  }
  tick(dt) {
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
    for (const m of this.npc.trauma.marks) {
      const duration = m.sharp ? 70 : m.stage === 4 ? 54 : m.cloth ? 25 : 34
      if (m.stage < 3 || m.delay > 0 || m.fresh > duration) continue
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
      const interval = m.sharp ? 0.12 : m.stage === 4 ? 0.17 : 0.28
      m.bleedIn =
        interval *
        (1 + 7 * (m.fresh / duration) ** 1.4) *
        (m.cloth ? 1.55 : 1) *
        (0.73 + Math.random() * 0.54)
      const normal = n.clone().transformDirection(frame)
      const p = m.center.clone().applyMatrix4(frame).addScaledVector(normal, 0.01)
      const v = normal.multiplyScalar(0.16 + Math.random() * 0.24)
      v.x += (Math.random() - 0.5) * 0.24
      v.z += (Math.random() - 0.5) * 0.24
      this.flying.push({
        p,
        v,
        r: (m.sharp ? 0.0068 : m.stage === 4 ? 0.0058 : 0.0042) * (0.82 + Math.random() * 0.58),
      })
    }
    const t = this.temp
    let count = 0
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const { p, v, r } = this.flying[i]
      v.y -= 9.81 * dt
      p.addScaledVector(v, dt)
      if (p.y <= ground(p.x, p.z) + r) {
        this.stain(p, r, v)
        this.flying.splice(i, 1)
        continue
      }
      t.position.copy(p)
      t.quaternion.setFromUnitVectors(down, v.clone().normalize())
      t.scale.set(r, r * (1 + Math.min(1.7, Math.abs(v.y) * 0.45)), r)
      t.updateMatrix()
      this.particles.setMatrixAt(count++, t.matrix)
    }
    this.particles.count = count
    if (count) this.particles.instanceMatrix.needsUpdate = true
  }
}
