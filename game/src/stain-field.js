import * as T from 'three'
import { bounds, ground } from './room.js'

// Overflow splashes are stamped into a fixed room-space mask. Its triangles
// follow the floor and stair treads, so new spots can be added indefinitely.
const size = 1024
const [left, right, back, front] = bounds
let geometry
function surface() {
  if (geometry) return geometry
  const vertices = [],
    uv = []
  function tile(x0, z0, x1, z1, y) {
    for (const [x, z] of [
      [x0, z0],
      [x0, z1],
      [x1, z1],
      [x0, z0],
      [x1, z1],
      [x1, z0],
    ]) {
      vertices.push(x, y + 0.0052, z)
      uv.push((x - left) / (right - left), (z - back) / (front - back))
    }
  }
  tile(left, back, right, front, 0)
  for (let i = 0; i < 12; i++) {
    const z = -0.78 - 0.32 * i
    tile(2.65, i === 11 ? back : z - 0.32, 5.55, z, ground(4, z - 0.15))
  }
  geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.computeVertexNormals()
  return geometry
}
export class StainField {
  constructor(scene) {
    this.pixels = new Uint8Array(size * size * 2)
    const mask = (this.mask = new T.DataTexture(this.pixels, size, size, T.RGFormat))
    mask.magFilter = mask.minFilter = T.LinearFilter
    mask.needsUpdate = true
    this.mesh = new T.Mesh(
      surface(),
      new T.MeshStandardMaterial({
        alphaMap: mask,
        color: 0x59080c,
        roughness: 0.39,
        transparent: true,
        alphaTest: 0.06,
        depthWrite: false,
      }),
    )
    this.mesh.receiveShadow = true
    scene.add(this.mesh)
    this.reset()
  }
  reset() {
    this.mesh.visible = false
    this.pixels.fill(0)
    this.dirty = false
    this.delay = 0
  }
  stamp(p, r) {
    const x = ((p.x - left) * size) / (right - left),
      z = ((p.z - back) * size) / (front - back)
    const radius = 0.68 + Math.min(3, r * 310)
    for (let j = Math.max(0, Math.floor(z - radius)); j < Math.min(z + radius, size); j++)
      for (let i = Math.max(0, Math.floor(x - radius)); i < Math.min(x + radius, size); i++) {
        const d = Math.hypot(i + 0.5 - x, j + 0.5 - z) / radius
        if (d > 1) continue
        const k = 2 * (j * size + i) + 1
        this.pixels[k] = Math.min(255, this.pixels[k] + (1 - d) * 190)
        this.dirty = true
      }
  }
  tick(dt, opacity) {
    this.delay -= dt
    if (this.dirty && this.delay <= 0) {
      this.mask.needsUpdate = true
      this.mesh.visible = true
      this.dirty = false
      this.delay = 0.3
    }
    this.mesh.material.opacity = opacity
  }
}
