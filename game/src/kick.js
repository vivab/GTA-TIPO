import * as T from 'three'
import { pick } from './impact.js'
const V = T.Vector3,
  { smoothstep, clamp } = T.MathUtils

// Reuse the player's trouser leg and shoe from the neutral GLB. Keep
// their UVs and vertex normals, but no second skeleton in the view.
function boot(rig) {
  const group = new T.Group()
  for (const name of ['Sport', 'Shoes']) {
    const mesh = rig.getObjectByName(name)
    const source = mesh.geometry
    const p = source.attributes.position
    const indices = []
    for (let i = 0; i < source.index.count; i += 3) {
      const a = source.index.getX(i)
      if (p.getX(a) > 0 || p.getY(a) > 0.58) continue
      indices.push(a, source.index.getX(i + 1), source.index.getX(i + 2))
    }
    const geo = new T.BufferGeometry()
    for (const key of ['position', 'normal', 'uv']) geo.setAttribute(key, source.attributes[key])
    geo.setIndex(indices)
    const leg = new T.Mesh(geo, new T.MeshStandardMaterial({ map: mesh.material.map, roughness: 0.82 }))
    leg.position.set(0.16, -0.092, -0.002)
    group.add(leg)
  }
  group.visible = false
  return group
}

export function playerKick(model, camera) {
  const leg = boot(model)
  camera.add(leg)
  let age = 1,
    axis
  return {
    get active() {
      return age < 0.64
    },
    reset() {
      age = 1
      leg.visible = false
    },
    start(player) {
      if (this.active || player.state.stamina < 0.115 || player.health.legs._r || player.health.legs._l)
        return false
      age = 0
      axis = camera.getWorldDirection(new V())
      player.state.stamina -= 0.115
      return true
    },
    tick(dt, actors, player, time, message) {
      if (!this.active) return
      age += dt
      if (!this.active || player.down || player.flying || player.prone) return this.reset()
      const rise = smoothstep(age, 0, 0.24) * (1 - smoothstep(age, 0.34, 0.64))
      const extend = smoothstep(age, 0.13, 0.29) * (1 - smoothstep(age, 0.32, 0.5))
      const zoom = 1 / camera.zoom
      leg.visible = true
      leg.scale.setScalar(0.86 * zoom)
      leg.position.set(
        0.21 - 0.15 * rise,
        (-0.66 + 0.23 * rise + 0.24 * extend) * zoom,
        -0.29 - 0.53 * extend,
      )
      leg.position.x *= zoom
      leg.rotation.set(-2.42 + 0.18 * rise + 0.22 * extend, Math.PI - 0.17, -0.05 * rise, 'YXZ')
      if (age < 0.29 || age - dt >= 0.29) return
      // Cast from hip height at extension. Looking down lowers the kick.
      const origin = camera.position.clone()
      origin.y -= 0.53
      const dir = axis.clone().setY(0).normalize()
      dir.y = clamp(0.05 + Math.min(0, axis.y + 0.39) * 1.95, -1.2, 0.12)
      dir.normalize()
      let who, hit
      for (const n of actors) {
        if (n.bounds.distanceToPoint(origin) > 1.24) continue
        const h = pick(n.root, origin, dir, hit?.distance ?? 1.24)
        if (h) {
          who = n
          hit = h
        }
      }
      if (!hit) return message('Промах')
      hit.weapon = 'kick'
      const paused = time.frozen
      const strength = player.state.strength
      if (paused) message('Удар после запуска времени')
      time.affect(who, () => {
        if (paused) who.trauma.wait = 0
        who.strike(hit, dir, strength)
      })
      return who
    },
  }
}

// Chamber, extend, retract, plant. The IK and the hit test share one
// clock, but the latter samples the simulated foot, not the desired pose.
export function kickPose(n) {
  if (!n.kick || n.phase !== 'idle') return
  const t = 1 - n.swingTime / n.swingLength
  const lift = smoothstep(t, 0.04, 0.32) * (1 - smoothstep(t, 0.67, 1))
  const extend = smoothstep(t, 0.25, 0.49) * (1 - smoothstep(t, 0.55, 0.78))
  const side = n.kick.side === '_r' ? -1 : 1
  n.b.pelvis.position.x -= side * 0.083 * lift
  n.b.spine_01.rotation.x -= 0.155 * lift
  n.b.spine_02.rotation.z += side * 0.12 * lift
  const ankle = new V(side * (0.15 - 0.105 * extend), 0.48 + 0.38 * extend, 0.19 + 0.56 * extend)
  return { side, ankle: n.root.localToWorld(ankle), lift, extend }
}
export function tryKick(n, target, player, dt, range, low) {
  if (!n.kick) {
    if (
      n.swingTime ||
      n.cool > 0 ||
      n.stance.hop > 0 ||
      low ||
      target.trauma.sleep ||
      n.combo < 1 ||
      (n.combo + (n.id || 1)) % 3 ||
      range < 0.57 ||
      range > 1.02 ||
      n.state.balance < 0.65 ||
      n.state.stamina < 0.23 ||
      n.health.legs._l ||
      n.health.legs._r
    )
      return false
    n.kick = { side: n.stance.lead === 1 ? '_r' : '_l' }
    n.swingTime = n.swingLength = 0.79 + 0.1 * n.state.fatigue
    n.cool = 1.36
    n.combo++
    n.state.stamina -= 0.105
  }
  n.swingTime = Math.max(0, n.swingTime - dt)
  if (!n.swingTime) {
    n.kick = null
    return true
  }
  const at = n.swingLength * 0.425
  if (n.swingTime > at || n.swingTime + dt <= at || low || target.trauma.sleep) return true
  const origin = n.b['thigh' + n.kick.side].getWorldPosition(new V())
  const foot = new V().copy(n.armLinks['foot' + n.kick.side].body.worldCom())
  const aim = target === player ? player.aim(false) : target.b.pelvis.getWorldPosition(new V())
  aim.y = origin.y - 0.035
  // A central ray can pass between the legs. Follow the actual ankle path.
  if (target !== player) aim.lerp(foot, 0.65)
  const dir = aim.clone().sub(origin).normalize()
  const hit =
    target === player
      ? { world: aim, distance: aim.distanceTo(origin), zone: 'belly' }
      : pick(target.root, origin, dir, 1.02)
  if (!hit || hit.world.distanceTo(foot) > 0.34) return true
  const blocked = n.body.world.castRay(
    new n.body.R.Ray(origin, dir),
    hit.distance,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    (c) =>
      !n.body.parts.some((p) => p.col.handle === c.handle) &&
      !target.body?.parts.some((p) => p.col.handle === c.handle),
  )
  if (!blocked) {
    hit.weapon = 'kick'
    target.strike(hit, dir, n.state.strength)
  }
  return true
}
