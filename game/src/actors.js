import * as T from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { pick } from './impact.js'
const V = T.Vector3
export function copyRig(model, hostile, friendly = false) {
  const rig = clone(model)
  rig.traverse((o) => {
    if (!o.isMesh) return
    o.material = o.material.clone()
    if (['Skin', 'Lashes'].includes(o.material.name)) o.geometry = o.geometry.clone()
    if (friendly && o.material.name === 'Sport') o.material.color.setRGB(0.62, 1.55, 0.29)
    if (hostile && o.material.name === 'Sport') o.material.color.setRGB(3.2, 0.26, 0.18)
  })
  return rig
}
export function fight(a, actors, dt) {
  a.cool -= dt
  if (!a.hostile && !a.friendly) return
  a.enemy = a.attackPoint = null
  a.bend = 0
  if (a.phase !== 'idle' || (a.health.arms._l && a.health.arms._r)) {
    a.swingTime = 0
    return
  }
  let nearest = Infinity,
    target
  for (const n of actors) {
    if (!!n.hostile === !!a.hostile || n.health.dead || n.trauma.sleep > 0) continue
    const aim = n.b.spine_03.getWorldPosition(new V())
    const dist = aim.clone().sub(a.root.position).setY(0).length()
    if (dist < nearest) {
      nearest = dist
      target = n
      a.enemy = aim
    }
  }
  if (!target) {
    a.swingTime = 0
    return
  }
  const low = a.enemy.y - a.root.position.y < 0.76
  a.bend = Math.max(0, 1 - (a.enemy.y - a.root.position.y)) * Math.max(0, 2 - nearest)
  const facing = a.enemy.clone().sub(a.root.position).setY(0).normalize()
  if (nearest > 1.04 || facing.dot(a.root.getWorldDirection(new V())) < 0.53) {
    a.swingTime = 0
    return
  }
  if (a.cool <= 0) {
    const sequence = a.combo++ % 4
    a.attackSide = sequence % 2 ? '_r' : '_l'
    if (a.health.arms[a.attackSide]) a.attackSide = sequence % 2 ? '_l' : '_r'
    a.swingLength = [0.4, 0.51, 0.46, 0.58][sequence]
    a.cool = [0.57, 1.04, 0.67, 1.34][sequence] + 0.32 * a.state.fatigue
    a.aimBone = low ? 'spine_03' : ['spine_03', 'head', 'spine_02', 'head'][sequence]
    a.swingTime = a.swingLength
  }
  if (a.swingTime <= 0) return
  const aim = target.b[a.aimBone].getWorldPosition(new V())
  aim.y += a.aimBone === 'head' ? 0.055 : 0.085
  a.attackPoint = aim
  a.swingTime = Math.max(0, a.swingTime - dt)
  const contact = a.swingLength * 0.5
  if (a.swingTime > contact || a.swingTime + dt <= contact) return
  const origin = a.b['upperarm' + a.attackSide].getWorldPosition(new V())
  const dir = aim.clone().sub(origin).normalize()
  const hit = pick(target.root, origin, dir, 0.87)
  if (!hit) return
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
      !target.body.parts.some((p) => p.col.handle === c.handle),
  )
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
