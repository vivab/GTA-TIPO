import { Vector3 as V } from 'three'
import { Trauma } from './impact.js'
import { assess, freshState, recoverState } from './health.js'
import { ground } from './room.js'

// A hit on the first-person player produces recoil through the normal
// collision controller. Never write directly to the camera transform.
export class PlayerTarget {
  constructor(position) {
    this.position = position
    this.enabled = false
    this.immortal = false
    this.flying = false
    this.flash = 0
    this.recoil = new V()
    this.hits = 0
    this.trauma = new Trauma()
    this.state = freshState()
    this.health = assess(this.trauma)
    this.duration = this.remaining = this.recovering = this.bonus = this.rise = 0
    this.roll = 1
    this.prone = false
    this.clock = 0
  }
  get down() {
    return this.trauma.down
  }
  get available() {
    return this.enabled && !this.health.dead && !this.trauma.sleep && !this.rise
  }
  get progress() {
    return this.duration ? 1 - this.remaining / this.duration : 0
  }
  aim(high) {
    const p = this.position.clone()
    p.y += high ? 0.04 : this.prone || this.down ? -0.055 : -0.23
    return p
  }
  strike({ zone = 'chest' }, dir, power) {
    if (this.immortal || !this.available || this.trauma.wait > 0) return
    this.hits++
    this.flash = Math.min(1, 0.42 + power * 0.54)
    this.recoil.addScaledVector(dir.clone().setY(0).normalize(), 1 + 1.55 * power).clampLength(0, 3.8)
    const previous = this.down
    const high = zone === 'forehead'
    this.trauma.record(
      {
        zone: zone.replace(/_[lr]$/, ''),
        key: zone,
        point: new V(),
        normal: new V(0, 0, 1),
        surface: high ? 'Skin' : 'Sport',
      },
      power,
      this.state,
    )
    const skull = this.health.fractures.has('skull')
    this.health = assess(this.trauma)
    if (!skull && this.health.fractures.has('skull')) {
      this.trauma.down = 'ko'
      this.trauma.sleep = 12
      this.state.consciousness = 0
    }
    if (this.health.dead) {
      this.trauma.down = 'dead'
      this.trauma.sleep = Infinity
    } else if (!this.down && this.health.sit) this.trauma.down = 'kd'
    if (this.down && this.down !== previous) {
      this.prone = false
      this.roll = dir.x < 0 ? -1 : 1
      const extra = this.state.pain * 0.85 + this.health.total * 0.041
      this.duration = this.remaining =
        (this.down === 'ko' ? this.trauma.sleep : 2.1 + this.state.fatigue) + extra
      this.bonus = 0
      if (this.down === 'ko') this.trauma.sleep = this.duration
    }
    this.onHit?.(power)
  }
  hurry() {
    if (!this.down || this.health.dead) return
    // Repeated taps help but cannot bypass the fall or wake instantly.
    const delta = Math.min(0.225, this.duration * 0.54 - this.bonus, this.remaining)
    this.bonus += delta
    this.remaining -= delta
    if (this.down === 'ko') this.trauma.sleep = this.remaining
  }
  step(dt) {
    this.clock += dt
    this.flash = Math.max(0, this.flash - dt * 2.7)
    this.recoil.multiplyScalar(Math.exp(-dt * 9))
    if (this.health.dead) return
    this.trauma.tick(dt)
    this.rise = Math.max(0, this.rise - dt)
    this.recovering = Math.max(0, this.recovering - dt)
    recoverState(this.state, this.trauma, dt, this.recovering)
    if (this.down) {
      this.remaining = Math.max(0, this.remaining - dt)
      if (this.remaining <= 0) {
        if (this.down === 'ko') {
          this.recovering = 11
          this.trauma.shock *= 0.25
        }
        this.trauma.down = null
        this.rise = 0.88
        this.state.balance = 0.88
      }
    } else {
      this.state.balance = Math.min(1, this.state.balance + dt * 0.38 * this.state.strength)
      this.state.stamina = Math.min(1, this.state.stamina + dt * 0.08)
    }
  }
}

const proneParts = ['pelvis', 'spine_03', 'head', 'calf_l', 'calf_r']
// Sample the simulated pose, not the animation root which stays behind during falls.
export function planCrowd(actors, player) {
  const paths = actors.map((n) => {
    const down = ['fall', 'rise', 'sit'].includes(n.phase)
    const points = down
      ? proneParts
          .filter((name) => !n.sections?.loose.has(name))
          .map((name) => n.b[name].getWorldPosition(new V()))
      : [n.root.position.clone()]
    return { n, points, down }
  })
  for (const { n, points, down } of paths) {
    n.spaceBlocked = false
    const planes = (n.neighbours = [])
    for (const other of paths) {
      if (n === other.n) continue
      if (down) {
        if (
          !other.down &&
          points
            .slice(0, 2)
            .some(
              (p) =>
                Math.abs(p.y - other.points[0].y) < 1.4 &&
                Math.hypot(p.x - other.points[0].x, p.z - other.points[0].z) < 0.5,
            )
        )
          n.spaceBlocked = true
        continue
      }
      for (const [i, p] of other.points.entries()) {
        if (Math.abs(p.y - n.root.position.y) > 1.65) continue
        const safe = other.down ? (i < 3 ? 0.56 : 0.4) : 0.57
        constrain(n, p, safe, other.n.id)
      }
    }
    if (!down && player?.enabled && Math.abs(player.position.y - n.root.position.y) < 2)
      constrain(n, player.position, 0.57, 0)
    function constrain(n, p, safe, id) {
      const offset = n.root.position.clone().sub(p).setY(0)
      const dist = offset.length()
      if (dist > safe + 0.38) return
      const normal = dist > 0.001 ? offset.divideScalar(dist) : new V((n.id || 1) > id ? 1 : -1, 0, 0)
      planes.push({ normal, dist, safe })
    }
  }
}

export function steerCrowd(n, goal) {
  if (!n.neighbours?.length || (n.phase !== 'idle' && n.phase !== 'stumble')) return
  for (const { normal, dist, safe } of n.neighbours) {
    const speed = goal.dot(normal)
    const limit = Math.min(0.95, (safe - dist) * 4.7)
    if (speed >= limit) continue
    goal.addScaledVector(normal, limit - speed)
    // Pick a side consistently when the direct path to an opponent is blocked.
    if (n.enemy && speed < -0.7 && dist < safe + 0.18)
      goal.addScaledVector(new V(normal.z, 0, -normal.x), 0.54)
  }
  goal.clampLength(0, 1.56)
}

// A ragdoll can balance upright on both knees when its arms brace. Release
// this static equilibrium with a small tipping couple, without teleportation.
export function settleKneel(n, dt) {
  if (n.grabbed || n.grip.current || n.age < 0.95 || n.settleTime < 0.15) return
  const pelvis = n.body.parts[0].body,
    chest = n.body.parts[3].body
  const hip = pelvis.worldCom(),
    mid = chest.worldCom()
  const floor = ground(hip.x, hip.z)
  if (hip.y - floor < 0.27 || mid.y - floor < 0.51) return
  const side = new V(1, 0, 0).transformDirection(n.b.pelvis.matrixWorld).setY(0).normalize()
  const sign = (n.id || 1) % 2 ? 1 : -1
  const impulse = side.multiplyScalar(sign * dt * 105)
  chest.applyImpulse(impulse, true)
  pelvis.applyImpulse(
    impulse
      .clone()
      .multiplyScalar(-0.5)
      .setY(-dt * 90),
    true,
  )
}
