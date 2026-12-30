import { Vector3 as V, Quaternion as Q, Euler } from 'three'
const Y = new V(0, 1, 0)
const vec = (a) => new V().copy(a)
const rot = (a) => new Q().copy(a)
const clamp = (x, a, b) => Math.max(a, Math.min(x, b))

// Rigid frames are aligned with the room in the neutral stance.
// Each body's origin sits at its proximal joint, not its center of mass.
export class Body {
  constructor(R, world, b) {
    this.R = R
    this.world = world
    this.parts = []
    const add = (name, parent, mass, r, end, limit, hinge) => {
      const bone = b[name],
        origin = bone.getWorldPosition(new V()),
        q = bone.getWorldQuaternion(new Q())
      const tip = typeof end === 'string' ? b[end].getWorldPosition(new V()).sub(origin) : new V(...end)
      const off = tip.clone().multiplyScalar(0.5)
      const desc = R.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(...origin)
        .setAngularDamping(1.7)
        .setLinearDamping(0.18)
      const body = world.createRigidBody(desc)
      const shape = Array.isArray(r)
        ? R.ColliderDesc.cuboid(...r)
        : R.ColliderDesc.capsule(Math.max(0.003, tip.length() / 2 - r * 0.73), r).setRotation(
            new Q().setFromUnitVectors(Y, tip.clone().normalize()),
          )
      const col = world.createCollider(
        shape
          .setTranslation(...off)
          .setMass(mass)
          .setFriction(0.68)
          .setRestitution(0.015),
        body,
      )
      const p = this.parts.find((a) => a.name === parent)
      const link = { name, bone, parent: p, body, q, col, limit, mass, off, rest: bone.position.clone() }
      if (p) {
        const anchor = origin.clone().sub(p.bone.getWorldPosition(new V()))
        link.connect = () => {
          const jd = hinge
            ? R.JointData.revolute(anchor, new V(), new V(1, 0, 0))
            : R.JointData.spherical(anchor, new V())
          const joint = world.createImpulseJoint(jd, p.body, body, true)
          link.joint = joint
          joint.setContactsEnabled(false)
          if (hinge) joint.setLimits(...hinge)
          // Rapier JS exposes multi-axis stops on the raw joint set.
          // RawJointAxis.AngX, AngY and AngZ are 3, 4 and 5 in Rapier 0.19.
          if (
            name.startsWith('spine') ||
            name.startsWith('thigh') ||
            name.startsWith('hand') ||
            name.startsWith('foot') ||
            name.startsWith('upperarm')
          ) {
            const leg = name.startsWith('thigh')
            const back = name.startsWith('spine')
            const x = name.startsWith('upperarm')
              ? [-2.58, 0.53]
              : leg
                ? [-1.85, 0.32]
                : back
                  ? [-0.16, limit[0]]
                  : [-limit[0], limit[0]]
            const left = name.endsWith('_l')
            const z = leg
              ? left
                ? [-0.26, 0.49]
                : [-0.49, 0.26]
              : name.startsWith('upperarm')
                ? left
                  ? [-0.44, 1.4]
                  : [-1.4, 0.44]
                : [-limit[2], limit[2]]
            for (const [i, pair] of [x, [-limit[1], limit[1]], z].entries())
              world.impulseJoints.raw.jointSetLimits(joint.handle, 3 + i, ...pair)
          }
        }
        link.connect()
      }
      this.parts.push(link)
    }
    add('pelvis', null, 12, [0.149, 0.093, 0.094], [0, 0, 0])
    add('spine_01', 'pelvis', 5, [0.133, 0.033, 0.084], 'spine_02', [0.22, 0.19, 0.16])
    add('spine_02', 'spine_01', 5, [0.135, 0.031, 0.081], 'spine_03', [0.25, 0.21, 0.17])
    add('spine_03', 'spine_02', 17, [0.157, 0.143, 0.105], [0, 0.31, 0.053], [0.28, 0.27, 0.19])
    add('neck_01', 'spine_03', 1.5, 0.053, 'head', [0.29, 0.29, 0.19])
    add('head', 'neck_01', 4.5, 0.099, [0, 0.081, 0.013], [0.57, 0.86, 0.36])
    for (const s of ['_l', '_r']) {
      add('upperarm' + s, 'spine_03', 2.4, 0.05, 'lowerarm' + s, [2.45, 0.94, 1.4])
      add('lowerarm' + s, 'upperarm' + s, 1.6, 0.044, 'hand' + s, null, [-2.35, 0.13])
      add('hand' + s, 'lowerarm' + s, 0.5, 0.04, [0, -0.153, 0.016], [0.69, 0.36, 0.46])
      add('thigh' + s, 'pelvis', 8.3, 0.081, 'calf' + s, [1.76, 0.41, 0.49])
      add('calf' + s, 'thigh' + s, 3.5, 0.061, 'foot' + s, null, [-0.035, 2.4])
      add('foot' + s, 'calf' + s, 1.2, [0.057, 0.042, 0.127], [0, -0.092, 0.106], [0.53, 0.32, 0.24])
    }
  }
  separate(link, descendants, direction) {
    this.world.removeImpulseJoint(link.joint, true)
    link.separated = true
    for (const part of this.parts) {
      if (part.detached || !descendants.has(part.bone)) continue
      part.detached = true
      const { body } = part
      if (!body.isDynamic()) {
        body.setBodyType(this.R.RigidBodyType.Dynamic, true)
        body.setLinvel(new V(), true)
        body.setAngvel(new V(), true)
      }
      body.setLinvel(vec(body.linvel()).clampLength(0, 4).addScaledVector(direction, 0.65), true)
    }
  }
  rejoin() {
    for (const p of this.parts) {
      p.detached = false
      if (!p.separated) continue
      p.bone.position.copy(p.rest)
      p.connect()
      p.separated = false
    }
  }
  center() {
    const c = new V()
    let total = 0
    for (const { body, mass, detached } of this.parts) {
      if (detached) continue
      c.addScaledVector(body.worldCom(), mass)
      total += mass
    }
    return c.divideScalar(total)
  }
  follow(instant = false) {
    for (const { body, bone, q, detached } of this.parts) {
      if (detached) continue
      const x = bone.getWorldPosition(new V()),
        r = bone.getWorldQuaternion(new Q()).multiply(q.clone().invert())
      if (instant) {
        body.setBodyType(this.R.RigidBodyType.KinematicPositionBased, true)
        body.setTranslation(x, true)
        body.setRotation(r, true)
        body.setLinvel(new V(), true)
        body.setAngvel(new V(), true)
      }
      body.setNextKinematicTranslation(x)
      body.setNextKinematicRotation(r)
    }
  }
  // A damped velocity servo drives the dynamic links towards the IK pose.
  // Rapier solves the joints and contacts after these bounded corrections.
  drive(strength, dt, running = 0) {
    const gain = 0.32 + 0.32 * strength
    for (const { body, bone, q, off, detached } of this.parts) {
      if (detached) continue
      const target = bone.getWorldQuaternion(new Q()).multiply(q.clone().invert())
      const com = bone.getWorldPosition(new V()).add(off.clone().applyQuaternion(target))
      // The swing foot must overtake the pelvis and catch the next plant
      // while the other foot stays put. Keep the torso and arms bounded.
      const swing = running * (bone.name.startsWith('foot') ? 1 : bone.name.startsWith('calf') ? 0.5 : 0)
      const v = com
        .sub(body.worldCom())
        .multiplyScalar((23 + 9 * swing) * strength)
        .clampLength(0, 4 + 4.6 * swing)
      v.lerp(vec(body.linvel()), 1 - gain)
      v.y += 9.81 * dt
      const err = target.multiply(rot(body.rotation()).invert())
      const axis = new V(err.x, err.y, err.z)
      const theta = 2 * Math.atan2(axis.length(), Math.abs(err.w)) * Math.sign(err.w)
      axis.normalize().multiplyScalar(clamp(theta * 31 * strength, -14, 14))
      axis.lerp(vec(body.angvel()), 1 - gain)
      if (!body.isDynamic()) body.setBodyType(this.R.RigidBodyType.Dynamic, true)
      body.setLinvel(v, true)
      body.setAngvel(axis, true)
    }
  }
  // Interrupt a kinematic get-up at its actual pose. Discard the upward
  // animation velocity so the solver can settle the body under gravity.
  resumeDynamics() {
    for (const { body, detached } of this.parts) {
      if (detached) continue
      if (body.isDynamic()) continue
      body.setBodyType(this.R.RigidBodyType.Dynamic, true)
      body.setLinvel(new V(), true)
      body.setAngvel(new V(), true)
    }
  }
  release(dir, power, hit, point) {
    const part =
      this.parts.find((p) => p.name === hit && !p.detached) ||
      this.parts.find((p) => p.name === 'spine_03' && !p.detached) ||
      this.parts[0]
    this.resumeDynamics()
    const axis = dir.clone()
    axis.y = clamp(axis.y, -0.55, 0.14)
    // Keep the incoming gait and let the feet lag behind the torso.
    const hip = this.parts[0].body.worldCom()
    for (const { body, detached } of this.parts) {
      if (detached) continue
      const h = clamp(body.worldCom().y - hip.y + 0.92, 0, 1.65)
      const v = vec(body.linvel()).clampLength(0, 1.85).multiplyScalar(0.69)
      v.addScaledVector(axis, power * (0.12 + 0.55 * h))
      v.y -= 0.15 * Math.min(h, 1)
      body.setLinvel(v, true)
      body.setAngvel(vec(body.angvel()).clampLength(0, 5), true)
    }
    const contact = vec(part.body.worldCom())
    if (point) contact.lerp(point, 0.62)
    const impulse = power * Math.min(12, 3 + part.mass * 1.1)
    part.body.applyImpulseAtPoint(axis.multiplyScalar(impulse), contact, true)
  }
  // Soft angular stops and damped muscle torque on multi-axis joints.
  resist(dt, strength, brace) {
    for (const { name, parent, body, limit, mass, separated, detached } of this.parts) {
      if (!parent || !limit || separated || detached) continue
      const frame = rot(parent.body.rotation())
      const rel = frame.clone().invert().multiply(rot(body.rotation()))
      const a = new Euler().setFromQuaternion(rel, 'XYZ')
      const w = vec(body.angvel()).sub(parent.body.angvel()).applyQuaternion(frame.clone().invert())
      const t = new V()
      for (const [i, k] of ['x', 'y', 'z'].entries()) {
        const delta = clamp(a[k], -limit[i], limit[i]) - a[k]
        const target = k === 'x' && name.startsWith('upperarm') ? -brace : 0
        t[k] = clamp(
          delta * 1250 + (target - a[k]) * strength * 80 - w[k] * (delta ? 18 : 2.6),
          -240,
          240,
        )
      }
      t.applyQuaternion(frame).multiplyScalar(dt * mass * 0.006)
      body.applyTorqueImpulse(t, true)
      parent.body.applyTorqueImpulse(t.negate(), true)
    }
  }
  // Check the actual limb direction as combined swing and twist can
  // pass all three independent angular stops during a hard collision.
  constrainExtension() {
    for (const { body, parent, name, off, separated } of this.parts) {
      const max = name.startsWith('upperarm') ? 0.55 : name.startsWith('thigh') ? 0.38 : 0
      if (!max || separated || !body.isDynamic()) continue
      const frame = rot(parent.body.rotation()),
        inv = frame.clone().invert()
      const current = rot(body.rotation())
      const dir = off.clone().normalize().applyQuaternion(current).applyQuaternion(inv)
      if (dir.z >= -max) continue
      const target = new V(dir.x, dir.y, 0)
      if (target.lengthSq() < 0.00001) target.y = -1
      target.setLength(Math.sqrt(1 - max * max)).z = -max
      const correction = new Q().setFromUnitVectors(dir, target)
      body.setRotation(frame.clone().multiply(correction).multiply(inv).multiply(current), true)
      const axis = new V().crossVectors(dir, target).normalize().applyQuaternion(frame)
      const velocity = vec(body.angvel())
      const outward = velocity.clone().sub(parent.body.angvel()).dot(axis)
      if (outward < 0) body.setAngvel(velocity.addScaledVector(axis, -outward), true)
    }
  }
  constrainNeck() {
    for (const { body, parent, limit, separated } of this.parts.slice(4, 6)) {
      if (separated || !body.isDynamic()) continue
      const frame = rot(parent.body.rotation())
      const relative = frame.clone().invert().multiply(rot(body.rotation()))
      const angle = new Euler().setFromQuaternion(relative, 'YXZ')
      const spin = vec(body.angvel()).sub(parent.body.angvel()).applyQuaternion(frame.clone().invert())
      let changed = false
      for (const [i, k] of ['x', 'y', 'z'].entries()) {
        if (Math.abs(angle[k]) > limit[i]) {
          angle[k] = clamp(angle[k], -limit[i], limit[i])
          if (spin[k] * angle[k] > 0) spin[k] = 0
          changed = true
        }
      }
      if (changed) {
        body.setRotation(frame.clone().multiply(new Q().setFromEuler(angle)), true)
        body.setAngvel(spin.applyQuaternion(frame).add(parent.body.angvel()), true)
      }
    }
  }
  read(onlyDetached = false) {
    for (const { bone, body, q, name, detached, separated } of this.parts) {
      if (onlyDetached && !detached) continue
      if (separated || name === 'pelvis')
        bone.position.copy(bone.parent.worldToLocal(vec(body.translation())))
      bone.quaternion
        .copy(bone.parent.getWorldQuaternion(new Q()).invert())
        .multiply(rot(body.rotation()))
        .multiply(q)
    }
  }
}
