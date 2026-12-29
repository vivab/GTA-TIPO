import { Vector3 as V, MathUtils } from 'three'
import { isHead } from './impact.js'

// Keep the contact in bone space so a hand follows the wound as the body turns.
export function respond(n, hit) {
  if (!hit.world || !n.b[hit.bone]) return n.care
  const bleeding = (hit.mark?.stage ?? hit.stage) >= 3
  if (n.care?.bleeding && n.care.age < 5 && !bleeding) return n.care
  const side = hit.point.x > 0 ? '_l' : '_r'
  const other = (s) => (s === '_l' ? '_r' : '_l')
  const onArm = /^(arm|forearm|hand)$/.test(hit.zone)
  let hand = onArm ? other(side) : side
  if (!onArm && n.health.arms[hand]) hand = other(hand)
  return {
    hand,
    bone: hit.bone,
    local: n.b[hit.bone].worldToLocal(hit.world.clone()),
    face: isHead(hit.zone),
    mark: hit.mark,
    age: 0,
    bleeding,
    duration: bleeding ? 9 : 2.8,
  }
}

export function careGoal(n, side) {
  const c = n.care
  if (
    !c ||
    side !== c.hand ||
    c.age >= c.duration ||
    n.health.arms[side] ||
    n.trauma.sleep ||
    n.health.dead ||
    n.state.consciousness < 0.32
  )
    return null
  const weight =
    MathUtils.smoothstep(c.age, 0.28, 0.66) *
    (1 - MathUtils.smoothstep(c.age, c.duration - 0.44, c.duration))
  if (weight < 0.01) return null
  const point = n.b[c.bone].localToWorld(c.local.clone())
  const shoulder = n.b['upperarm' + side].getWorldPosition(new V())
  const forward = new V(0, 0, 1).transformDirection(n.b[c.face ? 'head' : 'spine_03'].matrixWorld)
  point.addScaledVector(forward, c.face ? 0.059 : 0.031)
  if (c.bleeding) {
    // Wipe once, then apply steady pressure while the hand can reach.
    const wipe = Math.sin(Math.PI * MathUtils.smoothstep(c.age, 0.68, 1.58))
    point.addScaledVector(
      new V(1, 0, 0).transformDirection(n.b[c.bone].matrixWorld),
      wipe * (side === '_l' ? 0.103 : -0.103),
    )
  }
  if (point.distanceTo(shoulder) > 0.7) point.sub(shoulder).setLength(0.57).add(shoulder)
  return { point, weight }
}
