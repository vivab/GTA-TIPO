import { Vector3 as V, Quaternion as Q, MathUtils } from 'three'
import { pick, identify } from './impact.js'

export const propNames = { fall: 'Падение', box: 'Ящик', ball: 'Мяч', rod: 'Стержень' }
const typeOf = (p) => p.type || (p.size > 0.25 ? 'box' : 'ball')
const vec = (a) => new V().copy(a)

// Read pre-solver velocities, then confirm a real contact after Rapier steps.
// Pick just one contact per impact even when a crate covers several body links.
export class PropContacts {
  constructor(npc) {
    this.npc = npc
    this.world = npc.body.world
    this.links = new Map(npc.body.parts.map((link) => [link.col.handle, link]))
    this.skin = npc.root.getObjectByName('Skin')
    this.reset()
  }
  reset() {
    this.landingLock = 0
    this.motion = new Map()
  }
  before(dt) {
    this.landingLock = Math.max(0, this.landingLock - dt)
    for (const prop of this.npc.props) {
      let m = this.motion.get(prop)
      if (!m) {
        m = { v: new V(), w: new V(), center: new V(), lock: 0 }
        this.motion.set(prop, m)
      }
      m.lock = Math.max(0, m.lock - dt)
      m.v.copy(prop.body.linvel())
      m.w.copy(prop.body.angvel())
      m.center.copy(prop.body.worldCom())
    }
    for (const link of this.links.values()) {
      link.previousVelocity ??= new V()
      link.previousVelocity.copy(link.body.linvel())
    }
  }
  surface(link, contact, dir) {
    const start = contact.clone().addScaledVector(dir, -0.085)
    const result = pick(this.npc.root, start, dir, 0.23)
    if (result && result.world.distanceTo(contact) < 0.111) return result
    // A cloth edge or a gap between meshes can miss the triangle query.
    // Use the physical contact, transformed through the actual link.
    const bone = link.bone
    const bind = this.skin.skeleton.boneInverses[this.skin.skeleton.bones.indexOf(bone)].clone().invert()
    const point = bone.worldToLocal(contact.clone()).applyMatrix4(bind)
    const normal = dir.clone().negate().applyQuaternion(bone.getWorldQuaternion(new Q()).invert())
    const surface = /^(head|neck|lowerarm|hand)/.test(link.name) ? 'Skin' : 'Sport'
    return { ...identify(point, surface), point, normal, world: contact, bone: link.name, surface }
  }
  // Measure incoming normal speed before Rapier resolves the contact.
  // Resting bodies, sliding, props and contacts between limbs are excluded.
  landing() {
    const n = this.npc
    if (this.landingLock > 0 || n.phase !== 'fall' || n.health.dead || n.age < 0.12) return
    let best
    for (const link of this.links.values()) {
      if (link.detached || !link.previousVelocity || link.previousVelocity.lengthSq() < 2.75 ** 2)
        continue
      this.world.contactPairsWith(link.col, (other) => {
        const obstacle = other.parent()
        if (obstacle && !obstacle.isFixed()) return
        this.world.contactPair(link.col, other, (manifold, flipped) => {
          const dir = vec(manifold.normal()).multiplyScalar(flipped ? -1 : 1)
          const speed = link.previousVelocity.dot(dir)
          if (speed < 2.75 || dir.y > -0.45) return
          for (let i = 0; i < manifold.numSolverContacts(); i++) {
            if (manifold.solverContactDist(i) > 0.006) continue
            const score = speed * (link.name === 'head' ? 1.17 : link.mass > 4 ? 1 : 0.78)
            if (!best || score > best.score)
              best = { link, dir, speed, score, point: vec(manifold.solverContactPoint(i)) }
          }
        })
      })
    }
    if (!best) return
    const { link, dir, speed, point } = best
    const hit = this.surface(link, point, dir.clone().negate())
    hit.source = 'fall'
    hit.severity = Math.min(9, (speed - 2.75) * 1.25)
    this.landingLock = 0.65
    n.strike(hit, dir.negate(), MathUtils.clamp((speed - 2.75) / 6, 0, 1))
  }
  after() {
    this.landing()
    for (const [prop, m] of this.motion) {
      if (m.lock > 0 || prop.body.isSleeping() || (prop.held && !prop.swing)) continue
      if (m.v.lengthSq() < 1 && m.w.lengthSq() < 5) continue
      let best = null
      this.world.contactPairsWith(prop.col, (col) => {
        const link = this.links.get(col.handle)
        if (!link || link.detached) return
        this.world.contactPair(prop.col, col, (manifold, flipped) => {
          const dir = vec(manifold.normal()).multiplyScalar(flipped ? -1 : 1)
          for (let i = 0; i < manifold.numSolverContacts(); i++) {
            const contact = vec(manifold.solverContactPoint(i))
            const velocity = new V().crossVectors(m.w, contact.clone().sub(m.center)).add(m.v)
            const speed = velocity.dot(dir)
            const closing = speed - link.previousVelocity.dot(dir)
            if (speed < 1.38 || closing < 1.42 || manifold.solverContactDist(i) > 0.004) continue
            const severity =
              Math.min(closing, speed * 1.4) *
              Math.sqrt(prop.body.mass()) *
              (prop.type === 'rod' ? 1.25 : 1)
            if (!best || severity > best.severity) best = { link, contact, dir, severity }
          }
        })
      })
      if (!best) continue
      m.lock = 0.46
      const { link, contact, dir, severity } = best
      const hit = this.surface(link, contact, dir)
      hit.source = typeOf(prop)
      hit.severity = severity
      this.npc.strike(hit, dir, MathUtils.clamp((severity - 1.4) / 14, 0, 1))
      prop.swing = 0
    }
  }
}

