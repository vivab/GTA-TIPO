import { MathUtils } from 'three'
import { isHead } from './impact.js'
const capacity = 152
const leg = /^(thigh|shin|foot)/
export function freshState() {
  return {
    stamina: 1,
    fatigue: 0,
    fear: 0,
    stress: 0,
    aggression: 0,
    pain: 0,
    consciousness: 1,
    balance: 1,
    strength: 1,
  }
}
export function recoverState(s, injury, dt, recovering) {
  const { clamp, damp } = MathUtils
  for (const k of ['fear', 'pain', 'aggression', 'stress'])
    s[k] = clamp(s[k] - dt * { fear: 0.065, pain: 0.035, aggression: 0.07, stress: 0.046 }[k], 0, 1)
  s.fatigue = damp(s.fatigue, 1 - s.stamina, 1, dt)
  const alert = clamp(1 - s.pain * 0.37 - s.stress * 0.09 - injury.shock * 0.49, 0.14, 1)
  s.consciousness = injury.sleep > 0 ? 0 : damp(s.consciousness, alert, recovering ? 1.18 : 3, dt)
  s.strength = clamp(1 - s.fatigue * 0.45 - s.pain * 0.32, 0.35, 1)
  s.strength *= 1 - Math.min(0.25, injury.blackouts * 0.055) - (0.24 * recovering) / 11
}
export function assess(t) {
  let total = 0,
    left = 0,
    right = 0,
    loss = 0
  const fractures = new Set()
  let cranial = 0
  const arms = { _l: false, _r: false },
    legs = { _l: false, _r: false }
  const organs = { Мозг: 0, Сердце: 0, Лёгкие: 0, Печень: 0, Желудок: 0, Почки: 0 }
  for (const [key, { load, blunt = load, zone, stage }] of t.regions) {
    const head = isHead(zone)
    if (head) cranial += blunt * (['forehead', 'occiput', 'skull', 'brow'].includes(zone) ? 1 : 0.38)
    if (blunt >= 24 && /^(arm|forearm|hand|thigh|shin|foot)$/.test(zone)) {
      fractures.add(key)
      const side = key.slice(-2)
      if (leg.test(zone)) legs[side] = true
      else arms[side] = true
    }
    total += load * (head ? 1.05 : leg.test(zone) ? 0.76 : /arm|hand/.test(zone) ? 0.56 : 1)
    if (leg.test(zone)) {
      if (key.endsWith('_l')) left += load
      else right += load
    }
    if (stage >= 3) loss += (load - 2) * 0.44
    if (head) organs['Мозг'] += load * 3
    if (zone === 'chest') {
      organs['Сердце'] += load * 2
      organs['Лёгкие'] += load * 4
    }
    if (zone === 'belly') {
      organs['Печень'] += load * 3
      organs['Желудок'] += load * 4
    }
    if (zone === 'back' || zone === 'lumbar') organs['Почки'] += load * 3
  }
  if (cranial >= 34) {
    fractures.add('skull')
    organs['Мозг'] = Math.max(95, organs['Мозг'])
  }
  for (const name of t.lost || []) {
    const side = name.slice(-2)
    if (/^(upperarm|lowerarm|hand)_/.test(name)) arms[side] = true
    if (/^(thigh|calf|foot)_/.test(name)) legs[side] = true
  }
  const dead = total >= capacity || !!t.lost?.has('neck_01') || !!t.lost?.has('spine_02'),
    prone = (legs._l && legs._r) || total >= 96 || Math.min(left, right) > 32,
    sit = legs._l || legs._r || total >= 60 || left + right >= 40
  return {
    fractures,
    arms,
    legs,
    total,
    left,
    right,
    organs,
    dead,
    prone,
    sit,
    blood: Math.max(28, 100 - loss),
    chance: dead ? 0 : Math.ceil(100 * (1 - (total / capacity) ** 1.7)),
  }
}
export function status(n) {
  const h = n.health
  return h.dead
    ? 'ПОГИБ'
    : n.trauma.sleep > 0
      ? 'НОКАУТ'
      : n.phase === 'fall' && h.prone
        ? 'ЛЕЖИТ'
        : n.phase === 'sit'
          ? 'СИДИТ'
          : n.phase === 'rise'
            ? 'ПОДНИМАЕТСЯ'
            : n.phase === 'fall'
              ? 'НА ЗЕМЛЕ'
              : h.left + h.right >= 3
                ? 'ХРОМАЕТ'
                : h.total >= 5
                  ? 'ОСЛАБЛЕН'
                  : 'НА НОГАХ'
}
