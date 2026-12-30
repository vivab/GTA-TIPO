import { Vector3, Ray, Triangle, MathUtils } from 'three'
const { clamp } = MathUtils
const V = Vector3
const labels = {
  eye: ['Левый глаз', 'Правый глаз'],
  brow: ['Левая бровь', 'Правая бровь'],
  ear: ['Левое ухо', 'Правое ухо'],
  cheek: ['Левая скула', 'Правая скула'],
  nose: 'Нос',
  forehead: 'Лоб',
  jaw: 'Челюсть',
  lips: 'Губы',
  teeth: 'Зубы',
  neck: 'Шея',
  skull: 'Темя',
  occiput: 'Затылок',
  lumbar: 'Поясница',
  chest: 'Грудная клетка',
  back: 'Спина',
  belly: 'Живот',
  hip: 'Таз',
  arm: ['Левое плечо', 'Правое плечо'],
  forearm: ['Левое предплечье', 'Правое предплечье'],
  hand: ['Левая кисть', 'Правая кисть'],
  thigh: ['Левое бедро', 'Правое бедро'],
  shin: ['Левая голень', 'Правая голень'],
  foot: ['Левая стопа', 'Правая стопа'],
}
export const isHead = (zone) =>
  [
    'eye',
    'ear',
    'brow',
    'forehead',
    'cheek',
    'nose',
    'jaw',
    'lips',
    'teeth',
    'occiput',
    'skull',
  ].includes(zone)
const pieces = ['Skin', 'Sport', 'Hair', 'Eyes', 'Teeth', 'Shoes', 'Brows', 'Lashes']
// All landmarks are in metres in actor.glb's undeformed (bind) space.
export function identify(point, surface = 'Skin') {
  const { y, z } = point,
    x = Math.abs(point.x)
  const left = point.x > 0
  let zone, bone
  if (surface === 'Eyes' || surface === 'Lashes') zone = 'eye'
  else if (surface === 'Brows') zone = 'brow'
  else if (surface === 'Teeth') zone = 'teeth'
  else if (surface === 'Hair') zone = z < 0.006 ? 'occiput' : 'skull'
  else if (y >= 1.553) {
    if (x > 0.068 && y < 1.702 && y > 1.608 && z < 0.075 && z > -0.012) zone = 'ear'
    else if (z < 0.065) zone = y < 1.59 ? 'neck' : z < 0.006 ? 'occiput' : 'skull'
    else if (y > 1.696) zone = 'forehead'
    else if (y > 1.679 && x > 0.011 && x < 0.062) zone = 'brow'
    else if (((x - 0.03) / 0.02) ** 2 + ((y - 1.672) / 0.012) ** 2 < 1.04) zone = 'eye'
    else if (x < 0.018 && y >= 1.62 && y < 1.675 && z > 0.148) zone = 'nose'
    else if (x < 0.02 && y >= 1.599 && y < 1.609 && z > 0.141) zone = 'teeth'
    else if (x < 0.03 && y >= 1.589 && y < 1.62 && z > 0.133) zone = 'lips'
    else if (y < 1.618) zone = 'jaw'
    else zone = y > 1.676 ? 'forehead' : 'cheek'
  } else if (y > 1.493 && x < 0.091) zone = 'neck'
  else if (x > 0.424) zone = 'hand'
  else if (x > 0.333) zone = 'forearm'
  else if (x > 0.193 && y > 1.06) zone = 'arm'
  else if (y > 1.21) zone = z > 0 ? 'chest' : 'back'
  else if (y > 1.02) zone = z < 0 ? 'lumbar' : 'belly'
  else if (y > 0.889) zone = 'hip'
  else if (y > 0.53) zone = 'thigh'
  else if (y > 0.122) zone = 'shin'
  else zone = 'foot'
  const pair = Array.isArray(labels[zone]),
    side = left ? '_l' : '_r'
  if (isHead(zone)) bone = 'head'
  else if (pair) bone = ({ arm: 'upperarm', forearm: 'lowerarm', shin: 'calf' }[zone] || zone) + side
  else
    bone = {
      neck: 'neck_01',
      belly: 'spine_02',
      lumbar: 'spine_02',
      hip: 'pelvis',
      chest: 'spine_03',
      back: 'spine_03',
    }[zone]
  return {
    zone,
    key: zone + (pair ? side : ''),
    bone,
    label: pair ? labels[zone][left ? 0 : 1] : labels[zone],
  }
}

