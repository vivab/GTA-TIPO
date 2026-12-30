import * as T from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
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
export function fight(a, actors, dt, player = null) {
  a.cool -= dt
  if (!a.hostile && !a.friendly) return
  a.enemy = a.attackPoint = null
  a.bend = T.MathUtils.damp(a.bend, 0, 6, dt)
  if (a.trauma.airway > 0 || a.phase !== 'idle' || (a.health.arms._l && a.health.arms._r)) {
    a.swingTime = 0
    a.target = null
    return
  }
  let nearest = Infinity,
    best = Infinity,
    target = null
  function consider(candidate, aim, bias = 0) {
    const distance = aim.clone().sub(a.root.position).setY(0).length()
    // Prefer a free opponent to a scrum, especially around a prone target.
    const sharing = actors.filter(
      (other) => other !== a && other.target === candidate && other.phase === 'idle',
    ).length
    const down = candidate.phase === 'fall' || candidate.phase === 'sit'
    if (down && sharing > 0) return
    const score =
      distance + bias + (candidate === a.target ? -0.34 : 0) + sharing * 0.88 + (down ? 1.22 : 0)
    if (score >= best) return
    best = score
    nearest = distance
    target = candidate
    a.enemy = aim
  }
  if (a.hostile && player?.available && (!player.flying || player.position.y - a.root.position.y < 2.5))
    consider(player, player.aim(false), -0.35)
  for (const n of actors) {
    if (!!n.hostile === !!a.hostile || n.health.dead || n.trauma.sleep > 0) continue
    const protect = a.friendly && player?.enabled && n.target === player
    consider(n, n.b.spine_03.getWorldPosition(new V()), protect ? -25 : 0)
  }
  if (a.target !== target) {
    a.swingTime = 0
    a.route = null
  }
  a.target = target
  if (!target) {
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
  if (low && nearest < 1.16) a.bend = T.MathUtils.damp(a.bend, 0.57, 15, dt)
  const waiting = actors.some(
    (other) =>
      other !== a &&
      other.target === target &&
      other.phase === 'idle' &&
      other.swingTime > 0 &&
      other.root.position.distanceTo(a.root.position) < (low ? 1.65 : 0.86),
  )
  if (waiting && !a.swingTime) {
    route.turn = Math.max(route.turn, 0.21)
    return
  }
  const facing = a.enemy.clone().sub(a.root.position).setY(0).normalize()
  if (nearest > (a.swingTime ? 1.04 : 0.91) || facing.dot(a.root.getWorldDirection(new V())) < 0.77) {
    a.swingTime = 0
    return
  }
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
