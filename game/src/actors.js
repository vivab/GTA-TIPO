import * as T from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { pick } from './impact.js'
import { status } from './health.js'
import { $ } from './input.js'
const V = T.Vector3
export function copyRig(model, hostile) {
  const rig = clone(model)
  rig.traverse((o) => {
    if (!o.isMesh) return
    o.material = o.material.clone()
    if (['Skin', 'Lashes'].includes(o.material.name)) o.geometry = o.geometry.clone()
    if (hostile && o.material.name === 'Sport') o.material.color.setRGB(3.2, 0.26, 0.18)
  })
  return rig
}
export function fight(a, actors, dt) {
  if (!a.hostile) return
  a.cool -= dt
  a.enemy = a.attackPoint = null
  a.bend = 0
  if (a.phase !== 'idle') {
    a.swingTime = 0
    return
  }
  let nearest = Infinity,
    target
  for (const n of actors) {
    if (n.hostile || n.health.dead) continue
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
  a.bend = Math.max(0, 1 - a.enemy.y) * Math.max(0, 2 - nearest)
  if (nearest > 0.99) {
    a.swingTime = 0
    return
  }
  if (a.cool <= 0) {
    a.cool = 1.04
    a.swingTime = 0.52
  }
  if (a.swingTime <= 0) return
  a.attackPoint = a.enemy
  a.swingTime -= dt
  if (a.swingTime > 0.26 || a.swingTime + dt <= 0.26) return
  const origin = a.b.upperarm_r.getWorldPosition(new V())
  const dir = a.enemy.clone().sub(origin).normalize()
  const hit = pick(target.root, origin, dir, 1.55)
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
  if (!blocked) target.strike(hit, dir, 0.8)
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
export function report(n) {
  const h = n.health,
    s = n.state
  const pulse = h.dead ? 0 : Math.round(71 + s.stress * 38 + s.pain * 24 + h.total * 0.75)
  const oxygen = h.dead ? 0 : Math.round(Math.max(0, 99 - h.organs['Лёгкие'] * 0.43 - h.total * 0.52))
  const values = [
    ['Шанс выживания', h.chance + '%'],
    ['Кровь', Math.round(h.blood) + '%'],
    ['Пульс', pulse + ' уд/мин'],
    ['Кислород', oxygen + '%'],
    ['Дыхание', h.dead ? '0' : Math.round(14 + 12 * s.stress + h.total * 0.3) + '/мин'],
    ['Сознание', Math.round(s.consciousness * 100) + '%'],
    ['Боль', Math.round(s.pain * 100) + '%'],
    [
      'Опора на ноги',
      h.dead || h.prone ? 'Нет' : h.sit ? 'Только сидя' : h.left + h.right >= 3 ? 'Слабая' : 'Есть',
    ],
  ]
  const rows = values.map(([k, v]) => '<div>' + k + '<strong>' + v + '</strong></div>').join('')
  const organs = Object.entries(h.organs)
    .map(([k, v]) => '<div>' + k + '<strong>' + Math.min(100, Math.round(v)) + '%</strong></div>')
    .join('')
  const injuries = [...n.trauma.regions.values()]
    .map(({ label, event }) => '<div>' + label + '<strong>' + event + '</strong></div>')
    .join('')
  $('patient').textContent = (n.hostile ? 'Агрессор' : 'NPC') + ' №' + n.id + ' · ' + status(n)
  $('chart').innerHTML =
    '<section>' +
    rows +
    '</section><section><h4>Повреждение органов</h4>' +
    organs +
    '</section><section><h4>Участки тела</h4>' +
    (injuries || 'Нет повреждений') +
    '</section>'
  $('health').showModal()
}