// GLTFLoader uses identity bind matrices for this rig. Cache the joint
// matrices once per pick instead of recomputing four of them per vertex.
function poseVertices(mesh, verts) {
  const g = mesh.geometry,
    attr = g.attributes
  const indices = attr.skinIndex.array,
    weights = attr.skinWeight.array,
    p = attr.position.array
  const targets = g.morphAttributes.position || []
  const matrices = mesh.skeleton.boneMatrices
  mesh.skeleton.update()
  for (let i = 0, v = 0; i < p.length; i += 3, v += 4) {
    let x = p[i],
      y = p[i + 1],
      z = p[i + 2]
    for (let k = 0; k < targets.length; k++) {
      const weight = mesh.morphTargetInfluences[k]
      if (!weight) continue
      const d = targets[k].array
      x += weight * d[i]
      y += weight * d[i + 1]
      z += weight * d[i + 2]
    }
    let X = 0,
      Y = 0,
      Z = 0
    for (let j = v; j < v + 4; j++) {
      const w = weights[j]
      if (!w) continue
      const m = indices[j] * 16
      X += (matrices[m] * x + matrices[m + 4] * y + matrices[m + 8] * z + matrices[m + 12]) * w
      Y += (matrices[m + 1] * x + matrices[m + 5] * y + matrices[m + 9] * z + matrices[m + 13]) * w
      Z += (matrices[m + 2] * x + matrices[m + 6] * y + matrices[m + 10] * z + matrices[m + 14]) * w
    }
    verts[i] = X
    verts[i + 1] = Y
    verts[i + 2] = Z
  }
}

const digits = {
  thumb: 'Большой',
  index: 'Указательный',
  middle: 'Средний',
  ring: 'Безымянный',
  pinky: 'Мизинец',
}
const limbs = {
  upperarm: 'arm',
  lowerarm: 'forearm',
  hand: 'hand',
  thigh: 'thigh',
  calf: 'shin',
  foot: 'foot',
  ball: 'foot',
}
// Bind-space landmarks alone cannot distinguish adjacent fingers. Interpolate
// joint influence at the ray contact, including triangles on a flexed hand.
function classify(mesh, point, indices, bary) {
  const hit = identify(point, mesh.material.name)
  const weights = new Map()
  const { skinIndex, skinWeight } = mesh.geometry.attributes
  for (const [j, i] of indices.entries()) {
    for (let k = 0; k < 4; k++) {
      const index = skinIndex.array[i * 4 + k],
        w = skinWeight.array[i * 4 + k] * bary.getComponent(j)
      if (w > 0) weights.set(index, (weights.get(index) || 0) + w)
    }
  }
  let max = 0
  for (const [i, w] of weights)
    if (w > max) {
      hit.link = mesh.skeleton.bones[i].name
      max = w
    }
  const name = hit.link || hit.bone,
    side = name.slice(-2),
    type = name.split('_')[0]
  if (digits[type]) {
    const digit = type + '_01' + side
    const label =
      digits[type] +
      (type === 'pinky' ? '' : ' палец') +
      (side === '_l' ? ' левой руки' : ' правой руки')
    return { zone: 'hand', key: digit, bone: name, link: name, digit, label }
  }
  if (limbs[type]) {
    const zone = limbs[type]
    return {
      zone,
      key: zone + side,
      bone: type === 'ball' ? 'foot' + side : name,
      link: name,
      label: labels[zone][side === '_l' ? 0 : 1],
    }
  }
  return hit
}
// Transform each vertex at most once per strike. The barycentric coordinates
// transfer the surface contact to bind space, so marks stay on moving skin.
export function pick(model, origin, direction, limit = 1.8) {
  const ray = new Ray(origin, direction.clone().normalize())
  const a = new V(),
    b = new V(),
    c = new V(),
    hit = new V(),
    bary = new V()
  let closest = null
  model.updateMatrixWorld(true)
  model.traverse((mesh) => {
    if (!mesh.isSkinnedMesh || !pieces.includes(mesh.material.name)) return
    const geo = mesh.geometry,
      idx = geo.index.array,
      attr = geo.attributes.position
    const verts = (mesh.userData.hitCache ??= new Float32Array(attr.count * 3))
    poseVertices(mesh, verts)
    for (let i = 0; i < idx.length; i += 3) {
      const ia = idx[i],
        ib = idx[i + 1],
        ic = idx[i + 2]
      a.fromArray(verts, 3 * ia)
      b.fromArray(verts, 3 * ib)
      c.fromArray(verts, 3 * ic)
      if (!ray.intersectTriangle(a, b, c, false, hit)) continue
      const d = origin.distanceTo(hit)
      if (d > limit) continue
      limit = d
      Triangle.getBarycoord(hit, a, b, c, bary)
      a.fromBufferAttribute(attr, ia)
      b.fromBufferAttribute(attr, ib)
      c.fromBufferAttribute(attr, ic)
      const normal = Triangle.getNormal(a, b, c, new V())
      const point = a
        .clone()
        .multiplyScalar(bary.x)
        .addScaledVector(b, bary.y)
        .addScaledVector(c, bary.z)
      const surface = mesh.material.name
      closest = {
        ...classify(mesh, point, [ia, ib, ic], bary),
        point,
        normal,
        world: hit.clone(),
        distance: d,
        surface,
      }
    }
  })
  return closest
}

