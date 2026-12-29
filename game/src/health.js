import { isHead } from './impact.js'
const leg = /^(thigh|shin|foot)/
export function assess(t) {
  let total = 0,
    left = 0,
    right = 0,
    loss = 0
  const organs = { Мозг: 0, Сердце: 0, Лёгкие: 0, Печень: 0, Желудок: 0, Почки: 0 }
  for (const [key, { load, zone, stage }] of t.regions) {
    const head = isHead(zone)
    total += load * (head ? 1.05 : leg.test(zone) ? 0.76 : /arm|hand/.test(zone) ? 0.56 : 1)
    if (leg.test(zone)) {
      if (key.endsWith('_l')) left += load
      else right += load
    }
    if (stage >= 3) loss += (load - 2) * 1.6
    if (head) organs['Мозг'] += load * 3
    if (zone === 'chest') {
      organs['Сердце'] += load * 2
      organs['Лёгкие'] += load * 4
    }
    if (zone === 'belly') {
      organs['Печень'] += load * 3
      organs['Желудок'] += load * 4
    }
    if (zone === 'back') organs['Почки'] += load * 3
  }
  const dead = total >= 38,
    prone = total >= 24 || Math.min(left, right) > 8,
    sit = total >= 15 || left + right >= 10
  return {
    total,
    left,
    right,
    organs,
    dead,
    prone,
    sit,
    blood: Math.max(28, 100 - loss),
    chance: dead ? 0 : Math.ceil(100 * (1 - (total / 38) ** 1.7)),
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