// A compliant grip transfers forces in both directions. The hand can slip,
// follow a moving support, or pull an unsecured box over with the character.
export class FallGrip {
  constructor(npc) {
    this.npc = npc
    this.arms = ['_l', '_r'].map((side) => ({
      side,
      hand: npc.body.parts.find((p) => p.name === 'hand' + side).body,
      upper: npc.body.parts.find((p) => p.name === 'upperarm' + side).body,
    }))
    this.reset()
  }
  reset() {
    this.current = null
    this.elapsed = 0
    this.released = false
  }
  release() {
    this.current = null
    this.released = true
  }
  find() {
    let best = 0.61
    for (const arm of this.arms) {
      if (this.npc.health.arms[arm.side]) continue
      const palm = vec(arm.hand.worldCom())
      const shoulder = vec(arm.upper.translation())
      for (const p of [...this.npc.supports, ...this.npc.props]) {
        if (!p.fixed && (p.held || typeOf(p) !== 'box' || vec(p.body.linvel()).length() > 1.45)) continue
        const hit = p.col.projectPoint(palm, false)
        if (!hit) continue
        const target = vec(hit.point)
        if (!p.fixed) {
          // Seek the upper rim of a crate rather than its smooth sides.
          const local = target
            .clone()
            .sub(p.body.translation())
            .applyQuaternion(new Q().copy(p.body.rotation()).invert())
          local.y = p.size
          target.copy(local).applyQuaternion(p.body.rotation()).add(p.body.translation())
        }
        const dist = palm.distanceTo(target)
        if (dist >= best || shoulder.distanceTo(target) > 0.72 || target.y < 0.34) continue
        best = dist
        const anchor = p.fixed
          ? target
          : target.sub(p.body.translation()).applyQuaternion(new Q().copy(p.body.rotation()).invert())
        this.current = { arm, p, anchor, latched: false, time: 0 }
      }
    }
  }
  step(dt) {
    this.elapsed += dt
    const s = this.npc.state
    if (this.released) return
    if (this.npc.trauma.sleep > 0 || s.consciousness < 0.3 || this.elapsed > 1.3) {
      this.release()
      return
    }
    if (!this.current && this.elapsed < 0.64) this.find()
    const grip = this.current
    if (!grip) return
    grip.time += dt
    const { p, anchor, arm } = grip
    const goal = p.fixed
      ? anchor
      : anchor.clone().applyQuaternion(p.body.rotation()).add(p.body.translation())
    const palm = vec(arm.hand.worldCom())
    const diff = goal.clone().sub(palm)
    const distance = diff.length()
    if (distance < 0.152) grip.latched = true
    if (
      p.held ||
      distance > (grip.latched ? 0.34 : 0.67) ||
      (!grip.latched && grip.time > 0.34) ||
      vec(arm.upper.translation()).distanceTo(goal) > 0.87
    ) {
      this.release()
      return
    }
    const relative = vec(arm.hand.linvel())
    if (!p.fixed) relative.sub(p.body.velocityAtPoint(goal))
    const force = diff
      .multiplyScalar(grip.latched ? 1560 : 465)
      .addScaledVector(relative, grip.latched ? -24 : -17)
    const impulse = force.clampLength(0, (grip.latched ? 260 : 94) * s.strength).multiplyScalar(dt)
    arm.hand.applyImpulse(impulse, true)
    if (grip.latched) {
      if (!p.fixed) p.body.applyImpulseAtPoint(impulse.clone().negate(), goal, true)
      s.stamina = Math.max(0, s.stamina - 0.12 * dt)
      for (const finger of ['index', 'middle', 'ring', 'pinky']) {
        for (const n of [1, 2, 3])
          this.npc.b[finger + '_0' + n + arm.side].rotation.z = arm.side === '_l' ? -0.84 : 0.84
      }
    }
  }
}
