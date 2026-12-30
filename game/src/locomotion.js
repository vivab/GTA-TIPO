import { MathUtils, Vector3 } from 'three'
const { clamp, damp, smoothstep } = MathUtils

// Navigation provides destinations and interest points, never a skeleton
// transform. Body motion and the feet remain under the same physics controller.
export class Locomotion {
  constructor() {
    this.mix = this.quick = this.forward = this.bend = this.talk = this.speak = 0
    this.bob = this.swing = this.transfer = this.nod = 0
    this.velocity = new Vector3()
    this.hands = {}
  }

  update(n, dt) {
    const intent = n.phase === 'idle' && !n.enemy ? n.intent : null
    this.intent = intent
    this.velocity.setScalar(0)
    this.focus = null
    const talking = intent?.kind === 'talk'
    const pulling = intent?.kind === 'drag'
    const helping = pulling || intent?.kind === 'rescue'
    const seed = n.id || 0
    const origin = n.root.position
    // Close-range combat uses a staggered stance and smaller, lateral steps.
    const pursuit =
      n.enemy && n.phase === 'idle'
        ? smoothstep(Math.hypot(n.enemy.x - origin.x, n.enemy.z - origin.z), 2.1, 3.2)
        : 0
    this.mix = damp(this.mix, intent ? 1 : pursuit, 9, dt)
    this.talk = damp(this.talk, talking ? 1 : 0, 6, dt)
    this.speak = damp(this.speak, talking && intent.speaking ? 1 : 0, 10, dt)
    const beat = n.t * 5 + seed * 1.75
    this.nod =
      (this.talk - this.speak) * 0.075 * Math.max(0, Math.sin(beat * 0.49)) * Math.sin(beat * 1.7) +
      this.speak * 0.047 * Math.sin(beat)
    if (intent?.goal) this.velocity.subVectors(intent.goal, origin).setY(0)
    const distance = this.velocity.length()
    const near = helping ? (pulling ? 1 : 1 - smoothstep(distance, 0.18, 1.02)) : 0
    this.bend = damp(this.bend, near, 8, dt)
    if (!intent) return

    if (intent.look && (talking || pulling || near > 0.35 || distance < 0.12)) this.focus = intent.look
    else if (distance > 0.05) {
      this.focus = this.velocity.clone().setLength(3).add(origin)
      this.focus.y += 1.56 + 0.037 * Math.sin(beat * 0.67)
    } else this.focus = intent.look
    if (distance < 0.035) {
      this.velocity.setScalar(0)
      return
    }
    const turn = Math.atan2(this.velocity.x, this.velocity.z) - n.root.rotation.y
    // First turn the shoulders, then commit the weight to the new direction.
    // A rescuer pulling backwards must keep facing the other person.
    const facing =
      pulling || (talking && distance < 0.52) ? 1 : 0.12 + 0.88 * smoothstep(Math.cos(turn), -0.4, 0.87)
    const limit = 3.08 * (0.65 + n.state.stamina * 0.35)
    const speed = clamp(intent.speed ?? 1.15, 0, Math.min(limit, distance * 3.5))
    this.velocity.multiplyScalar((facing * speed) / distance)
  }

  // Derive side-to-side transfer and opposing arm swing from the planted
  // ankles. This also handles stopping mid-stride or stepping backwards.
  sample(n, dt) {
    const { gaitVelocity: v, root, stride, plants } = n
    const c = Math.cos(root.rotation.y),
      s = Math.sin(root.rotation.y)
    const speed = v.length()
    this.quick = damp(this.quick, this.mix * smoothstep(speed, 1.45, 2.67), 9, dt)
    this.forward = clamp(v.x * s + v.z * c, -1, 1)
    if (!plants[1] || !plants[-1]) {
      this.swing = this.transfer = this.bob = 0
      return
    }
    const l = plants[1].point,
      r = plants[-1].point
    const separation = (l.x - r.x) * s + (l.z - r.z) * c
    const weight = n.walk * this.mix
    this.swing = damp(this.swing, clamp(separation * 1.95, -1, 1) * weight, 15, dt)
    const passing = Math.sin(stride)
    this.transfer = -passing * weight
    this.bob = weight * (0.024 * passing * passing - 0.014 - 0.021 * this.quick)
  }

  speech(n) {
    if (this.speak < 0.01 || n.phase !== 'idle' || n.trauma.sleep) return
    const t = n.t + (n.id || 0)
    const aperture = this.speak * Math.max(0, 0.23 + 0.16 * Math.sin(t * 27) + 0.1 * Math.sin(t * 18))
    for (const mesh of n.morph) {
      if (!['Skin', 'Teeth', 'Tongue'].includes(mesh.material.name)) continue
      const f = mesh.morphTargetInfluences
      f[f.length - 1] = Math.max(f[f.length - 1], aperture)
    }
  }

  // Hand locations are measured in world space while pulling. Conversation
  // gestures use the speaker's own shoulder frame, with an alternating lead.
  hand(n, side, k, dt) {
    const h = (this.hands[k] ??= { point: new Vector3(), weight: 0 })
    const grip = this.intent?.hands?.['_' + side]
    let weight = 0
    if (grip) {
      h.point.copy(grip)
      weight = 1
    } else if (this.speak > 0.01) {
      const t = n.t + (n.id || 0) * 2.2
      const beat = Math.sin(4.6 * t + k)
      const emphasis = smoothstep(Math.sin(t * 1.8) * k, -0.55, 0.65)
      weight = this.speak * (0.13 + 0.83 * emphasis)
      h.point.set(
        k * (0.245 + 0.058 * Math.cos(t * 2.7)),
        1.18 + 0.076 * beat,
        0.34 + 0.051 * Math.sin(t * 5.3),
      )
      n.root.localToWorld(h.point)
    }
    h.weight = damp(h.weight, weight, 11, dt)
    return h
  }
}