export const stages = ['', 'Синяк', 'Ссадина', 'Кровотечение', 'Рассечение']
export const maxMarks = 192
export class Trauma {
  constructor() {
    this.clear()
  }
  clear() {
    this.lost = new Set()
    this.regions = new Map()
    this.marks = []
    this.bloodOpacity = 1
    this.shock = 0
    this.down = null
    this.sleep = 0
    this.flinch = 0
    this.twist = 0
    this.last = null
    this.wait = 0
    this.chip = 0
    this.missing = 0
    this.blackouts = 0
    this.airway = 0
    this.gasp = 0
    this.spitPose = 0
    this.spitDelay = null
    this.spitCooldown = 0
  }
  level(key) {
    return this.regions.get(key)?.stage || 0
  }
  tick(dt) {
    this.shock = Math.max(0, this.shock - dt * 0.119)
    this.sleep = Math.max(0, this.sleep - dt)
    this.flinch = Math.max(0, this.flinch - dt * 3)
    this.wait = Math.max(0, this.wait - dt)
    for (const mark of this.marks) {
      mark.age += dt
      mark.fresh += dt
      if (mark.stage >= 3) {
        const delay = Math.min(mark.delay, dt)
        mark.delay -= delay
        mark.flowAge += dt - delay
      }
    }
  }
  breathing(dt, awake) {
    this.gasp = 0
    if (!this.airway || !awake) return
    this.airway = Math.max(0, this.airway - dt)
    const phase = this.airway * 5.7 + 0.64 * Math.sin(this.airway * 3.2)
    this.gasp = (0.19 + 0.81 * Math.max(0, Math.sin(phase)) ** 3) * Math.min(1, this.airway * 1.6)
  }
  updateSpit(dt, awake) {
    this.spitCooldown = Math.max(0, this.spitCooldown - dt)
    this.spitPose = 0
    if (!awake || this.spitDelay === null) return false
    const before = this.spitDelay
    this.spitDelay -= dt
    this.spitPose = 1 - MathUtils.smoothstep(Math.abs(this.spitDelay), 0, 0.28)
    const release = before > 0 && this.spitDelay <= 0
    if (this.spitDelay < -0.32) this.spitDelay = null
    if (release) this.spitCooldown = 4.8
    return release
  }
  record(hit, power, state) {
    const { key, zone, point, surface } = hit
    const charge = clamp(power, 0, 1)
    const head = isHead(zone)
    const landing = hit.source === 'fall'
    const extra = hit.source ? Math.min(2.4, (hit.severity || 0) * 0.112) : 0
    const previous = this.regions.get(key)
    const sharp = hit.weapon === 'knife'
    const shot = hit.weapon === 'pistol'
    const amount = landing
      ? 1 + 0.85 * charge + 2.6 * Math.max(0, charge - 0.62)
      : shot
        ? 9
        : sharp
          ? 3.2 + charge
          : 1 + 0.6 * charge + extra
    const load = (previous?.load || 0) + amount
    const blunt = (previous?.blunt ?? previous?.load ?? 0) + (sharp || shot ? 0 : amount)
    const stage = Math.min(4, Math.floor(load))
    const covered = surface === 'Sport' || surface === 'Shoes'
    let event = covered ? 'Ушиб' : stages[stage]
    let tooth = 0
    if (shot) event = 'Попадание'
    else if (sharp) event = covered ? 'Надрез' : 'Порез'
    else if (zone === 'teeth') {
      event = ['', 'Ушиб губы', 'Ссадина губы', 'Скол зуба', 'Скол и кровь'][stage]
      if (stage >= 3 && !this.chip) this.chip = point.x < 0 ? -1 : 1
      if (stage === 4 && this.missing !== 3) {
        const bit = point.x < 0 ? 1 : 2
        tooth = this.missing & bit ? 3 - bit : bit
        this.missing |= tooth
        event = 'Выбит зуб'
      } else if (this.missing) event = 'Ушиб десны'
    } else if (zone === 'nose' && stage >= 3) event = stage === 3 ? 'Кровь из носа' : 'Рассечение носа'
    else if (zone === 'eye' && stage === 2) event = 'Отёк века'
    else if (zone === 'ear' && stage === 2) event = 'Ссадина уха'
    else if (zone === 'brow' && stage >= 3) event = 'Рассечена бровь'
    else if (zone === 'forehead' && stage === 1) event = 'Ушиб лба'
    else if (zone === 'neck' && stage === 1) event = 'Ушиб шеи'
    else if (zone === 'lips' && stage >= 3) event = 'Рассечена губа'
    // A variable response for this game, not a medical prognosis.
    if (sharp && zone === 'neck') {
      const severe = this.airway > 0 || Math.random() < 0.78
      this.airway = severe ? 6.2 + charge * 2.6 : 1.55
      event = severe ? 'Сбитое дыхание' : 'Порез'
      state.stamina *= severe ? 0.43 : 0.82
      state.balance *= severe ? 0.64 : 0.91
      if (severe && !this.spitCooldown && this.spitDelay === null) this.spitDelay = 1.27
    }
    this.regions.set(key, { load, blunt, stage, zone, label: hit.label, event })
    this.last = { ...hit, event, stage, charge, tooth, sharp }
    if (
      stage >= 3 &&
      ['teeth', 'jaw', 'lips', 'nose'].includes(zone) &&
      !this.spitCooldown &&
      this.spitDelay === null
    )
      this.spitDelay = 0.94
    if (!hit.source) this.wait = sharp ? 0.4 : 0.255
    this.flinch = 1
    this.twist = (point.x > 0 ? 1 : -1) * (0.18 + 0.21 * charge)
    const force = shot
      ? 1.43
      : landing
        ? 0.25 + 0.6 * charge
        : hit.source
          ? 1 + Math.min(1.7, (hit.severity || 0) * 0.049)
          : 1
    this.shock = Math.min(
      1.52,
      this.shock + (0.18 + charge * 0.37) * (head ? 1 : zone === 'neck' ? 0.78 : 0.47) * force,
    )
    const impact =
      force * (0.215 + 0.54 * charge) * (head ? 1 : zone === 'hand' || zone === 'forearm' ? 0.44 : 0.81)
    state.pain = clamp(state.pain + 0.065 + 0.095 * charge, 0, 1)
    state.stress = clamp(state.stress + 0.16 + 0.16 * charge, 0, 1)
    state.stamina = Math.max(0, state.stamina - 0.055 - 0.12 * charge)
    state.fear = clamp(state.fear + 0.1 + 0.12 * charge, 0, 1)
    state.aggression = clamp(state.aggression + 0.13, 0, 1)
    state.balance = Math.max(0, state.balance - impact / Math.max(0.5, state.strength))
    if (this.shock + 0.12 * state.fatigue + 0.11 * state.pain >= 1) {
      this.down = 'ko'
      if (!this.sleep) {
        this.sleep = 6.5 + 2 * state.fatigue
        this.blackouts++
      }
      state.consciousness = 0
      state.balance = 0
    } else if (state.balance < 0.24 && this.sleep === 0) this.down = 'kd'
    return this.paint(this.last, amount)
  }
  // Passive impacts only leave a surface mark. Never run health or
  // consciousness changes again on a disconnected part or a dead actor.
  passive(hit, power) {
    const sharp = hit.weapon === 'knife'
    const shot = hit.weapon === 'pistol'
    this.wait = sharp ? 0.4 : 0.255
    return this.paint(
      {
        ...hit,
        sharp,
        stage: sharp || shot ? 4 : 1,
        charge: power,
        event: shot ? 'Попадание' : sharp ? 'Порез' : 'Ушиб',
        passive: true,
      },
      sharp || shot ? 4 : 1 + 0.6 * power,
    )
  }
  paint(result, amount) {
    const { point, surface, zone, key, sharp } = result
    const head = isHead(zone),
      landing = result.source === 'fall'
    const shot = result.weapon === 'pistol'
    let stage = result.stage
    const location = point.clone()
    if (zone === 'eye') {
      location.y = 1.665
      location.z = 0.146
    }
    if (zone === 'nose' && stage === 3) location.set(point.x > 0 ? 0.009 : -0.009, 1.626, 0.166)
    if (zone === 'teeth') {
      location.y = 1.602
      location.z = 0.161
    }
    // Never move or evict an older wound. Hits very close to its centre deepen it.
    const cloth = surface === 'Sport' || surface === 'Shoes'
    const layer = cloth ? surface : surface === 'Hair' ? 'Hair' : 'Skin'
    const old = this.marks.find(
      (m) =>
        m.key === key && m.layer === layer && m.center.distanceTo(location) < (cloth ? 0.018 : 0.009),
    )
    if (result.passive && !sharp && !shot) {
      result.stage = stage = Math.min(4, (old?.stage || 0) + 1)
      result.event = stages[stage]
    }
    // Fabric damage is local, independent of wear elsewhere in the same region.
    const wear = (old?.wear || 0) + (sharp || shot ? 6 : Math.min(2.4, amount))
    const visible = cloth ? (wear >= 8 ? 4 : wear >= 5.4 ? 3 : wear >= 2 ? 2 : 1) : stage
    if (cloth) {
      result.event = shot
        ? 'Пробита ткань'
        : sharp
          ? 'Разрез ткани'
          : landing && visible === 1
            ? 'Ушиб'
            : ['', 'Потёртость', 'Разрыв ткани', 'Кровь на ткани', 'Пропитанная ткань'][visible]
      if (!result.passive) this.regions.get(key).event = result.event
    }
    const width =
      (result.digit
        ? 0.006
        : zone === 'teeth' || zone === 'lips'
          ? 0.013
          : zone === 'nose'
            ? 0.017
            : head
              ? 0.021
              : 0.033) *
      (1 + 0.12 * visible) *
      (shot ? 0.66 : 1)
    if (old) {
      if (shot) old.delay = 0
      else if (visible >= 3 && old.stage < 3 && cloth) old.delay = sharp ? 1.1 : 2.1
      old.stage = visible
      old.wear = wear
      old.sharp ||= sharp
      old.bleedIn = Math.min(old.bleedIn, 0.16)
      old.width = Math.max(old.width, cloth ? width * 1.65 : width)
      old.fresh = 0
      result.mark = old
      return result
    }
    if (this.marks.filter((m) => m.layer === layer).length >= maxMarks) return result
    result.mark = {
      center: location,
      layer,
      cloth,
      key,
      zone,
      stage: visible,
      sharp,
      wear,
      delay: cloth && visible >= 3 && !shot ? (sharp ? 1.1 : 2.1) : 0,
      age: 0,
      width: cloth ? width * 1.65 : width,
      normal: ['eye', 'nose', 'teeth'].includes(zone) ? new V(0, 0, 1) : result.normal.clone(),
      bone: result.bone,
      flowAge: 0,
      fresh: 0,
      variant: Math.sin(location.x * 312 + location.y * 441 + location.z * 198 + this.marks.length * 17),
      bleedIn: 0.22,
    }
    this.marks.push(result.mark)
    return result
  }
}
