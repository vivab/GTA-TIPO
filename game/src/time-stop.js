// The player continues on fixed steps. Keep contacts in the frozen pose
// until the next world step, without advancing Rapier or any NPC clock.
export class TimeStop {
  frozen = false
  actions = []
  cooldown = 0

  set(on) {
    this.frozen = on
    if (!on) this.cooldown = 0
  }
  affect(target, apply) {
    if (!this.frozen) {
      apply()
      return
    }
    this.actions.push({ target, apply })
  }
  cancel(target) {
    this.actions = this.actions.filter((a) => a.target !== target)
  }
  step(dt) {
    this.cooldown = Math.max(0, this.cooldown - dt)
    if (this.frozen) return
    for (const action of this.actions) action.apply()
    this.actions.length = 0
  }
}
