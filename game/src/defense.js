import { MathUtils, Quaternion, Vector3 as V } from 'three'
import { careGoal } from './care.js'
import { ground } from './room.js'
import { pick } from './impact.js'

const vec = (p) => new V().copy(p)
const center = (n, name) => vec(n.armLinks[name].body.worldCom())
const { smoothstep } = MathUtils
const fingerTarget = new Quaternion()

// Equal and opposite impulses keep the torso involved in a reach and
// avoid pulling a whole ragdoll along the grass with a single free hand.
function steer(body, chest, target, strength, dt) {
  const offset = target.clone().sub(body.worldCom())
  const speed = vec(body.linvel()).sub(chest.linvel())
  const impulse = offset
    .multiplyScalar(390)
    .addScaledVector(speed, -22)
    .clampLength(0, 94 * strength)
    .multiplyScalar(dt)
  body.applyImpulse(impulse, true)
  chest.applyImpulse(impulse.negate(), true)
}

// A grounded arm remains dynamic. Guide both the forearm and palm, so
// the elbow folds to the outside of the ribs as the hand comes back.
function groundArm(n, arm, point, force, dt) {
  const chest = n.armLinks.spine_03.body
  const forearm = n.armLinks['lowerarm' + arm.side].body
  const dir = point.clone().sub(arm.shoulder)
  const reach = Math.min(0.61, dir.length())
  dir.normalize()
  const pole = new V(arm.side === '_l' ? 0.74 : -0.74, -1, 0)
    .transformDirection(n.b.spine_03.matrixWorld)
    .projectOnPlane(dir)
    .normalize()
  const elbow = arm.shoulder
    .clone()
    .addScaledVector(dir, reach * 0.47)
    .addScaledVector(pole, 0.27 * Math.sqrt(1 - (reach / 0.61) ** 2))
  const palm = arm.shoulder.clone().addScaledVector(dir, reach)
  const floor = ground(palm.x, palm.z)
  elbow.y = Math.max(elbow.y, floor + 0.065)
  palm.y = Math.max(palm.y, floor + 0.065)
  steer(forearm, chest, elbow.lerp(palm, 0.4), force * 0.54, dt)
  steer(arm.hand, chest, palm, force, dt)
}

