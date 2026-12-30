import { Vector3, Quaternion } from 'three'
import { ground, bounds } from './room.js'

const identity = new Quaternion()
const clearance = 0.004

// Project the desired motion onto the contact planes before moving the camera.
// An object rolling into the player can block entry but never forces a camera jump.
export class PlayerMotion {
  constructor(R, props, supports) {
    this.objects = [...props, ...supports]
    this.standing = new R.Cylinder(0.82, 0.247)
    this.ducking = new R.Cylinder(0.545, 0.247)
    this.crawling = new R.Cylinder(0.16, 0.247)
    this.bob = 0
    this.clock = 0
  }
  // Use the player's actual altitude while flying or landing. Sweep
  // vertically against props so descending onto a crate stops at its top.
  altitude(camera, base, dy, actors, held) {
    const floor = ground(camera.x, camera.z)
    if (dy < 0) {
      const shape = this.standing
      const center = new Vector3(camera.x, base + shape.halfHeight + clearance, camera.z)
      for (const item of this.objects) {
        if (item === held) continue
        const hit = item.col.contactShape(shape, center, identity, clearance - dy)
        if (hit && hit.normal1.y > 0.05)
          dy = Math.max(dy, Math.min(0, (clearance - hit.distance) / hit.normal1.y))
      }
      for (const actor of actors) {
        if (actor.phase === 'fall') continue
        const p = actor.root.position
        if (base >= p.y + 1.79 && Math.hypot(camera.x - p.x, camera.z - p.z) < 0.47)
          dy = Math.max(dy, p.y + 1.8 - base)
      }
    }
    return Math.max(floor, Math.min(4.72, base + dy))
  }
  step(camera, velocity, actors, held, duck, dt, low = false, altitude = null) {
    const move = velocity.clone().setY(0).multiplyScalar(dt)
    if (move.lengthSq() < 1e-12) {
      this.bob = 0
      return camera.clone()
    }
    const base = altitude ?? ground(camera.x, camera.z)
    const shape = low ? this.crawling : duck ? this.ducking : this.standing
    const center = new Vector3(camera.x, base + shape.halfHeight + 0.004, camera.z)
    const planes = []
    const reach = move.length() + clearance
    for (const item of this.objects) {
      if (item === held) continue
      const contact = item.col.contactShape(shape, center, identity, reach)
      if (!contact) continue
      const normal = new Vector3().copy(contact.normal1).setY(0)
      const length = normal.length()
      if (length > 0.06)
        planes.push({
          normal: normal.divideScalar(length),
          gap: Math.max(0, contact.distance - clearance) / length,
        })
    }
    for (const actor of actors) {
      if (actor.phase === 'fall' || base >= actor.root.position.y + 1.79) continue
      const normal = camera.clone().sub(actor.root.position).setY(0)
      const gap = normal.length() - 0.47
      if (gap < reach) planes.push({ normal: normal.normalize(), gap: Math.max(0, gap) })
    }
    // Several obstacles may share a corner. Only shorten inward motion, never
    // push out along competing normals when the stick is at rest.
    for (let i = 0; i < 4; i++) {
      let blocked = false
      for (const { normal, gap } of planes) {
        const inward = -move.dot(normal)
        if (inward <= gap) continue
        move.addScaledVector(normal, inward - gap)
        blocked = true
      }
      if (!blocked) break
    }
    const [l, h, b, f] = bounds
    const next = camera.clone().add(move)
    next.x = Math.max(l + 0.34, Math.min(h - 0.34, next.x))
    next.z = Math.max(b + 0.4, Math.min(f - 0.34, next.z))
    if (ground(next.x, next.z) - base > 0.25) next.x = camera.x
    if (
      next.z < -0.76 &&
      next.z > -5.8 &&
      [2.67, 5.53].some((x) => Math.abs(next.x - x) < 0.18) &&
      base < ground(4, next.z) + 0.92
    ) {
      if (camera.z >= -0.76) next.z = camera.z
      else next.x = camera.x
    }
    const distance = next.distanceTo(camera)
    this.clock += distance * 4
    this.bob = altitude == null ? (Math.sin(this.clock) * 0.012 * distance) / dt : 0
    return next
  }
}
