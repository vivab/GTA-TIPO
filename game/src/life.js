import { Vector3 as V, MathUtils } from 'three'
import { bounds } from './room.js'

const range = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const chest = (n) => new V().copy(n.body.parts[3].body.worldCom())
function inside(p) {
  p.x = MathUtils.clamp(p.x, bounds[0] + 1, bounds[1] - 1)
  p.z = MathUtils.clamp(p.z, bounds[2] + 1, bounds[3] - 1)
  return p.setY(0)
}
function init(n) {
  return {
    wait: n.id === 1 ? 4.8 : 1 + n.id * 0.21,
    rest: 0,
    aidWait: 0,
    chatWait: 0,
    turn: 0,
    flight: 0,
    walk: null,
  }
}
function endTalk(pair) {
  if (!pair) return
  for (const n of pair.people) {
    if (n.life?.pair !== pair) continue
    n.life.pair = null
    n.life.chatWait = 9 + n.id * 0.52
    n.life.wait = 0.36
    if (n.intent?.kind === 'talk') n.intent = null
  }
}
function talk(pair, dt) {
  const [a, b] = pair.people
  if ([a, b].some((n) => n.life?.pair !== pair || n.intent || !n.life.free)) return endTalk(pair)
  const p = a.root.position,
    q = b.root.position
  const dist = range(p, q)
  pair.age += dt
  if (pair.age > 13 || dist > 6) return endTalk(pair)
  const delta = p.clone().sub(q).setY(0).normalize()
  const aligned =
    a.root.getWorldDirection(new V()).dot(delta) < -0.75 &&
    b.root.getWorldDirection(new V()).dot(delta) > 0.75
  if (dist < 1.98 && aligned) pair.clock += dt
  const i = Math.floor(pair.clock / 1.53)
  if (i >= 4 || (pair.clock > 0 && dist > 2.65)) return endTalk(pair)
  const middle = p.clone().lerp(q, 0.5)
  for (const [index, n] of pair.people.entries()) {
    const speaking =
      dist < 2.1 && aligned && i % 2 === index && pair.clock % 1.53 > 0.09 && pair.clock % 1.53 < 1.46
    n.intent = {
      kind: 'talk',
      goal: middle.clone().addScaledVector(delta, index ? -0.77 : 0.77),
      look: (index ? p : q).clone().setY(1.63),
      speed: 1.04,
      speaking,
      voice: speaking ? (pair.seed + 3 * i) % 5 : null,
    }
  }
}
function retreat(p, from, distance, id) {
  const away = p.clone().sub(from).setY(0)
  if (away.lengthSq() < 0.001) away.set(1, 0, 0)
  away.normalize()
  let best,
    score = -Infinity
  for (const a of [0, 0.82, -0.82, 1.66, -1.66, 2.52, -2.52]) {
    const point = inside(
      p
        .clone()
        .addScaledVector(away.clone().applyAxisAngle(new V(0, 1, 0), a * (id % 2 ? 1 : -1)), distance),
    )
    const value = range(point, from) + range(point, p) * 0.67
    if (value > score) {
      best = point
      score = value
    }
  }
  return best
}
function danger(n, actors, player, dt) {
  const l = n.life,
    p = n.root.position
  let source,
    nearest = Infinity
  if (player.enabled && (n.alarm > 0 || (n.threat > 0 && n.state.fear > 0.12))) {
    source = n.alarm > 0 ? n.sound : player.position
    nearest = range(p, source)
  }
  for (const other of actors) {
    if (other === n || !other.hostile || other.health.dead || other.phase !== 'idle') continue
    const d = range(p, other.root.position)
    if (
      d < nearest &&
      d < 5.4 &&
      (other.swingTime || other.target?.threat > 0 || n.threat > 0 || (other.combo && other.cool > 0))
    ) {
      nearest = d
      source = other.root.position
    }
  }
  // A visible threat can make a civilian freeze. Pressure, an actual shot
  // or an approaching attacker can break the hesitation and trigger flight.
  if (
    !source &&
    !l.flight &&
    !l.rest &&
    player.enabled &&
    player.aimedAt === n &&
    range(p, player.position) < 8
  ) {
    const toward = player.position.clone().sub(p).setY(0).normalize()
    if (n.root.getWorldDirection(new V()).dot(toward) > 0.05) {
      l.playerThreat = true
      l.yieldTime = (l.yieldTime || 0) + dt
      n.state.fear = Math.max(n.state.fear, 0.34)
      if (l.yieldTime < (n.id % 3 === 0 ? 0.34 : 2.4 + (n.id % 4)) || n.state.stamina < 0.23) {
        const hands = {}
        if (!n.health.arms._l) hands._l = n.root.localToWorld(new V(0.33, 1.76, 0.18))
        if (!n.health.arms._r) hands._r = n.root.localToWorld(new V(-0.33, 1.76, 0.18))
        n.intent = {
          kind: 'yield',
          goal: p.clone(),
          look: player.position.clone(),
          speed: 0,
          voice: 5,
          hands,
        }
        return true
      }
      source = player.position
      nearest = 0
    }
  }
  l.yieldTime = 0
  if (!l.rest && source && (nearest < 5.4 || n.alarm > 0) && n.state.stamina > 0.22) {
    l.playerThreat = source === player.position || source === n.sound
    l.flight = 2.6 + (n.id % 3) * 0.37
    l.escape = retreat(p, source, 7, n.id)
    l.rest = l.flight + 3.6
    n.state.fear = Math.max(n.state.fear, 0.42)
    n.state.stress = Math.max(0.31, n.state.stress)
  }
  if (l.flight <= 0) return false
  l.flight = Math.max(0, l.flight - dt)
  if (n.state.stamina < 0.15 || range(p, l.escape) < 0.35) l.flight = 0
  n.intent = {
    kind: 'flee',
    goal: l.escape,
    speed: 2.1 + 0.73 * n.state.strength,
    voice: l.flight > 2.28 ? 5 + (n.id % 2) : null,
  }
  return true
}
function stopHelp(n) {
  const l = n.life
  const victim = l.help.victim
  if (victim.rescuer === n) {
    victim.rescuer = null
    victim.dragged = false
    victim.assistedUntil = victim.t + 10
  }
  l.help = null
  l.aidWait = 5
  n.intent = null
}
function eligible(n) {
  return (
    n.phase === 'fall' &&
    !n.grabbed &&
    !n.grip.current &&
    !n.health.dead &&
    !n.armLinks.spine_03.detached
  )
}
// Distribute traction over the supported torso and let the joints and
// friction determine how the lower body trails. No position overrides.
function pull(victim, mid, point, velocity, dt) {
  const body = victim.armLinks.spine_03.body
  const error = point.clone().sub(mid)
  const v = new V().copy(body.linvel())
  const force = error
    .clone()
    .setY(0)
    .multiplyScalar(1900)
    .addScaledVector(velocity, -345)
    .addScaledVector(v.setY(0), -310)
    .clampLength(0, 640)
  force.y = MathUtils.clamp(305 + error.y * 790 - body.linvel().y * 80, 0, 490)
  for (const [key, weight] of [
    ['spine_03', 0.58],
    ['spine_02', 0.12],
    ['spine_01', 0.1],
    ['pelvis', 0.2],
  ]) {
    victim.armLinks[key].body.applyImpulse(force.clone().multiplyScalar(weight * dt), true)
  }
}
function help(n, dt) {
  const h = n.life.help,
    v = h.victim,
    p = n.root.position
  h.age += dt
  if (!eligible(v) || v.rescuer !== n || h.age > 8 || !n.life.canHelp) return stopHelp(n)
  const mid = chest(v),
    d = range(p, mid)
  const radial = p.clone().sub(mid).setY(0).normalize()
  if (!h.start) {
    const approach = mid.clone().setY(0).addScaledVector(radial, 0.63)
    n.intent = { kind: 'rescue', goal: approach, look: mid, speed: 1.65, voice: d < 2 ? 6 : null }
    if (d > 0.8 || mid.y > 0.61 || n.root.getWorldDirection(new V()).dot(radial) > -0.69) return
    h.start = p.clone()
    h.goal = retreat(p, mid, 2.9, n.id)
    h.axis = h.goal.clone().sub(p).normalize()
    v.dragged = true
    h.hold = 0
  }
  h.hold += dt
  if (
    d > 1.15 ||
    h.hold > 4.65 ||
    range(p, h.goal) < 0.18 ||
    (!v.trauma.sleep && !v.health.prone && h.hold > 1.65)
  )
    return stopHelp(n)
  const side = new V(-radial.z, 0, radial.x)
  const shoulder = mid.clone().addScaledVector(radial, 0.065)
  shoulder.y += 0.084
  n.intent = {
    kind: 'drag',
    look: mid,
    goal: h.hold < 0.39 ? h.start : h.goal,
    speed: 0.76,
    hands: {
      _l: shoulder.clone().addScaledVector(side, 0.135),
      _r: shoulder.clone().addScaledVector(side, -0.135),
    },
  }
  if (h.hold < 0.24) return
  const point = p.clone().addScaledVector(h.axis, -0.62).setY(0.36)
  pull(v, mid, point, n.velocity, dt * Math.min(1, (h.hold - 0.24) * 4))
  n.state.stamina = Math.max(0, n.state.stamina - 0.067 * dt)
}
function wander(n, dt) {
  const l = n.life,
    p = n.root.position
  if ((l.wait -= dt) > 0) return
  if (!l.walk) {
    const a = 2.39996 * (n.id + ++l.turn * 2.1)
    const goal = p
      .clone()
      .addScaledVector(new V(Math.sin(a), 0, Math.cos(a)), 3.3 + ((n.id + l.turn) % 4) * 0.65)
    const home = n.home || new V()
    l.walk = inside(goal.sub(home).clampLength(0, 7).add(home))
    l.until = 7
  }
  if (range(p, l.walk) < 0.25 || (l.until -= dt) < 0) {
    l.wait = 1.6 + Math.abs(Math.sin(n.id + l.turn)) * 2.4
    l.walk = null
  } else n.intent = { kind: 'walk', goal: l.walk, speed: 0.91 + (n.id % 4) * 0.1 }
}
// Called once per fixed world step after combat has selected targets.
export function live(actors, player, dt) {
  for (const n of actors) {
    const l = (n.life ??= init(n))
    n.intent = null
    if (l.pair?.people.some((m) => m.life?.pair !== l.pair)) endTalk(l.pair)
    n.alarm = Math.max(0, (n.alarm || 0) - dt)
    if (n.rescuer?.life?.help?.victim !== n) {
      n.rescuer = null
      n.dragged = false
    }
    l.rest = Math.max(0, l.rest - dt)
    l.chatWait = Math.max(0, l.chatWait - dt)
    l.aidWait = Math.max(0, l.aidWait - dt)
    const ready =
      n.phase === 'idle' &&
      !n.grabbed &&
      !n.health.dead &&
      !n.trauma.sleep &&
      !n.trauma.airway &&
      n.state.consciousness > 0.47
    l.free = ready && !n.enemy && !n.swingTime && !n.threat && !(player.enabled && n.soundTime > 0)
    if (n.hostile && n.trail) {
      const trail = n.trail
      if (
        n.t >= trail.until ||
        trail.target.health?.dead ||
        trail.target.trauma?.sleep ||
        (trail.target === player && !player.enabled)
      )
        n.trail = null
      else if (ready && !n.enemy && !n.swingTime) {
        if (range(n.root.position, trail.point) < 0.37) n.trail = null
        else {
          l.free = false
          n.intent = { kind: 'search', goal: trail.point, look: trail.point, speed: 1.55 }
        }
      }
    }
    const nearbyEnemy = n.enemy && range(n.enemy, n.root.position) < 3.6
    l.canHelp =
      ready &&
      !n.hostile &&
      !n.threat &&
      !nearbyEnemy &&
      !n.swingTime &&
      !n.health.arms._l &&
      !n.health.arms._r &&
      n.state.stamina > 0.2
    if (!ready) l.flight = l.yieldTime = 0
    if (ready && !n.hostile && !n.friendly && danger(n, actors, player, dt)) l.canHelp = l.free = false
    if (l.help && !l.canHelp) stopHelp(n)
  }
  // The closest available helper takes a single grip. A bystander can help
  // while a friendly fighter keeps the attacker busy.
  for (const v of actors) {
    if (v.hostile || v.rescuer || !eligible(v) || v.age < 0.42 || v.assistedUntil > v.t) continue
    let best = null,
      score = 6
    const mid = chest(v)
    for (const n of actors) {
      if (n.life.help || !n.life.canHelp || n.life.aidWait) continue
      const d = range(n.root.position, mid) - (n.friendly ? 0.8 : 0)
      if (d < score) {
        score = d
        best = n
      }
    }
    if (!best) continue
    best.life.help = { victim: v, age: 0 }
    v.rescuer = best
  }
  for (const n of actors)
    if (n.life.help) {
      n.enemy = null
      help(n, dt)
    }
  for (const n of actors) {
    const l = n.life
    if (!l.free || n.intent || l.chatWait || n.t < 1 || l.pair) continue
    let partner,
      dist = 4.8
    for (const m of actors) {
      if (
        m === n ||
        !m.life.free ||
        m.intent ||
        m.life.chatWait ||
        m.life.pair ||
        m.t < 1 ||
        !!n.hostile !== !!m.hostile
      )
        continue
      const d = range(n.root.position, m.root.position)
      if (d < dist) {
        dist = d
        partner = m
      }
    }
    if (partner)
      l.pair = partner.life.pair = {
        people: [n, partner],
        age: 0,
        clock: 0,
        seed: (n.id + partner.id + l.turn++) % 5,
      }
  }
  for (const n of actors) {
    const pair = n.life.pair
    if (pair && pair.people[0] === n) talk(pair, dt)
  }
  for (const n of actors) if (n.life.free && !n.intent && !n.life.pair) wander(n, dt)
}