// Look for a reachable opponent from each shoulder, including a leg beside a prone NPC.
function nearest(n, actors, arms, player) {
  let best = null,
    score = 1.22
  function consider(target, aim, zone, link) {
    for (const arm of arms) {
      if (n.counterTime > 0 && n.counter && (n.counter.target !== target || n.counter.side !== arm.side))
        continue
      const line = aim.clone().sub(arm.shoulder)
      if (n.phase === 'sit' && line.dot(n.root.getWorldDirection(new V())) < -0.12) continue
      const reach = line.length()
      // A moving foot or hand should not change the aim every frame.
      const tracked = n.counterTime > 0 && n.counter?.link === link && n.counter?.zone === zone
      const cost = reach + 0.28 * arm.from.distanceTo(aim) - (tracked ? 0.16 : 0)
      if (cost < score) {
        score = cost
        best = { target, aim, side: arm.side, reach, zone, link }
      }
    }
  }
  for (const other of actors) {
    if (other === n || other.health.dead || other.trauma.sleep || !!other.hostile === !!n.hostile)
      continue
    if (!n.hostile && !n.friendly && !other.swingTime && n.threat <= 0 && n.counterTime <= 0) continue
    for (const link of other.body.parts)
      if (!link.detached) consider(other, vec(link.body.worldCom()), undefined, link)
  }
  if (n.hostile && player?.available) {
    const p = player.position
    const base = player.flying ? p.y - 1.47 : ground(p.x, p.z)
    consider(player, player.aim(false), 'chest')
    if (p.y - base > 0.65)
      consider(player, new V(p.x, base + 0.4, p.z), n.root.position.x < p.x ? 'shin_l' : 'shin_r')
  }
  return best
}
function counter(n, opponent, arm, factor) {
  const { target, aim, zone } = opponent
  const dir = aim.clone().sub(arm.from).normalize()
  const origin = arm.from.clone().addScaledVector(dir, -0.07)
  const distance = origin.distanceTo(aim) - 0.13
  if (opponent.reach > 0.88 || distance > 0.39) return false
  const hit = zone
    ? distance <= 0.36
      ? { zone, distance: Math.max(0.01, distance) }
      : null
    : pick(target.root, origin, dir, 0.44)
  if (!hit) return
  const block = n.body.world.castRay(
    new n.body.R.Ray(origin, dir),
    hit.distance,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    (c) =>
      !n.body.parts.some((p) => p.col.handle === c.handle) &&
      (zone !== undefined || !target.body.parts.some((p) => p.col.handle === c.handle)),
  )
  if (!block) return !!target.strike(hit, dir, 0.45 * factor) || !!zone
}
export function defend(n, actors, dt, player = null) {
  const seated = n.phase === 'sit'
  n.counterPose = null
  n.defending = false
  n.counterTime = Math.max(0, n.counterTime - dt)
  if (n.health.dead || n.trauma.sleep > 0 || n.state.consciousness < 0.28 || n.grip.current) {
    n.counterTime = 0
    n.counter = null
    return
  }
  if (n.phase !== 'fall' && !seated) {
    n.counterTime = 0
    n.counter = null
    n.defending =
      n.threat > 0 ||
      actors.some(
        (other) =>
          other !== n &&
          !!other.hostile !== !!n.hostile &&
          other.swingTime > 0 &&
          n.root.position.distanceTo(other.root.position) < 1.42,
      )
    return
  }
  if (n.age < (seated ? 0.09 : 0.28)) return
  const arms = n.grip.arms
    .filter((a) => !n.health.arms[a.side] && !n.armLinks['hand' + a.side].held)
    .map((a) => ({
      side: a.side,
      hand: a.hand,
      shoulder: vec(a.upper.translation()),
      from: vec(a.hand.worldCom()),
    }))
  if (!arms.length) {
    n.counterTime = 0
    n.counter = null
    return
  }
  const opponent = nearest(n, actors, arms, player)
  if (!opponent || n.trauma.airway > 0 || n.state.consciousness < 0.36) {
    n.counterTime = 0
    n.counter = null
  }
  n.defending = !!opponent || n.threat > 0 || n.grabbed || n.age < 1.6
  if (!n.defending && !n.care) return
  if (
    opponent &&
    opponent.reach < 0.88 &&
    n.cool <= 0 &&
    !n.trauma.airway &&
    n.state.consciousness >= 0.36 &&
    n.state.stamina > 0.08
  ) {
    n.cool = (seated ? 1.12 : 1.55) + n.state.fatigue * 0.56
    n.counterTime = 0.49
    n.counter = opponent
    n.state.stamina = Math.max(0, n.state.stamina - 0.065)
  }
  const factor = n.state.strength * Math.sqrt(n.state.consciousness)
  const head = center(n, 'head')
  const forward = new V(0, 0, 1).transformDirection(n.b.head.matrixWorld)
  const lateral = new V(1, 0, 0).transformDirection(n.b.head.matrixWorld)
  const outward = opponent ? opponent.aim.clone().sub(head).normalize() : new V(0, 1, 0)
  const faceDown = smoothstep(-forward.y, 0.15, 0.86)
  const alert = opponent?.target.swingTime > 0 || n.trauma.flinch > 0.15
  for (const arm of arms) {
    const punching = opponent?.side === arm.side && n.counterTime > 0
    if (punching) {
      const t = n.counterTime
      n.counterPose = {
        point: opponent.aim,
        side: arm.side,
        weight: smoothstep(0.49 - t, 0.045, 0.225) * smoothstep(t, 0, 0.165),
      }
      if (n.counter && !n.counter.connected && [0.2, 0.12, 0.055].some((at) => t <= at && t + dt > at))
        n.counter.connected = counter(n, opponent, arm, factor)
    }
    if (seated) continue
    const care = careGoal(n, arm.side)
    if (care && !punching && !alert && !n.counterTime) {
      groundArm(n, arm, care.point, factor * care.weight, dt)
      continue
    }
    if (!n.defending) continue
    // On the stomach there is no space below the face. Cover the
    // temple on either side instead of driving both palms into the floor.
    const side = arm.side === '_l' ? 1 : -1
    const width = (alert ? 0.073 : 0.108) + 0.052 * faceDown
    const goal = head
      .clone()
      .addScaledVector(lateral, side * width)
      .addScaledVector(outward, alert ? 0.088 : 0.048)
      .addScaledVector(forward, 0.135 * (1 - faceDown))
    if (punching) {
      const curve = Math.sin(n.counterPose.weight * Math.PI)
      goal.lerp(opponent.aim, n.counterPose.weight).addScaledVector(lateral, side * 0.075 * curve)
    }
    groundArm(n, arm, goal, punching ? Math.min(1.7, 1.9 * factor) : factor, dt)
    // The dynamic pose bypasses Person.pose, including its finger curls.
    const curl = punching ? 1 : 0.46
    for (const finger of n.b['hand' + arm.side].children) {
      let joint = finger
      for (let i = 0; i < 3 && joint && n.closed[joint.name]; i++, joint = joint.children[0])
        joint.quaternion.slerp(
          fingerTarget.identity().slerp(n.closed[joint.name], curl),
          1 - Math.exp(-14 * dt),
        )
    }
  }
}
