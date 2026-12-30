import { kickPose } from './kick.js'
import { fists } from './fist.js'
import { Stance } from './stance.js'
import { Locomotion } from './locomotion.js'
import { steerCrowd, settleKneel } from './encounter.js'
import { respond, careGoal } from './care.js'
import { assess, freshState, recoverState } from './health.js'
import * as T from 'three'
import { Trauma, isHead } from './impact.js'
import { Skin } from './skin.js'
import { PropContacts, FallGrip } from './contacts.js'
import { Sections } from './sections.js'
import { Body } from './body.js'
import { contact, ground, bounds } from './room.js'
const V = T.Vector3,
  Q = T.Quaternion,
  Y = new V(0, 1, 0)
const { clamp, smoothstep, damp } = T.MathUtils
const pos = (b) => b.getWorldPosition(new V())
const angle = (x) => Math.atan2(Math.sin(x), Math.cos(x))
const worldRot = (b) => b.getWorldQuaternion(new Q())
function aim(b, child, target) {
  const at = pos(b)
  const q = new Q().setFromUnitVectors(
    pos(child).sub(at).normalize(),
    target.clone().sub(at).normalize(),
  )
  b.quaternion.copy(worldRot(b.parent).invert().multiply(q).multiply(worldRot(b)))
}
// Analytical two-link IK with a pole vector to choose the bend plane.
function reach(a, b, c, target, pole) {
  const p = pos(a),
    dir = target.clone().sub(p)
  const l = b.position.length(),
    m = c.position.length(),
    d = clamp(dir.length(), Math.abs(l - m) + 0.001, l + m - 0.0001)
  dir.normalize()
  const t = (l * l - m * m + d * d) / (2 * d)
  const bend = pole.addScaledVector(dir, -pole.dot(dir)).normalize()
  aim(a, b, p.addScaledVector(dir, t).addScaledVector(bend, Math.sqrt(Math.max(0, l * l - t * t))))
  aim(b, c, target)
}
// Twist the upper arm around its long axis so that the physical elbow
// hinge bends in the IK plane. Keep the knuckles aligned with the forearm.
function boxArm(n, a, e, hand, point, pole, mix) {
  const upper = n.armLinks[a.name],
    lower = n.armLinks[e.name]
  const oldA = a.quaternion.clone(),
    oldE = e.quaternion.clone()
  reach(a, e, hand, point, pole)
  const u = pos(e).sub(pos(a)).normalize(),
    v = pos(hand).sub(pos(e)).normalize()
  const axis = v.clone().cross(u).normalize()
  const q = worldRot(a)
  const hinge = new V(1, 0, 0)
    .applyQuaternion(upper.q.clone().invert())
    .applyQuaternion(q)
    .projectOnPlane(u)
    .normalize()
  const roll = Math.atan2(u.dot(hinge.clone().cross(axis)), hinge.dot(axis))
  q.premultiply(new Q().setFromAxisAngle(u, roll))
  a.quaternion.copy(worldRot(a.parent).invert()).multiply(q)
  const bend = Math.acos(clamp(u.dot(v), -1, 1))
  const rest = upper.off.angleTo(lower.off)
  e.quaternion
    .copy(upper.q)
    .invert()
    .multiply(new Q().setFromAxisAngle(new V(1, 0, 0), clamp(rest - bend, -2.31, 0.19)))
    .multiply(lower.q)
  a.quaternion.slerp(oldA, 1 - mix)
  e.quaternion.slerp(oldE, 1 - mix)
  hand.quaternion.slerp(new Q(), mix)
}
export class Person {
  constructor(scene, model, world, R, props, supports = []) {
    this.root = model
    this.bounds = new T.Box3()
    this.boundPoint = new V()
    scene.add(model)
    this.b = {}
    this.morph = []
    this.props = props
    this.supports = supports
    model.traverse((o) => {
      if (o.isBone) this.b[o.name] = o
      if (!o.isMesh) return
      if (['Brows', 'Lashes'].includes(o.material.name)) o.material.depthWrite = false
      o.frustumCulled = false
      o.castShadow = !['Brows', 'Lashes', 'Eyes'].includes(o.material.name)
      o.receiveShadow = true
      if (o.morphTargetInfluences) this.morph.push(o)
    })
    this.closed = fists(this.b)
    this.trauma = new Trauma()
    this.skin = new Skin(model)
    this.rest = this.b.pelvis.position.clone()
    this.shadow = contact(scene, 1.55)
    this.feet = [contact(scene, 0.46), contact(scene, 0.46)]
    this.reset()
    this.pose(0, new V(0, 1.6, 3))
    this.body = new Body(R, world, this.b)
    this.armLinks = Object.fromEntries(this.body.parts.map((p) => [p.name, p]))
    this.sections = new Sections(this)
    this.grip = new FallGrip(this)
    this.contacts = new PropContacts(this)
    this.body.follow(true)
    this.updateBounds()
  }
  reset() {
    this.life = this.rescuer = this.followThrough = this.kick = null
    this.alarm = this.assistedUntil = 0
    this.dragged = false
    this.sections?.reset()
    this.trauma.clear()
    this.blood?.reset()
    this.health = assess(this.trauma)
    this.stance = new Stance()
    this.intent = null
    this.motion = new Locomotion()
    this.attackPoint = null
    this.bend = 0
    this.enemy = null
    this.swingTime = 0
    this.cool = 0
    this.threat = 0
    this.grabbed = false
    this.seatPause = 0
    this.braceLoad = 0
    this.flinchDelay = 0
    this.combo = 0
    this.trail = this.target = this.route = null
    this.neighbours = []
    this.spaceBlocked = false
    this.care = null
    this.counterTime = 0
    this.counter = null
    this.counterPose = null
    this.defending = false
    this.recovering = 0
    this.skin.update(this.trauma, 0.11, 0)
    this.state = freshState()
    this.root.position.copy(this.home || new V())
    this.root.rotation.set(0, 0, 0)
    this.plants = {}
    this.lastStep = 0
    this.support = {}
    this.t = 0
    this.nextBlink = 2
    this.stride = 0
    this.walk = 0
    this.look = 0
    this.lean = new V()
    this.phase = 'idle'
    this.age = 0
    this.guard = 0
    this.soundTime = 0
    this.grip?.reset()
    this.contacts?.reset()
    this.riseDelay = 0
    this.settleTime = 0
    this.pendingResume = false
    this.velocity = new V()
    this.gaitVelocity = new V()
    this.goal = new V()
    this.recovery = null
    if (this.body) {
      this.pose(0, new V(0, 1.6, 3))
      this.body.follow(true)
      this.updateBounds()
    }
  }
  // An actor may have parts far from its pelvis. Derive a conservative
  // broad-phase box from the live rig rather than the original bind pose.
  updateBounds() {
    this.bounds.makeEmpty()
    for (const { bone } of this.body.parts)
      this.bounds.expandByPoint(this.boundPoint.setFromMatrixPosition(bone.matrixWorld))
    for (const { bone } of this.sections.digits)
      this.bounds.expandByPoint(this.boundPoint.setFromMatrixPosition(bone.matrixWorld))
    this.bounds.expandByScalar(0.39)
  }
  hear(source) {
    this.sound = source.clone()
    this.soundTime = 1.65
    this.state.stress += 0.08
  }
  push(direction, power, hit = 'spine_03') {
    const s = this.state
    if (this.phase === 'rise' || this.phase === 'sit' || this.phase === 'fall') {
      this.interruptRise()
      this.body.parts
        .find((p) => p.name === hit)
        ?.body.applyImpulse(direction.clone().multiplyScalar(power * 12), true)
      return
    }
    const dir = direction.clone().setY(0).normalize()
    s.balance = Math.max(0, s.balance - (power * 0.56) / s.strength)
    s.fear = clamp(s.fear + power * 0.22, 0, 1)
    s.pain = clamp(s.pain + power * 0.14, 0, 1)
    s.stress = clamp(s.stress + 0.25 * power, 0, 1)
    s.aggression = Math.min(1, s.aggression + 0.13 * power)
    s.stamina = Math.max(0, s.stamina - 0.14 * power)
    this.age = 0
    if (s.balance < 0.21) {
      this.phase = 'fall'
      this.grip.reset()
      this.settleTime = 0
      this.seatPause = 0.9
      this.body.release(dir, Math.max(1.5, power), hit)
    } else {
      this.phase = 'stumble'
      this.velocity.addScaledVector(dir, power * 1.22)
      this.lean.copy(dir).multiplyScalar(power * 0.37)
    }
  }
  interruptRise() {
    this.braceLoad = this.flinchDelay = 0
    this.riseDelay = 2.3
    this.settleTime = 0
    if (this.phase === 'rise' || this.phase === 'sit') {
      this.body.resumeDynamics()
      this.phase = 'fall'
      this.age = 0
      this.recovery = null
      this.pendingResume = false
      this.plants = {}
    }
    this.grip.release()
  }
  strike(hit, direction, power = 0) {
    const t = this.trauma,
      s = this.state
    if (!hit || (!hit.source && t.wait > 0)) return null
    const loose = this.sections.loose.has(hit.link || hit.bone)
    if (loose || this.health.dead) {
      const root = hit.digit || hit.bone
      if (hit.weapon === 'knife' && (!loose || (this.sections.loose.has(root) && !t.lost.has(root)))) {
        const result = t.passive(hit, power)
        this.sections.blade(result, direction)
        if (!loose) this.health = assess(t)
        this.blood?.splash(result, direction)
        this.onImpact?.(result)
        return result
      }
      if (!hit.source) {
        const result = t.passive(hit, power)
        this.blood?.splash(result, direction)
        this.onImpact?.(result)
        const part = this.body.parts.find((p) => p.name === hit.bone)
        part?.body.applyImpulseAtPoint(
          direction
            .clone()
            .normalize()
            .multiplyScalar(0.84 + power * 2.35),
          hit.world,
          true,
        )
      }
      return null
    }
    if (hit.source !== 'fall') this.threat = 3.4
    if (
      this.defending &&
      ['sit', 'fall'].includes(this.phase) &&
      !t.sleep &&
      isHead(hit.zone) &&
      hit.weapon !== 'knife'
    )
      power *= 0.48
    const down = this.phase === 'fall' || this.phase === 'rise' || this.phase === 'sit'
    const result = t.record(hit, power, s)
    if (hit.source !== 'fall' || !this.care) this.care = respond(this, result)
    this.sections.blade(result, direction)
    const before = this.health
    this.health = assess(t)
    for (const bone of this.health.fractures) {
      if (before.fractures.has(bone)) continue
      result.event = bone === 'skull' ? 'Перелом черепа' : 'Перелом'
      if (bone === 'skull') {
        t.sleep = Math.max(t.sleep, 12)
        t.down = 'ko'
        s.consciousness = 0
      }
    }
    if (this.health.sit && !t.down) t.down = 'kd'
    if (this.health.dead) {
      t.sleep = Infinity
      t.down = 'ko'
      s.consciousness = 0
    }
    if (!down && (t.down === 'ko' || this.health.total > 3.5)) this.seatPause = 0.84
    const dir = direction.clone().normalize()
    const piece = this.body.parts.find(
      (p) => p.name === (hit.digit ? 'hand' + hit.digit.slice(-2) : hit.bone) && !p.detached,
    )
    if (down) {
      // A seated pelvis and feet can absorb small impulses. Brief pauses
      // let a stagger play out without restarting the whole get-up.
      const supported = this.phase === 'sit' || this.phase === 'rise'
      const leverage =
        isHead(hit.zone) || hit.zone === 'neck' ? 1.16 : /arm|hand|foot/.test(hit.zone) ? 0.58 : 0.91
      const impulse =
        (0.16 + 0.78 * power + (result.sharp ? 0.27 : 0) + Math.min(0.6, (hit.severity || 0) * 0.05)) *
        leverage
      const support = 0.56 + 0.2 * s.strength + 0.13 * s.balance - 0.08 * s.fatigue
      if (supported) this.braceLoad += impulse
      if (
        supported &&
        !result.separated &&
        !t.sleep &&
        !this.health.dead &&
        !this.health.prone &&
        this.braceLoad < support
      ) {
        t.down = null
        this.flinchDelay = Math.min(0.46, 0.13 + impulse * 0.5)
        this.lean.addScaledVector(dir, 0.12 + 0.17 * power)
        s.balance = Math.max(0.31, s.balance)
      } else {
        if (hit.source !== 'fall') {
          if (t.down === 'ko' || this.health.total > 3.5) this.seatPause = 0.84
          this.interruptRise()
        }
        s.balance = 0
        if (!t.down) t.down = 'kd'
        // The collision solver has already transferred momentum from props.
        // Grounded hits should never relaunch the full body.
        if (!hit.source && piece) {
          const point = new V().copy(piece.body.worldCom()).lerp(hit.world, 0.4)
          piece.body.applyImpulseAtPoint(dir.multiplyScalar(0.84 + power * 2.35), point, true)
        }
      }
    } else if (t.down) {
      this.phase = 'fall'
      this.age = 0
      this.grip.reset()
      this.settleTime = 0
      if (hit.source) this.body.resumeDynamics()
      else this.body.release(dir, 1.04 + power * 0.54, hit.bone, hit.world)
    } else {
      this.phase = 'stumble'
      this.age = 0
      this.velocity.addScaledVector(dir.clone().setY(0), 0.24 + 0.32 * power)
      this.lean.copy(dir).multiplyScalar(0.12 + 0.18 * power)
      if (!hit.source)
        piece?.body.applyImpulseAtPoint(dir.multiplyScalar(0.9 + 2 * power), hit.world, true)
    }
    this.face()
    this.blood?.splash(result, direction)
    this.onImpact?.(result)
    return result
  }
  tick(dt, player, react = true) {
    if (!Number.isFinite(dt) || dt <= 0) return
    const injury = this.trauma
    const asleep = injury.sleep > 0
    injury.tick(dt)
    this.threat = Math.max(0, this.threat - dt)
    if (asleep && !injury.sleep) {
      this.recovering = 11
      injury.shock *= 0.25
    }
    this.recovering = Math.max(0, this.recovering - dt)
    this.t += dt
    this.motion.update(this, dt)
    if (this.care && !injury.sleep && this.state.consciousness > 0.32) this.care.age += dt
    if (this.phase === 'sit' && !this.health.sit && this.age >= this.seatPause && !this.flinchDelay) {
      this.seatPause = 0
      this.beginRecovery()
    }
    this.braceLoad = Math.max(0, this.braceLoad - dt * 0.24)
    this.flinchDelay = Math.max(0, this.flinchDelay - dt)
    if (!this.flinchDelay) this.age += dt
    this.contacts.before(dt)
    this.riseDelay = Math.max(0, this.riseDelay - dt)
    this.soundTime -= dt
    const s = this.state,
      r = this.root
    recoverState(s, injury, dt, this.recovering)
    if (injury.sleep) {
      this.defending = false
      this.counterTime = 0
    }
    if (this.health.fractures.has('skull')) s.strength *= 0.64
    if (this.health.dead) {
      s.strength = 0
      s.stamina = 0
    }
    injury.breathing(dt, !injury.sleep && !this.health.dead && s.consciousness > 0.32)
    if (injury.airway > 0) {
      const severity = Math.min(1, injury.airway / 3)
      s.strength *= 1 - 0.49 * severity
      s.stamina = Math.max(0, s.stamina - dt * (0.09 + 0.035 * injury.gasp))
      s.stress = Math.max(0.56 * severity, s.stress)
    }
    if (injury.updateSpit(dt, !this.health.dead && !injury.sleep && s.consciousness > 0.36)) {
      this.blood?.spit()
    }
    this.face()
    if (this.phase === 'fall') {
      // Grounded characters can catch their breath between counters.
      s.stamina = Math.min(1, s.stamina + dt * 0.064)
      // Don't start an animated recovery while the physical torso is still rolling.
      const settled = [this.body.parts[0], this.body.parts[3]].every(
        ({ body }) =>
          new V().copy(body.linvel()).lengthSq() < 0.9 ** 2 &&
          new V().copy(body.angvel()).lengthSq() < 2.8 ** 2,
      )
      this.settleTime = settled ? this.settleTime + dt : 0
      this.body.resist(
        dt,
        injury.sleep > 0 ? 0 : s.strength * 0.22,
        injury.sleep > 0 ? 0 : Math.max(0, 1 - this.age) * 1.6,
      )
      this.grip.step(dt)
      settleKneel(this, dt)
      if (this.dragged || this.spaceBlocked || injury.airway > 1.3) return
      if (
        !this.grabbed &&
        !this.health.prone &&
        this.age > 1.7 &&
        !injury.sleep &&
        !this.riseDelay &&
        s.consciousness > 0.32 &&
        !this.health.dead
      ) {
        const effort = Math.max(0, Math.sin((this.age - 1.7) * 3.2))
        const chest = this.body.parts[3].body
        if (chest.worldCom().y < r.position.y + 0.48)
          chest.applyImpulse(new V(0, effort * dt * 240 * s.strength, 0), true)
      }
      if (
        !this.grabbed &&
        !this.health.prone &&
        this.riseDelay === 0 &&
        injury.sleep === 0 &&
        s.consciousness > 0.32 &&
        this.age > 2.1 + (1 - s.consciousness) * 2.5 &&
        (this.settleTime >= 0.13 ||
          (this.age > 5.5 &&
            !this.grip.current &&
            [this.body.parts[0], this.body.parts[3]].every(
              ({ body }) =>
                new V().copy(body.linvel()).length() < 1.25 &&
                new V().copy(body.angvel()).length() < 4.5,
            )))
      ) {
        this.beginRecovery()
      } else return
    }
    const exertion = this.motion.intent
      ? 0.009 + 0.1 * this.motion.quick + 0.046 * this.motion.bend
      : 0.045
    s.stamina = clamp(s.stamina + dt * (this.walk > 0.5 ? -exertion : 0.08), 0, 1)
    s.balance = Math.min(1, s.balance + dt * 0.38 * s.strength)
    const to = player.clone().sub(r.position).setY(0),
      d = react ? to.length() : Infinity
    const focus =
      this.counterPose?.point ||
      this.enemy ||
      this.motion.focus ||
      (react && (!this.hostile || d < 5 || this.soundTime > 0)
        ? this.soundTime > 0
          ? this.sound
          : player
        : r.localToWorld(new V(0, 1.63, 3)))
    const diff = focus.clone().sub(r.position)
    const turn = angle(Math.atan2(diff.x, diff.z) - r.rotation.y)
    this.look = damp(this.look, clamp(turn, -1.06, 1.06), 6, dt)
    if (this.motion.focus) r.rotation.y += clamp(turn * 4.2, -3.4, 3.4) * dt
    else if (
      this.phase !== 'rise' &&
      this.phase !== 'sit' &&
      Math.abs(turn) > (this.enemy ? 0.12 : 0.43)
    )
      r.rotation.y += clamp(turn, -1.75, 1.75) * dt * (this.enemy ? 2.45 : 1.6)
    const goal = this.goal.setScalar(0)
    const regain = this.hostile || this.friendly ? 0.42 + 0.28 * s.fatigue : 0.8
    if (this.phase === 'stumble' && this.age > regain && injury.airway <= 0.4) this.phase = 'idle'
    this.stance.update(this, dt)
    if (this.enemy && this.phase === 'idle') {
      const delta = this.enemy.clone().sub(r.position).setY(0)
      const range = delta.length()
      delta.normalize()
      const spacing = this.enemy.y - r.position.y < 0.72 ? 0.56 : this.swingTime ? 0.64 : 0.74
      goal.copy(delta).multiplyScalar(clamp((range - spacing) * 4, -0.78, 1.56))
      if (this.route?.turn > 0) {
        goal.multiplyScalar(0.24).addScaledVector(new V(delta.z, 0, -delta.x), this.route.side * 1.36)
      } else if (range < 1.7) {
        const cross = this.stance.hop ? this.stance.side * 0.78 : this.stance.slip * 3.1
        goal.addScaledVector(new V(delta.z, 0, -delta.x), cross)
      }
    } else if (
      this.motion.intent &&
      (d >= 0.76 || this.motion.intent.kind === 'flee' || this.motion.bend > 0.25)
    )
      goal.copy(this.motion.velocity)
    else if (!this.hostile && this.phase === 'idle' && d < 0.84 + s.fear * 0.75 - s.aggression * 0.25)
      goal
        .copy(to)
        .normalize()
        .multiplyScalar(-0.66 * s.strength)
    if (this.phase === 'stumble') {
      const com = this.body.center().sub(r.position).setY(0)
      if (s.balance < 0.86) goal.copy(com).multiplyScalar(3).clampLength(0, 0.52)
    }
    steerCrowd(this, goal)
    goal.multiplyScalar(1 / (1 + 0.14 * (this.health.left + this.health.right)))
    this.velocity.lerp(goal, 1 - Math.exp(-dt * (this.motion.intent ? 6.8 : 4.4)))
    this.lean.multiplyScalar(Math.exp(-dt * 3.1))
    // The target may lead the physical pelvis a little, but cannot walk away
    // from a body that has become blocked by a prop or a wall.
    const previous = r.position.clone()
    const move = this.velocity.clone().multiplyScalar(dt)
    const hip = new V().copy(this.body.parts[0].body.translation())
    const offset = r.position.clone().add(move).sub(hip).setY(0)
    if (offset.lengthSq() > 0.28 ** 2 && this.phase !== 'rise' && this.phase !== 'sit') {
      offset.setLength(0.28)
      r.position.x = hip.x + offset.x
      r.position.z = hip.z + offset.z
    } else r.position.add(move)
    r.position.x = clamp(r.position.x, bounds[0] + 0.45, bounds[1] - 0.45)
    r.position.z = clamp(r.position.z, bounds[2] + 0.45, bounds[3] - 0.45)
    this.gaitVelocity.lerp(
      r.position.clone().sub(previous).setY(0).divideScalar(dt),
      1 - Math.exp(-dt * 10),
    )
    r.position.y = damp(r.position.y, ground(r.position.x, r.position.z), 13, dt)
    this.walk = damp(this.walk, Math.min(1, this.gaitVelocity.length() * 1.7), 12, dt)
    let guard = this.defending || d < 0.67 ? 1 : this.enemy && diff.length() < 1.95 ? 0.91 : 0
    for (const { body } of this.props) {
      const rel = new V().copy(body.translation()).sub(r.position)
      const motion = new V().copy(body.linvel())
      const h = rel.y
      rel.y = 0
      if (h > 1 && rel.length() < 1.25 && motion.dot(rel) < -0.2) guard = 1
    }
    if (this.phase === 'stumble' && injury.last && isHead(injury.last.zone) && this.age < 0.45)
      guard = Math.max(guard, 0.6)
    this.guard = damp(this.guard, guard, 11, dt)
    const recovering = this.phase === 'rise' || this.phase === 'sit'
    this.pose(dt, focus)
    if (recovering) {
      this.body.follow()
      if (this.phase === 'idle') this.pendingResume = true
    } else this.body.drive(s.strength * (0.68 + 0.32 * s.balance), dt, this.motion.quick)
  }
  beginRecovery() {
    this.stance = new Stance()
    this.body.read()
    const hip = this.b.pelvis
    this.startHip = pos(hip)
    const startRot = worldRot(hip)
    // Pick the horizontal heading from the physical pelvis frame. Preserve
    // the actual world transform when recentering the animation root.
    const side = new V(1, 0, 0).applyQuaternion(new Q().copy(this.body.parts[0].body.rotation()))
    const r = this.root
    if (Math.hypot(side.x, side.z) > 0.32) r.rotation.y = Math.atan2(-side.z, side.x)
    r.position.copy(this.startHip)
    r.position.y = ground(r.position.x, r.position.z)
    r.updateMatrixWorld(true)
    hip.position.copy(hip.parent.worldToLocal(this.startHip.clone()))
    hip.quaternion.copy(worldRot(hip.parent).invert().multiply(startRot))
    this.recovery = Object.values(this.b).map((b) => [b, b.quaternion.clone()])
    this.plants = {}
    this.lastStep = 0
    this.grip.release()
    this.trauma.down = null
    this.phase = 'rise'
    this.age = 0
    this.velocity.setScalar(0)
    this.gaitVelocity.setScalar(0)
    this.walk = 0
    this.stride = 0
    this.lean.setScalar(0)
    this.body.follow(true)
  }
  face() {
    if (this.t > this.nextBlink + 0.2) this.nextBlink = this.t + 2.25 + Math.random() * 3
    const t = this.trauma
    const blink =
      t.sleep > 0
        ? 1
        : clamp(Math.max(1 - Math.abs(this.t - this.nextBlink - 0.09) / 0.115, t.flinch * 1.35), 0.11, 1)
    const tension =
      t.sleep > 0 ? 0.06 : Math.min(1, this.state.stress + this.state.pain + t.flinch * 0.52)
    this.skin.update(t, blink, tension)
    this.motion.speech(this)
    for (const m of this.morph) if (m.material.name === 'Brows') m.morphTargetInfluences[1] = tension
  }
  // Update the two feet together: at most one foot is swinging. The
  // planted foot keeps its world-space support, including on stairs.
  planFeet(dt, crouch) {
    const speed = this.gaitVelocity.length()
    const gait = this.motion
    // At a normal walking pace, leave enough time to sweep the ankle
    // through instead of taking rapid half-steps underneath the hips.
    const targets = {}
    const { weight, lead } = this.stance
    for (const k of [1, -1]) {
      const target = this.root.localToWorld(
        new V(
          (0.151 - 0.05 * this.walk + 0.031 * weight) * k,
          0.09,
          0.022 + (crouch * 0.21 + weight * lead * 0.182) * k,
        ),
      )
      target.y = ground(target.x, target.z) + 0.09
      targets[k] = target
      if (!this.plants[k]) this.plants[k] = { point: target.clone(), phase: 1 }
      const foot = this.plants[k]
      if (foot.phase >= 1) continue
      foot.phase = Math.min(
        1,
        foot.phase +
          dt *
            (foot.rate || 3.1 + speed * 1.14) *
            (1 - 0.24 * clamp((k === 1 ? this.health.left : this.health.right) / 9, 0, 1)),
      )
      foot.point.lerpVectors(foot.start, foot.dest, smoothstep(foot.phase, 0, 1))
      const arc = Math.sin(Math.PI * foot.phase)
      const lift = arc * foot.lift * (1 + gait.quick * 0.33 * Math.cos(Math.PI * foot.phase))
      foot.roll =
        gait.mix *
        arc *
        Math.sin(Math.PI * (foot.phase * 1.35 + 0.03)) *
        gait.forward *
        (0.39 + 0.25 * gait.quick)
      foot.point.y = Math.max(foot.point.y, ground(foot.point.x, foot.point.z) + 0.09) + lift
      if (foot.phase === 1) foot.point.copy(foot.dest)
    }
    const ready = this.plants[1].phase === 1 && this.plants[-1].phase === 1
    if (ready) {
      const scores = [1, -1]
        .map((k) => {
          const old = this.plants[k].point
          const target = targets[k]
          if (Math.abs(ground(target.x, target.z) - ground(old.x, old.z)) > 0.25) target.copy(old)
          const distance = old.distanceTo(target)
          // Alternate between equally suitable feet; if only one is stretched
          // during a turn, let it step rather than forcing an alternating shuffle.
          return {
            k,
            distance,
            score: distance + (this.lastStep === k ? 0 : 0.025),
          }
        })
        .sort((a, b) => b.score - a.score)
      const next = scores.find(({ distance }) => distance > (crouch > 0 ? 0.075 : 0.088 + 0.025 * speed))
      if (next) {
        const { k } = next
        const foot = this.plants[k]
        foot.start = foot.point.clone()
        foot.phase = 0
        const predicted = this.gaitVelocity.clone().lerp(this.goal, 0.56 * gait.mix)
        const pace = predicted.length()
        const natural = gait.mix * smoothstep(pace, 0.17, 0.71)
        const cadence = 1.65 + Math.min(pace, 3) * 0.66 + gait.quick * 0.24 + gait.bend * 0.45
        foot.rate = natural > 0.01 ? T.MathUtils.lerp(3.1 + speed * 1.14, cadence, natural) : 0
        const leadTime = Math.min(1.47 / cadence, 1 / cadence + 0.316 / Math.max(0.1, pace))
        foot.dest = targets[k]
          .clone()
          .addScaledVector(predicted, T.MathUtils.lerp(0.18, leadTime, natural))
        if (Math.abs(ground(foot.dest.x, foot.dest.z) - ground(foot.start.x, foot.start.z)) > 0.25)
          foot.dest.copy(targets[k])
        foot.dest.y = ground(foot.dest.x, foot.dest.z) + 0.09
        foot.lift =
          0.039 +
          Math.min(0.047, speed * 0.029) +
          Math.abs(foot.dest.y - foot.start.y) * 0.3 +
          0.015 * natural +
          0.129 * gait.quick
        this.lastStep = k
      }
    }
    const swinging = [1, -1].find((k) => this.plants[k].phase < 1)
    if (swinging !== undefined)
      this.stride = (swinging === 1 ? 0 : Math.PI) + this.plants[swinging].phase * Math.PI
  }
  footTarget(k) {
    return this.plants[k].point
  }
  brace(k, a, dt) {
    const shoulder = pos(a)
    const hand = (this.support[k] ??= { weight: 0, point: new V() })
    let closest = 0.59,
      goal
    const consider = (p) => {
      const dist = shoulder.distanceTo(p)
      if (dist < closest && this.root.worldToLocal(p.clone()).x * k > 0) {
        goal = p
        closest = dist
      }
    }
    if (this.phase === 'stumble') {
      for (const { body, col, size } of this.props) {
        if (size > 0.2) {
          const hit = col.projectPoint(shoulder, false)
          if (hit) consider(new V().copy(hit.point))
        }
      }
    }
    if (goal) hand.point.copy(goal)
    hand.weight = damp(hand.weight, goal ? 1 : 0, 12, dt)
    if (hand.weight > 0.65) this.velocity.multiplyScalar(Math.exp(-4 * dt))
    return hand
  }
  pose(dt, focus) {
    if (this.trauma.lost.size) this.sections.prepare()
    const t = this.t,
      r = this.root,
      b = this.b,
      s = this.state
    const rise = this.phase === 'rise' || this.phase === 'sit'
    const sitting = rise && (this.health.sit || this.seatPause > 0)
    const u = rise ? Math.min(1, this.age / (sitting ? 1.09 : 2.1)) : 1
    const limp = clamp((this.health.left - this.health.right) * 0.017, -0.09, 0.09)
    const weakness = Math.min(1, this.health.total / 15)
    const gait = this.motion
    const crouch = sitting
      ? 1
      : rise
        ? 1 - smoothstep(u, 0.53, 1)
        : Math.max(weakness * 0.26 + Math.min(0.76, this.bend || 0), 0.86 * gait.bend)
    if (!sitting) this.planFeet(dt, rise ? crouch : 0)
    gait.sample(this, dt)
    const shift = this.walk * Math.sin(this.stride) * (1 - gait.mix) + gait.transfer
    const phase = this.attackPoint ? 1 - this.swingTime / this.swingLength : 0
    const punch = smoothstep(phase, 0.1, 0.44) * (1 - smoothstep(phase, 0.53, 0.97))
    // Reach down through the hips and shoulders; the wrist still has to
    // arrive at the target for a low punch to make contact.
    const lowPunch = this.attackPoint && this.attackPoint.y - r.position.y < 0.62 ? punch : 0
    const { weight, lead, dip, slip, lift, load } = this.stance
    const drop = dip + load - lift + 0.135 * lowPunch
    const turn =
      -lead * weight * 0.23 + (this.attackSide === '_l' ? -1 : 1) * punch * (this.hook ? 0.54 : 0.38)
    const idle = (1 - this.walk) * gait.mix
    const offset = (this.id || 0) * 2.1
    const sway =
      slip * 0.53 +
      0.023 * shift +
      0.018 * Math.sin(t * 1.55) +
      0.011 * Math.sin(t * 2.35) +
      idle * 0.026 * Math.sin(t * 1.08 + offset)
    const breath = Math.sin(t * 2.03) * (1 + s.stress * 0.55) - 1.4 * this.trauma.gasp
    const lean = this.lean.clone().applyAxisAngle(Y, -r.rotation.y)
    b.pelvis.position
      .copy(this.rest)
      .add(
        new V(
          sway - limp,
          -(sitting ? 0.34 : 0) -
            0.012 +
            0.003 * breath -
            drop -
            crouch * 0.48 -
            0.028 * this.walk +
            gait.bob,
          0.088 * punch - 0.032 * weight + 0.02 * weight * Math.sin(this.stance.beat),
        ),
      )
    const twist = 0.095 * shift * (1 - gait.mix) - 0.105 * gait.swing
    b.pelvis.rotation.set(
      0.03 + 0.21 * gait.bend,
      Math.sin(t) * 0.036 + twist + turn * 0.42,
      limp + 0.032 * gait.transfer,
    )
    b.spine_01.rotation.set(
      lean.z * 0.6 + dip * 0.81 + 0.14 * gait.quick + 0.18 * gait.bend,
      0.02,
      -lean.x * 0.6 - slip * 0.8,
    )
    b.spine_02.rotation.set(-0.04 + lean.z * 0.4 + crouch * 0.6, this.look * 0.2, -lean.x * 0.4)
    b.spine_03.rotation.set(
      0.01 - 0.014 * breath,
      Math.sin(t * 0.84) * 0.031 +
        this.look * 0.13 -
        0.14 * shift * (1 - gait.mix) +
        0.17 * gait.swing +
        turn * 0.58,
      sway * 0.7,
    )
    b.spine_01.rotation.x += 0.13 * lowPunch
    b.spine_03.rotation.x += 0.14 * lowPunch
    b.spine_03.scale.set(1 + 0.004 * breath, 1 + 0.006 * breath, 1 + 0.011 * breath)
    b.neck_01.rotation.set(0.036 + weight * 0.08, this.look * 0.19 - turn * 0.45, -0.02)
    const pitch = Math.atan2(
      focus.y - r.position.y - 1.67,
      Math.hypot(focus.x - r.position.x, focus.z - r.position.z),
    )
    b.head.rotation.set(
      -clamp(pitch, -0.49, 0.55) -
        0.043 +
        0.023 * Math.sin(t * 1.76) +
        gait.nod -
        0.117 * gait.quick -
        0.42 * gait.bend,
      this.look * 0.46 - turn * 0.55 - 0.023 * Math.sin(t * 0.85),
      0.034 * Math.cos(t * 1.1),
    )
    if (sitting && this.phase === 'sit') {
      // Keep the seat planted. Rotate the rib cage behind a short counter,
      // with the chin tucked and the other hand guarding the near cheek.
      const counter = this.counterPose
      const drive = counter?.weight || 0
      const twist = (counter?.side === '_l' ? -1 : 1) * drive
      b.spine_02.rotation.x += 0.13 * drive - 0.12 * this.guard
      b.spine_03.rotation.y += 0.24 * twist
      b.neck_01.rotation.y -= 0.14 * twist
      b.head.rotation.x += 0.14 * this.guard
    }
    const trauma = this.trauma
    if (trauma.gasp) {
      b.spine_02.rotation.x += 0.12 + 0.17 * trauma.gasp
      b.neck_01.rotation.x += 0.19 * trauma.gasp
      b.head.rotation.x -= 0.21 * trauma.gasp
    }
    b.head.rotation.x += 0.23 * trauma.spitPose
    b.head.rotation.y += 0.32 * trauma.spitPose
    b.spine_03.rotation.x += 0.09 * trauma.spitPose
    if (trauma.flinch > 0 && trauma.last) {
      const { zone } = trauma.last
      if (isHead(zone) || zone === 'neck') {
        b.head.rotation.y += trauma.twist * trauma.flinch
        b.head.rotation.z += trauma.twist * (zone === 'ear' ? 0.91 : 0.32) * trauma.flinch
        b.head.rotation.x -= trauma.flinch * (zone === 'jaw' ? 0.39 : 0.18)
        if (zone === 'neck') b.neck_01.rotation.x += 0.26 * trauma.flinch
      } else b.spine_02.rotation.x += 0.19 * trauma.flinch
    }
    const kick = kickPose(this)
    for (const [side, k] of [
      ['l', 1],
      ['r', -1],
    ]) {
      const f = (n) => b[n + '_' + side],
        wave = (Math.sin(this.stride) * (1 - gait.mix) + gait.swing) * k
      f('eye').rotation.set(
        0.05 + 0.02 * Math.sin(t * 2),
        -k * 0.04 + this.look * 0.04 + 0.036 * Math.sin(Math.floor(t * 1.2) * 7),
        0,
      )
      const thigh = f('thigh'),
        calf = f('calf'),
        foot = f('foot')
      thigh.rotation.set(0, 0, 0)
      calf.rotation.set(0, 0, 0)
      const target = sitting ? r.localToWorld(new V(0.18 * k, 0.1, 0.69)) : this.footTarget(k)
      const landing =
        kick?.side === k
          ? target.clone().lerp(kick.ankle, kick.lift)
          : lift
            ? target.clone().addScaledVector(Y, lift)
            : target
      reach(thigh, calf, foot, landing, new V(k * 0.12, 0, 1).applyAxisAngle(Y, r.rotation.y))
      foot.quaternion
        .copy(worldRot(calf).invert().multiply(r.quaternion))
        .multiply(new Q().setFromAxisAngle(Y, k * 0.12))
      if (kick?.side === k) foot.rotateX(-kick.extend * 1.09)
      else if (!sitting && this.plants[k].roll) foot.rotateX(this.plants[k].roll)
      const a = f('upperarm'),
        e = f('lowerarm'),
        hand = f('hand')
      a.rotation.set(
        0.19 + wave * this.walk * (0.43 + 0.16 * gait.quick) + 0.029 * Math.sin(t * 1.55 + k),
        k * 0.045,
        -k * (0.43 + 0.036 * Math.sin(t * 1.3) + this.lean.length() * 1.9),
      )
      e.rotation.set(
        0.45 - s.stress * 0.26 - 0.72 * gait.quick - 0.15 * gait.mix * this.walk,
        -k * 0.05,
        -0.18 * k,
      )
      hand.rotation.set(0.06, 0, 0.03 * k)
      const weak = this.health.arms['_' + side]
      const support = weak ? { weight: 0 } : this.brace(k, a, dt)
      const boxing = !rise && !weak && support.weight < 0.2 && (weight > 0.02 || this.guard > 0.02)
      if (boxing) {
        const striking = this.attackPoint && '_' + side === this.attackSide
        const leadHand = k === lead
        const point = pos(b.head).add(
          new V(
            k * (leadHand ? 0.143 : 0.122),
            leadHand ? -0.166 : -0.12,
            leadHand ? 0.293 : 0.193,
          ).applyAxisAngle(Y, r.rotation.y),
        )
        const arc = striking && this.hook ? Math.sin(phase * Math.PI) : 0
        if (striking) {
          const goal = this.attackPoint.clone()
          const axis = goal.clone().sub(pos(a)).normalize()
          goal.addScaledVector(axis, -0.085)
          point.lerp(goal, punch)
          point.add(new V(k * arc * 0.17 * (1 - punch * 0.88), 0, 0).applyAxisAngle(Y, r.rotation.y))
        }
        const pole = new V(k * (0.21 + arc * 0.8), -1 + arc * 0.56, -0.1).applyAxisAngle(Y, r.rotation.y)
        boxArm(this, a, e, hand, point, pole, Math.max(weight, this.guard, striking ? punch : 0))
      } else if (this.guard > 0.01 || rise || support.weight > 0.01) {
        const aq = a.quaternion.clone(),
          eq = e.quaternion.clone()
        const point =
          !rise && support.weight > this.guard
            ? support.point
            : r.localToWorld(
                rise
                  ? new V(0.35 * k, 0.11, 0.44)
                  : new V(
                      (0.098 + 0.022 * weight) * k + slip,
                      1.575 -
                        0.32 * this.bend -
                        drop -
                        weight * (k === lead ? 0.105 : 0.043) +
                        0.014 * weight * Math.sin(this.stance.beat + k),
                      0.255 + weight * (k === lead ? 0.15 : 0.012) + dip * 0.28,
                    ),
              )
        reach(
          a,
          e,
          hand,
          point,
          new V(k * (1 - 0.59 * weight), -1, 0.16).applyAxisAngle(Y, r.rotation.y),
        )
        const strength = rise ? crouch : Math.max(this.guard, support.weight, 0.985 * weight)
        a.quaternion.slerp(aq, 1 - strength)
        e.quaternion.slerp(eq, 1 - strength)
      }
      if (sitting) {
        reach(
          a,
          e,
          hand,
          r.localToWorld(new V(0.23 * k, 0.32, 0.31)),
          new V(k, -1, -0.4).applyAxisAngle(Y, r.rotation.y),
        )
      }
      const gesture = gait.hand(this, side, k, dt)
      if (
        !rise &&
        !weak &&
        !boxing &&
        support.weight < 0.2 &&
        gesture.weight > 0.012 &&
        !this.attackPoint
      ) {
        const pole = new V(k * 0.43, -1, -0.34).applyAxisAngle(Y, r.rotation.y)
        boxArm(this, a, e, hand, gesture.point, pole, gesture.weight)
      }
      const care = careGoal(this, '_' + side)
      if (sitting && this.guard > 0.01 && !weak && this.phase === 'sit') {
        const counter = this.counterPose
        const reach = counter?.side === '_' + side ? counter.weight : 0
        const point = pos(b.head).add(new V(k * 0.126, -0.084, 0.185).applyAxisAngle(Y, r.rotation.y))
        if (reach) {
          const aim = counter.point.clone()
          aim.addScaledVector(aim.clone().sub(pos(a)).normalize(), -0.065)
          point.lerp(aim, reach)
        }
        const pole = new V(k * 0.53, -1, -0.2).applyAxisAngle(Y, r.rotation.y)
        boxArm(this, a, e, hand, point, pole, Math.max(reach, this.guard))
      } else if (!weak && care && !this.attackPoint && this.phase !== 'rise' && support.weight < 0.2) {
        const aq = a.quaternion.clone(),
          eq = e.quaternion.clone()
        reach(a, e, hand, care.point, new V(k * 0.76, -1, 0.18).applyAxisAngle(Y, r.rotation.y))
        a.quaternion.slerp(aq, 1 - care.weight)
        e.quaternion.slerp(eq, 1 - care.weight)
      }
      if (weak) {
        a.rotation.set(0.16, 0.05 * k, -0.23 * k)
        e.rotation.set(0.21, 0, -0.05 * k)
        hand.rotation.x = 0.39
      }
      if (!boxing && this.attackPoint && '_' + side === this.attackSide && !weak) {
        const aq = a.quaternion.clone(),
          eq = e.quaternion.clone()
        reach(a, e, hand, this.attackPoint, new V(k, -0.4, 0).applyAxisAngle(Y, r.rotation.y))
        const weight = 1 - punch
        a.quaternion.slerp(aq, weight)
        e.quaternion.slerp(eq, weight)
      }
      for (const [i, name] of ['thumb', 'index', 'middle', 'ring', 'pinky'].entries()) {
        for (let j = 1; j <= 3; j++) {
          const finger = f(name + '_0' + j)
          finger.rotation.set(
            0,
            0,
            -k * (i === 0 ? 0.04 : 0.13 + i * 0.027 + s.stress * 0.25 + 0.045 * Math.sin(t * 2 + i)),
          )
          if (!weak && support.weight < 0.2)
            finger.quaternion.slerp(
              this.closed[finger.name],
              this.counterPose?.side === '_' + side
                ? this.counterPose.weight
                : Math.max(weight, this.guard * 0.86),
            )
        }
      }
    }
    if (this.phase === 'rise') {
      const mix = smoothstep(u, 0, 0.55)
      const liveMix = smoothstep(u, 0.42, 0.65)
      for (const entry of this.recovery) {
        const [bone, q] = entry
        const live = bone.quaternion.clone()
        // Hold the first crouch target through the early get-up. Blending
        // directly to a freshly solved IK quaternion can flip slerp's shortest
        // arc at 180 degrees and make a hand jump between frames.
        entry[2] ??= live.clone()
        bone.quaternion.copy(q).slerp(entry[2], mix).slerp(live, liveMix)
      }
      b.pelvis.position.lerp(b.pelvis.parent.worldToLocal(this.startHip.clone()), 1 - mix)
      if (u === 1) {
        this.phase = sitting ? 'sit' : 'idle'
        this.age = 0
        s.balance = 0.88
        this.recovery = null
      }
    }
    this.root.updateMatrixWorld(true)
  }
  sync() {
    if (this.pendingResume) {
      this.body.resumeDynamics()
      this.pendingResume = false
    }
    this.body.constrainNeck()
    this.body.constrainExtension()
    this.body.read(this.phase === 'rise' || this.phase === 'sit')
    this.sections.sync()
    this.root.updateMatrixWorld(true)
    this.contacts.after()
    this.updateBounds()
    const hip = pos(this.b.pelvis)
    this.shadow.position.set(hip.x, ground(hip.x, hip.z) + 0.007, hip.z)
    this.feet.forEach((m, i) => {
      const p = pos(this.b[i ? 'foot_l' : 'foot_r'])
      m.position.set(p.x, ground(p.x, p.z) + 0.01, p.z + 0.05)
      m.material.opacity = clamp(0.97 - 3 * (p.y - m.position.y), 0, 0.76)
    })
  }
}
