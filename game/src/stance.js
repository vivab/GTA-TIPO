import { MathUtils } from 'three'
import { ground } from './room.js'
const { damp, smoothstep } = MathUtils
export class Stance {
  constructor() {
    this.weight = this.dip = this.slip = this.lift = this.load = this.side = 0
    this.beat = this.timer = this.hop = this.dodge = 0
    this.lead = 1
  }
  update(n, dt) {
    const { state: s, root: r, enemy } = n
    const id = n.id || 1
    this.lead = id % 3 === 0 ? -1 : 1
    const range = enemy ? Math.hypot(enemy.x - r.position.x, enemy.z - r.position.z) : Infinity
    const engaged = range < 2.1 && n.phase === 'idle'
    const ready = engaged && s.balance > 0.52 && s.stamina > 0.22 && n.health.left + n.health.right < 5
    this.weight = damp(this.weight, engaged ? 1 : 0, 7, dt)
    this.beat += dt * (4.7 + id * 0.17 + 1.1 * s.aggression - 0.8 * s.fatigue)
    const rhythm = Math.sin(this.beat) + 0.36 * Math.sin(1.7 * this.beat + id)
    const press = !!n.target?.swingTime && n.target.swingTime > n.target.swingLength * 0.48
    this.timer -= dt
    this.dodge = Math.max(0, this.dodge - dt)
    this.hop = Math.max(0, this.hop - dt)
    if (ready && this.timer <= 0 && !n.swingTime && range < 1.6 && enemy.y - r.position.y > 0.8) {
      if (press || (range < 1.15 && this.beat > 5)) {
        this.side = Math.sin(this.beat + id) > 0 ? 1 : -1
        this.dodge = 0.46
        this.timer = 1.1 + 0.4 * Math.cos(this.beat)
      }
    }
    // A short spring step between exchanges on level ground.
    const flat = Object.values(n.plants).every(
      (foot) => Math.abs(foot.point.y - 0.09 - ground(r.position.x, r.position.z)) < 0.035,
    )
    const approach = !n.target?.target && range > 1.31 && range < 1.75 && n.gaitVelocity.length() > 0.3
    const resetStep = n.cool > 0.42 && n.combo > 0 && n.combo % 5 === 0 && range < 1.6
    if (
      ready &&
      flat &&
      !this.hop &&
      !this.dodge &&
      !n.swingTime &&
      n.combo !== this.lastHop &&
      enemy.y - r.position.y > 0.8 &&
      (approach || resetStep)
    ) {
      this.lastHop = n.combo
      this.hop = 0.5
      this.side = this.side ? -this.side : this.lead
      this.timer = 1.8
      s.stamina = Math.max(0, s.stamina - 0.045)
    }
    const age = 0.5 - this.hop
    const flight = Math.max(0, age - 0.105)
    this.lift = Math.max(0, flight * (1.17 - 4.905 * flight))
    this.load =
      0.044 *
      (Math.max(0, 1 - Math.abs(age - 0.073) / 0.073) + Math.max(0, 1 - Math.abs(age - 0.406) / 0.09))
    const slip = Math.sin((this.dodge / 0.46) * Math.PI)
    this.slip = damp(this.slip, this.weight * (0.025 * rhythm + 0.068 * this.side * slip), 16, dt)
    this.dip = damp(
      this.dip,
      this.weight * (0.065 + 0.017 * rhythm + 0.08 * slip + 0.036 * s.fatigue),
      17,
      dt,
    )
  }
}
