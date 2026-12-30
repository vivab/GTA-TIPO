import { Vector3 as V } from 'three'
import { careGoal } from './care.js'
import { ground } from './room.js'
import { pick } from './impact.js'

const vec = (p) => new V().copy(p)
const center = (n, name) => vec(n.body.parts.find((p) => p.name === name).body.worldCom())
function steer(body, target, strength, dt) {
  const diff = target.clone().sub(body.worldCom())
  const force = diff.multiplyScalar(280).addScaledVector(body.linvel(), -15)
  body.applyImpulse(force.clampLength(0, 74 * strength).multiplyScalar(dt), true)
}

// Look for a reachable opponent from each shoulder, including a leg beside a prone NPC.
function nearest(n, actors, arms, player) {
  let best = null,
    score = 1.22
  function consider(target, aim, zone) {
    for (const arm of arms) {
      if (n.counterTime > 0 && n.counter && (n.counter.target !== target || n.counter.side !== arm.side))
        continue
      const line = aim.clone().sub(arm.shoulder)
      if (n.phase === 'sit' && line.dot(n.root.getWorldDirection(new V())) < -0.12) continue
      const reach = line.length()
      const cost = reach + 0.28 * arm.from.distanceTo(aim)
      if (cost < score) {
        score = cost
        best = { target, aim, side: arm.side, reach, zone }
      }
    }
  }
  for (const other of actors) {
    if (other === n || other.health.dead || other.trauma.sleep || !!other.hostile === !!n.hostile)
      continue
    if (!n.hostile && !n.friendly && !other.swingTime && n.threat <= 0 && n.counterTime <= 0) continue
    for (const link of other.body.parts) if (!link.detached) consider(other, vec(link.body.worldCom()))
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
    .filter((a) => !n.health.arms[a.side] && !n.body.parts.find((p) => p.body === a.hand).held)
    .map((a) => ({
      side: a.side,
      hand: a.hand,
      shoulder: vec(a.upper.translation()),
      from: vec(a.hand.worldCom()),
    }))
  if (!arms.length) return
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
  const outward = opponent ? opponent.aim.clone().sub(head).normalize() : new V(0, 1, 0)
  for (const arm of arms) {
    const punching = opponent?.side === arm.side && n.counterTime > 0
    if (punching) {
      const t = n.counterTime
      n.counterPose = {
        point: opponent.aim,
        side: arm.side,
        weight: Math.sin((Math.PI / 2) * Math.min(1, (0.49 - t) / 0.27, t / 0.12)),
      }
      if (n.counter && !n.counter.connected && [0.2, 0.12, 0.055].some((at) => t <= at && t + dt > at))
        n.counter.connected = counter(n, opponent, arm, factor)
    }
    if (seated) continue
    const care = careGoal(n, arm.side)
    if (care && !punching) {
      steer(arm.hand, care.point, factor * care.weight, dt)
      continue
    }
    if (!n.defending) continue
    const goal = punching
      ? opponent.aim
      : head
          .clone()
          .addScaledVector(outward, 0.125)
          .addScaledVector(new V(0, 0, 1).transformDirection(n.b.head.matrixWorld), 0.12)
          .addScaledVector(arm.shoulder.clone().sub(head), 0.33)
    steer(arm.hand, goal, punching ? Math.min(1.6, 1.9 * factor) : factor, dt)
  }
}
