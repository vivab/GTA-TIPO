import * as T from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { tryKick } from './kick.js'
import { pick } from './impact.js'
const V = T.Vector3
export function copyRig(model, hostile, friendly = false) {
  const rig = clone(model)
  rig.traverse((o) => {
    if (!o.isMesh) return
    o.material = o.material.clone()
    if (friendly && o.material.name === 'Sport') o.material.color.setRGB(0.62, 1.55, 0.29)
    if (hostile && o.material.name === 'Sport') o.material.color.setRGB(3.2, 0.26, 0.18)
  })
  return rig
}
// Only an aggressor who was already engaged may finish a short exchange
// after a knockout. Never seek out a sleeping NPC across the field.
function followsThrough(a, target, point) {
  if (
    !a.hostile ||
    a.target !== target ||
    target.phase !== 'fall' ||
    a.state.stamina < 0.19 ||
    a.state.consciousness < 0.52 ||
    point.distanceToSquared(a.root.position) > 1.8 ** 2
  )
    return false
  if (a.followThrough?.target !== target) {
    // Vary the decision by character and exchange without rerolling every frame.
    const temper = ((a.id || 1) + a.combo + target.trauma.blackouts) % 3
    if (temper === 0 && a.state.aggression < 0.45) return false
    a.followThrough = { target, until: a.t + 2.7, spent: false }
  }
  return a.t < a.followThrough.until && (!a.followThrough.spent || a.swingTime > 0)
}
export function fight(a, actors, dt, player = null) {
  a.cool -= dt
  if (!a.hostile && !a.friendly) return
  a.enemy = a.attackPoint = null
  a.bend = T.MathUtils.damp(a.bend, 0, 6, dt)
  if (a.trauma.airway > 0 || a.phase !== 'idle' || (a.health.arms._l && a.health.arms._r)) {
    a.kick = null
    a.swingTime = 0
    a.target = null
    return
  }
  if (!a.target?.trauma.sleep) a.followThrough = null
  let nearest = Infinity,
    best = Infinity,
    target = null
  function consider(candidate, aim, bias = 0) {
    const delta = aim.clone().sub(a.root.position).setY(0)
    const distance = delta.length()
    // Close movement can be heard. Across the meadow only pursue people
    // inside the field of view, with a little hysteresis once spotted.
    if (a.hostile && distance > 5) {
      const tracking = a.target === candidate
      if (distance > (tracking ? 15 : 12)) return
      const yaw = a.root.rotation.y
      const facing = (delta.x * Math.sin(yaw) + delta.z * Math.cos(yaw)) / distance
      if (facing < (tracking ? -0.38 : -0.08)) return
    }
    // No target reservation. Friends can converge from different sides.
    const score = distance + bias + (candidate === a.target ? -0.34 : 0)
    if (score >= best) return
    best = score
    nearest = distance
    target = candidate
    a.enemy = aim
  }
  if (a.hostile && player?.available && (!player.flying || player.position.y - a.root.position.y < 2.5))
    consider(player, player.aim(false), -0.35)
  for (const n of actors) {
    if (!!n.hostile === !!a.hostile || n.health.dead) continue
    const point = n.b.spine_03.getWorldPosition(new V())
    if (n.trauma.sleep > 0) {
      if (followsThrough(a, n, point)) consider(n, point, 0.78)
      continue
    }
    const protect = a.friendly && player?.enabled && n.target === player
    consider(n, point, protect ? -25 : 0)
  }
  if (a.target !== target) {
    a.kick = null
    a.swingTime = 0
    a.route = null
  }
  a.target = target
  if (a.hostile && target) {
    const trail = (a.trail ??= { point: new V() })
    trail.point.copy(a.enemy)
    trail.target = target
    trail.until = a.t + 4.4
  }
  if (!target) {
    a.kick = null
    a.swingTime = 0
    return
  }
  // Track actual progress towards the target. An animation root can
  // advance against a crate while the simulated pelvis stays put.
  const hip = a.body.parts[0].body.worldCom()
  const distanceToGoal = Math.hypot(hip.x - a.enemy.x, hip.z - a.enemy.z)
  const route = (a.route ??= {
    distance: distanceToGoal,
    watch: 0,
    turn: 0,
    side: (a.id || 1) % 2 ? 1 : -1,
  })
  route.turn = Math.max(0, route.turn - dt)
  if (distanceToGoal < 0.94 || route.turn > 0 || distanceToGoal < route.distance - 0.13) {
    route.distance = distanceToGoal
    route.watch = 0
  } else if ((route.watch += dt) > 0.92) {
    route.watch = 0
    route.turn = 1.05
    route.side *= -1
  }
  const low = a.enemy.y - a.root.position.y < 0.76
  if (low && nearest < 1.16) a.bend = T.MathUtils.damp(a.bend, 0.85, 22, dt)
  const facing = a.enemy.clone().sub(a.root.position).setY(0).normalize()
  if (
    nearest > (a.kick ? 1.3 : a.swingTime ? 1.04 : 0.91) ||
    facing.dot(a.root.getWorldDirection(new V())) < 0.77
  ) {
    a.kick = null
    a.swingTime = 0
    return
  }
  if (tryKick(a, target, player, dt, nearest, low)) return
  if (!a.swingTime && a.cool <= 0 && a.stance.hop <= 0.12) {
    const sequence = a.combo++ % 4
    a.hook = sequence === 2 && !low
    a.attackSide = (sequence % 2 ? -1 : 1) * a.stance.lead > 0 ? '_l' : '_r'
    if (a.health.arms[a.attackSide]) a.attackSide = a.attackSide === '_l' ? '_r' : '_l'
    a.swingLength =
      [0.38, 0.49, 0.54, 0.52][sequence] +
      0.06 * a.state.fatigue +
      0.023 * Math.sin(a.combo * 3.67 + (a.id || 1))
    a.cool =
      [0.57, 1.04, 0.67, 1.34][sequence] +
      0.32 * a.state.fatigue +
      0.08 * Math.sin(a.combo * 2.7 + (a.id || 1))
    a.aimBone =
      low && target !== player ? 'spine_03' : ['spine_03', 'head', 'spine_02', 'head'][sequence]
    a.swingTime = a.swingLength
  }
  if (a.swingTime <= 0) return
  const atPlayer = target === player
  const aim = atPlayer ? player.aim(a.aimBone === 'head') : target.b[a.aimBone].getWorldPosition(new V())
  if (!atPlayer) aim.y += a.aimBone === 'head' ? 0.055 : 0.085
  a.attackPoint = aim
  a.swingTime = Math.max(0, a.swingTime - dt)
  const contact = a.swingLength * 0.46
  if (a.swingTime > contact || a.swingTime + dt <= contact) return
  if (a.followThrough?.target === target) a.followThrough.spent = true
  const origin = a.b['upperarm' + a.attackSide].getWorldPosition(new V())
  const dir = aim.clone().sub(origin).normalize()
  const distance = origin.distanceTo(aim) - 0.17
  const hit = atPlayer
    ? distance <= 0.87
      ? {
          distance: Math.max(0.01, distance),
          zone: a.aimBone === 'head' ? 'forehead' : a.aimBone === 'spine_02' ? 'belly' : 'chest',
        }
      : null
    : pick(target.root, origin, dir, 0.87)
  // Require the advancing fist to be near the contact, not just a
  // shoulder ray that can reach through the space between the fighters.
  const wrist = a.b['hand' + a.attackSide].getWorldPosition(new V())
  if (!hit || (!atPlayer && wrist.distanceTo(hit.world) > 0.32)) {
    if (low && a.combo % 2 === 0) route.turn = 0.52
    return
  }
  const blocked = a.body.world.castRay(
    new a.body.R.Ray(origin, dir),
    hit.distance,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    (c) =>
      !a.body.parts.some((p) => p.col.handle === c.handle) &&
      (atPlayer || !target.body.parts.some((p) => p.col.handle === c.handle)),
  )
  if (blocked) route.turn = 0.76
  if (!blocked) {
    a.state.stamina = Math.max(0, a.state.stamina - 0.067)
    target.strike(hit, dir, (a.swingLength > 0.49 ? 0.92 : 0.65) * a.state.strength)
  }
}
export function scanner(camera) {
  const tool = new T.Group()
  const solid = (color, x, y, z, w, h, d) => {
    const part = new T.Mesh(
      new T.BoxGeometry(w, h, d),
      new T.MeshStandardMaterial({ color, roughness: 0.43, metalness: 0.28 }),
    )
    part.position.set(x, y, z)
    tool.add(part)
    return part
  }
  solid(0x26323b, 0, -0.045, 0, 0.043, 0.115, 0.046).rotation.x = -0.26
  solid(0x27343b, 0, 0, -0.061, 0.082, 0.07, 0.19)
  solid(0xf8a912, 0, 0.013, -0.064, 0.089, 0.056, 0.104)
  solid(0x141d21, 0, 0.042, -0.067, 0.044, 0.014, 0.134)
  for (let i = 0; i < 3; i++) solid(0x5affe7, -0.02 + i * 0.02, 0.008, 0.035, 0.012, 0.02, 0.004)
  for (let i = 0; i < 3; i++) {
    const ring = new T.Mesh(
      new T.TorusGeometry(0.04, 0.006, 8, 28),
      new T.MeshBasicMaterial({ color: 0x64ffe1 }),
    )
    ring.position.z = -0.16 - i * 0.018
    tool.add(ring)
  }
  tool.position.set(0.14, -0.076, -0.35)
  tool.scale.setScalar(0.79)
  tool.rotation.y = 0.29
  tool.visible = false
  camera.add(tool)
  return tool
}
