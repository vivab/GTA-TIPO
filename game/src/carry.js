import { Vector3 as V } from 'three'
import { propNames } from './contacts.js'

// Keep the line of sight clear, and converge on the first body seen by
// the camera. The object still travels through the physics world.
export class Carry {
  constructor(camera, world, R, message) {
    Object.assign(this, { camera, world, R, message })
    this.held = null
  }
  grab(prop) {
    if (this.held) {
      this.held.held = false
      this.held.swing = 0
      this.held = null
      return
    }
    if (!prop?.size) {
      this.message('Наведите прицел на предмет')
      return
    }
    this.held = prop
    prop.held = true
    prop.swing = 0
    this.timer = 0
    this.message(propNames[prop.type] + ' · кулак — удар, ладонь — бросок')
  }
  aim(speed, direction = this.camera.getWorldDirection(new V())) {
    const p = this.held
    const ray = new this.R.Ray(this.camera.position, direction)
    const first = this.world.castRay(ray, 7, true, undefined, undefined, p.col)
    const target = this.camera.position.clone().addScaledVector(direction, first?.timeOfImpact ?? 4)
    const offset = target.sub(p.body.translation())
    const time = Math.min(0.65, offset.length() / speed)
    offset.y += 0.5 * 9.81 * time * time
    return offset.normalize().multiplyScalar(speed)
  }
  swing(charge, direction) {
    if (this.timer > 0) return
    const prop = this.held
    const speed = 5.25 + 3.55 * charge
    // Give both taps and charged swings about one metre of travel.
    prop.swing = 1.04 / speed
    this.timer = 0.49
    prop.body.setLinvel(this.aim(speed, direction), true)
    if (prop.type === 'rod') prop.body.setAngvel(new V(0, 7, 0), true)
  }
  launch(speed) {
    const p = this.held
    const v = this.aim(speed)
    this.grab(null)
    p.body.setLinvel(v, true)
    if (p.type === 'rod') p.body.setAngvel(new V(3, 5, 0), true)
  }
  update(dt) {
    const p = this.held
    if (!p) return
    this.timer = Math.max(0, this.timer - dt)
    if (p.swing > 0) {
      p.swing = Math.max(0, p.swing - dt)
      return
    }
    const off = new V(0.25 + p.size * 0.65, -0.18 - p.size * 0.31, -0.82 - p.size * 0.45)
    const delta = off
      .applyQuaternion(this.camera.quaternion)
      .add(this.camera.position)
      .sub(p.body.translation())
    p.body.setLinvel(delta.multiplyScalar(12).clampLength(0, 9), true)
    p.body.setAngvel(new V(), true)
  }
}
