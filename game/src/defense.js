import { Vector3 as V } from 'three'
import { careGoal } from './care.js'
import { pick } from './impact.js'

const vec = (p) => new V().copy(p)
const center = (n, name) => vec(n.body.parts.find((p) => p.name === name).body.worldCom())
function steer(body, target, strength, dt) {
  const diff = target.clone().sub(body.worldCom())
  const force = diff.multiplyScalar(280).addScaledVector(body.linvel(), -15)
  body.applyImpulse(force.clampLength(0, 74 * strength).multiplyScalar(dt), true)
}

// Look for a reachable opponent from each shoulder, including a leg beside a prone NPC.
function nearest(n, actors, arms) {
  let best = null,
    score = 1.22
  for (const other of actors) {
    if (other === n || other.health.dead || other.trauma.sleep || !!other.hostile === !!n.hostile)
      continue
    if (!n.hostile && !n.friendly && !other.swingTime && n.threat <= 0 && n.counterTime <= 0) continue
    for (const link of other.body.parts) {
      const aim = vec(link.body.worldCom())
      for (const arm of arms) {
        const reach = arm.shoulder.distanceTo(aim)
        const cost = reach + 0.28 * arm.from.distanceTo(aim)
        if (cost < score) {
          score = cost
          best = { target: other, aim, side: arm.side, reach }
        }
      }
    }
  }
  return best
}
function counter(n, opponent, arm, factor) {
  const { target, aim } = opponent
  const dir = aim.clone().sub(arm.from).normalize()
  const origin = arm.from.clone().addScaledVector(dir, -0.07)
  const hit = pick(target.root, origin, dir, 0.44)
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
      !target.body.parts.some((p) => p.col.handle === c.handle),
  )
  if (!block) target.strike(hit, dir, 0.45 * factor)
}
export function defend(n, actors, dt) {
  n.defending = false
  n.counterTime = Math.max(0, n.counterTime - dt)
  if (n.health.dead || n.trauma.sleep > 0 || n.state.consciousness < 0.28) return
  if (n.phase !== 'fall') {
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
  if (n.age < 0.28 || n.grip.current) return
  const arms = n.grip.arms
    .filter((a) => !n.health.arms[a.side] && !n.body.parts.find((p) => p.body === a.hand).held)
    .map((a) => ({
      side: a.side,
      hand: a.hand,
      shoulder: vec(a.upper.translation()),
      from: vec(a.hand.worldCom()),
    }))
  if (!arms.length) return
  const opponent = nearest(n, actors, arms)
  n.defending = !!opponent || n.threat > 0 || n.grabbed || n.age < 1.6
  if (!n.defending && !n.care) return
  if (opponent && opponent.reach < 0.88 && n.cool <= 0) {
    n.cool = 1.55
    n.counterTime = 0.49
  }
  const factor = n.state.strength * Math.sqrt(n.state.consciousness)
  const head = center(n, 'head')
  const outward = opponent ? opponent.aim.clone().sub(head).normalize() : new V(0, 1, 0)
  for (const arm of arms) {
    const punching = opponent?.side === arm.side && n.counterTime > 0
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
    steer(arm.hand, goal, factor, dt)
    if (punching && n.counterTime <= 0.12 && n.counterTime + dt > 0.12) counter(n, opponent, arm, factor)
  }
}
