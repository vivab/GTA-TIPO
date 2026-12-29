import { Vector3 as V, Quaternion as Q } from 'three'
import { splitSurface, closeSection } from './section-mesh.js'

// Gameplay thresholds for repeated blade contacts in the same region.
const thresholds = {
  hand: 4,
  forearm: 6,
  arm: 8,
  foot: 5,
  shin: 9,
  thigh: 11,
  neck: 10,
  belly: 15,
  lumbar: 15,
}
const bind = (s, b) => s.boneInverses[s.bones.indexOf(b)]
const origin = (s, b) => new V().setFromMatrixPosition(bind(s, b).clone().invert())

export class Sections {
  constructor(npc) {
    this.npc = npc
    this.originals = new Map()
    this.hits = new Map()
    this.loose = new Set()
    this.caps = []
    this.digits = []
    this.surfaces = []
    npc.root.traverse((m) => {
      if (m.isSkinnedMesh && ['Skin', 'Shoes', 'Sport'].includes(m.material.name)) this.surfaces.push(m)
    })
  }
  owns(col) {
    return this.digits.some((p) => p.col.handle === col.handle)
  }
  reset() {
    this.npc.body.rejoin()
    for (const [mesh, original] of this.originals) {
      mesh.geometry.dispose()
      mesh.geometry = original
      delete mesh.userData.hitCache
    }
    for (const cap of this.caps) {
      cap.removeFromParent()
      cap.geometry.dispose()
      cap.material.dispose()
    }
    for (const { body, bone, rest } of this.digits) {
      bone.position.copy(rest)
      this.npc.body.world.removeRigidBody(body)
    }
    this.originals.clear()
    this.hits.clear()
    this.loose.clear()
    this.digits.length = this.caps.length = 0
  }
  // Temporarily restore the chain lengths for the IK solve. Physics writes
  // the actual world positions back before the next render and ray tests.
  prepare() {
    for (const part of this.npc.body.parts) if (part.separated) part.bone.position.copy(part.rest)
    for (const { bone, rest } of this.digits) bone.position.copy(rest)
  }
  finger(bone, dir) {
    const { R, world } = this.npc.body
    const base = bone.getWorldPosition(new V()),
      q = bone.getWorldQuaternion(new Q())
    const mid = bone.children.find((b) => b.isBone),
      tip = mid.children.find((b) => b.isBone)
    const axis = tip
      .getWorldPosition(new V())
      .sub(base)
      .applyQuaternion(q.clone().invert())
      .multiplyScalar(1.33)
    const body = world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(...base)
        .setRotation(q)
        .setCcdEnabled(true)
        .setAngularDamping(1.7),
    )
    const col = world.createCollider(
      R.ColliderDesc.capsule(Math.max(0.004, axis.length() / 2 - 0.008), 0.009)
        .setRotation(new Q().setFromUnitVectors(new V(0, 1, 0), axis.clone().normalize()))
        .setTranslation(...axis.multiplyScalar(0.5))
        .setMass(0.042)
        .setFriction(0.67),
      body,
    )
    body.setLinvel(dir.clone().multiplyScalar(0.86), true)
    this.digits.push({
      bone,
      rest: bone.position.clone(),
      body,
      col,
      pose: [mid, tip].map((b) => [b, b.quaternion.clone()]),
    })
  }
  sync() {
    for (const { bone, body, pose } of this.digits) {
      bone.position.copy(bone.parent.worldToLocal(new V().copy(body.translation())))
      bone.quaternion.copy(bone.parent.getWorldQuaternion(new Q()).invert()).multiply(body.rotation())
      for (const [child, q] of pose) child.quaternion.copy(q)
    }
  }
  blade(hit, direction) {
    if (!hit.sharp) return
    const { zone, digit } = hit
    const limit = digit ? 2 : thresholds[zone]
    if (!limit) return
    const name = digit || hit.bone
    const { b, body, trauma } = this.npc
    const root = b[name]
    if (!root || trauma.lost.has(name)) return
    const attached = !this.loose.has(name)
    const link = body.parts.find((p) => p.name === name)
    if (!digit && !link?.joint) return
    const count = (this.hits.get(name) || 0) + 1
    this.hits.set(name, count)
    if (count < limit) return
    const descendants = new Set()
    root.traverse((bone) => {
      if (bone.isBone) descendants.add(bone)
    })
    const rim = []
    for (const mesh of this.surfaces) {
      const cut = splitSurface(mesh, root, descendants)
      if (!cut) continue
      if (!this.originals.has(mesh)) this.originals.set(mesh, mesh.geometry)
      else mesh.geometry.dispose()
      mesh.geometry = cut.geometry
      delete mesh.userData.hitCache
      rim.push(...cut.rim)
    }
    const skeleton = this.surfaces[0].skeleton
    const center = new V()
    for (const p of rim) center.add(p)
    if (rim.length) center.divideScalar(rim.length)
    else center.copy(origin(skeleton, root))
    const normal = origin(skeleton, root).sub(origin(skeleton, root.parent)).normalize()
    const size = digit ? 0.32 : name === 'spine_02' ? 1.5 : limit >= 8 ? 1.18 : 0.82
    hit.outlets = []
    for (const bone of [root.parent, root]) {
      const inverse = bind(skeleton, bone)
      const axis = normal.clone().multiplyScalar(bone === root ? -1 : 1)
      if (rim.length) this.caps.push(closeSection(rim, bone, inverse, center, axis))
      hit.outlets.push({
        bone,
        local: center.clone().applyMatrix4(inverse),
        axis: axis.transformDirection(inverse),
        size,
      })
    }
    const dir = direction.clone().normalize()
    if (digit) this.finger(root, dir)
    else body.separate(link, descendants, dir)
    for (const part of descendants) this.loose.add(part.name)
    trauma.lost.add(name)
    hit.separated = name
    hit.event = 'Отделение'
    if (!attached) return
    this.npc.grip.release()
    this.npc.care = null
    if (!digit && !trauma.down) trauma.down = 'kd'
  }
}
