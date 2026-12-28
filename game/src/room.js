import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const V = T.Vector3,
  amber = 0xffac16
function texture(w, h, paint) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  paint(c.getContext('2d'), w, h)
  const map = new T.CanvasTexture(c)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return map
}
function castStone(floor) {
  const map = texture(1024, 1024, (ctx, w, h) => {
    ctx.fillStyle = floor ? '#adafac' : '#d6d5cf'
    ctx.fillRect(0, 0, w, h)
    let seed = 442
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
    for (let n = 4; n <= 1024; n *= 2) {
      const c = document.createElement('canvas')
      c.width = n
      c.height = n
      const g = c.getContext('2d'),
        d = g.createImageData(n, n)
      for (let i = 0; i < d.data.length; i += 4) {
        d.data.fill(255 * random(), i, i + 3)
        d.data[i + 3] = 255
      }
      g.putImageData(d, 0, 0)
      ctx.globalAlpha = n === 1024 ? 0.18 : 0.055
      ctx.drawImage(c, 0, 0, w, h)
    }
    ctx.globalAlpha = 1
    for (let i = 0; i < 2; i++) {
      ctx.fillStyle = '#24252455'
      ctx.fillRect(0, 0, w, 2)
      ctx.fillStyle = '#ffffff80'
      ctx.fillRect(0, 2, w, 1)
      if (!floor) {
        for (let x = 64; x < w; x += 448)
          for (let y of [62, 962]) {
            ctx.beginPath()
            ctx.arc(x, y, 5, 0, 7)
            ctx.fillStyle = '#5e606090'
            ctx.fill()
            ctx.beginPath()
            ctx.arc(x, y + 2, 3, 0, 7)
            ctx.fillStyle = '#4041428a'
            ctx.fill()
          }
      }
      ctx.translate(w, 0)
      ctx.rotate(Math.PI / 2)
    }
  })
  map.wrapS = map.wrapT = T.RepeatWrapping
  return map
}
export function contact(scene, size) {
  const map = texture(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 1, 64, 64, 64)
    g.addColorStop(0, '#1c130eff')
    g.addColorStop(0.45, '#1c130e88')
    g.addColorStop(1, '#1c130e00')
    c.fillStyle = g
    c.fillRect(0, 0, 128, 128)
  })
  const m = new T.Mesh(
    new T.PlaneGeometry(size, size),
    new T.MeshBasicMaterial({ map, transparent: true, opacity: 0.58, depthWrite: false }),
  )
  m.rotation.x = -Math.PI / 2
  scene.add(m)
  return m
}
export const bounds = [-7, 13, -6.5, 13.5]
export function ground(x, z) {
  return x > 2.65 && x < 5.55 && z < -0.78 ? Math.min(12, Math.ceil((-z - 0.78) / 0.32)) * 0.18 : 0
}
export function makeRoom(scene, world, R) {
  const batching = new Map(),
    props = [],
    supports = []
  function material(color, opts = {}) {
    return new T.MeshStandardMaterial({ color, ...opts })
  }
  const iron = material(0x30363a, { metalness: 0.28 }),
    white = material(0xecebe6),
    yellow = material(amber),
    gray = material(0x858888),
    black = material(0x161b1f)
  const floor = castStone(true),
    wall = castStone(false)
  floor.repeat.set(8, 8)
  wall.repeat.set(8, 4)
  const concrete = material(0xffffff, { map: wall, bumpMap: wall, bumpScale: 0.012 })
  const groundMat = material(0xffffff, { map: floor, bumpMap: floor, bumpScale: 0.009, roughness: 0.72 })
  function fixed(x, y, z, a, b, c) {
    world.createCollider(
      R.ColliderDesc.cuboid(a / 2, b / 2, c / 2)
        .setTranslation(x, y, z)
        .setFriction(0.84),
    )
  }
  function block(mat, x, y, z, a, b, c, collide = false, angle = 0) {
    const g = new T.BoxGeometry(a, b, c)
    if (angle) g.rotateX(angle)
    g.translate(x, y, z)
    if (!batching.has(mat)) batching.set(mat, [])
    batching.get(mat).push(g)
    if (collide) fixed(x, y, z, a, b, c)
  }
  function rail(x, y, z, length, angle = 0) {
    block(yellow, x, y, z, 0.065, 0.065, length, false, angle)
    const col = world.createCollider(
      R.ColliderDesc.cuboid(0.033, 0.033, length * 0.5)
        .setTranslation(x, y, z)
        .setRotation(new T.Quaternion().setFromAxisAngle(new V(1, 0, 0), angle)),
    )
    supports.push({ col, fixed: true })
  }
  function decal(map, x, y, z, w, h, flat = false, lit = true) {
    const mat = new (lit ? T.MeshStandardMaterial : T.MeshBasicMaterial)({
      map,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
    const m = new T.Mesh(new T.PlaneGeometry(w, h), mat)
    m.position.set(x, y, z)
    if (flat) m.rotation.x = -Math.PI / 2
    m.receiveShadow = true
    scene.add(m)
    return m
  }
  block(groundMat, 3, -0.13, 3.5, 20, 0.26, 20, true)
  block(concrete, 3, 3.5, -6.63, 20, 7, 0.26, true)
  block(concrete, 3, 3.5, 13.63, 20, 7, 0.26, true)
  block(concrete, 13.13, 3.5, 3.5, 0.26, 7, 20, true)
  block(gray, -7.12, 0.54, 3.5, 0.24, 1.08, 20, true)
  fixed(-7, 3.5, 3.5, 0.1, 7, 20)
  const glass = new T.MeshBasicMaterial({
    map: texture(32, 256, (c) => {
      const g = c.createLinearGradient(0, 0, 0, 256)
      g.addColorStop(0, '#90bdde')
      g.addColorStop(0.62, '#ebf6ff')
      g.addColorStop(1, '#fff')
      c.fillStyle = g
      c.fillRect(0, 0, 32, 256)
    }),
    toneMapped: false,
  })
  block(glass, -7.2, 4.1, 3.5, 0.06, 6.2, 20)
  for (let i = 0; i <= 16; i++) block(iron, -7, 4, 3.5 - 10 + i * 1.25, 0.18, 6, 0.065)
  for (let y of [1.12, 2.4, 5.3, 6.95]) block(iron, -7, y, 3.5, 0.2, 0.08, 20)
  for (let z = -6.3; z < 14; z += 4.9) block(white, -6.85, 3.5, z, 0.34, 7, 0.43)
  block(white, -6.86, 1.08, 3.5, 0.38, 0.09, 20)
  for (let z of [-6.45, 13.45]) {
    block(iron, 3, 0.12, z, 20, 0.24, 0.1)
    block(yellow, 3, 1.18, z, 20, 0.115, 0.06)
    block(gray, 3, 0.66, z, 20, 0.91, 0.05)
    for (let x of [-6.82, 1.7, 7.8, 12.85]) block(white, x, 3.5, z, 0.38, 7, 0.38)
    block(iron, 3, 5.7, z, 20, 0.18, 0.23)
  }
  // Sun baffles and overhead clerestory
  block(glass, 3, 7.3, 3.5, 20, 0.08, 20)
  for (let x = -7; x < 14; x += 2.5) block(white, x, 6.97, 3.5, 0.18, 0.42, 20)
  for (let z = -6.4; z < 14; z += 2.5) {
    block(iron, 3, 6.62, z, 20, 0.22, 0.15)
    block(iron, 3, 6.49, z, 20, 0.055, 0.34)
  }
  const ao = texture(32, 128, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, '#28201d00')
    g.addColorStop(0.7, '#28201d15')
    g.addColorStop(1, '#28201d99')
    c.fillStyle = g
    c.fillRect(0, 0, w, h)
  })
  decal(ao, 3, 0.78, -6.39, 20, 1.56)
  decal(ao, 3, 0.003, -5.85, 20, 1.3, true).rotation.order = 'YXZ'
  decal(
    texture(1024, 768, (c) => {
      c.fillStyle = '#272e31'
      c.font = 'bold 730px Arial'
      c.fillText('01', 42, 600)
      c.fillStyle = '#32383a'
      c.fillRect(85, 653, 115, 14)
      c.font = 'bold 55px Arial'
      c.fillText('K I N E T I C    /    L A B', 235, 681)
    }),
    -2.82,
    2.61,
    -6.48,
    3.03,
    2.26,
  )
  const ring = texture(2048, 2048, (c) => {
    c.translate(1024, 1024)
    for (let [r, w, dash] of [
      [910, 12, []],
      [939, 3, [22, 10]],
      [581, 6, [81, 30]],
    ]) {
      c.strokeStyle = '#fffffff2'
      c.lineWidth = w
      c.setLineDash(dash)
      c.beginPath()
      c.arc(0, 0, r, 0, 7)
      c.stroke()
    }
    for (let i = 0; i < 80; i++) {
      c.rotate(Math.PI / 40)
      c.fillStyle = i % 10 ? '#ffffffcc' : '#ffb415'
      c.fillRect(-6, 846, i % 10 ? 6 : 20, i % 10 ? 30 : 90)
    }
  })
  decal(ring, 0, 0.002, 0, 4.35, 4.35, true)
  for (let x of [-5.7, 2.24, 5.98, 10]) {
    block(white, x, 0.003, 3.5, 0.055, 0.004, 19)
  }
  for (let i = 0; i < 12; i++) {
    const z = -0.94 - i * 0.32,
      h = (i + 1) * 0.18
    block(gray, 4.1, h / 2, z, 2.9, h, 0.32, true)
    block(iron, 4.1, h - 0.022, z + 0.15, 2.908, 0.045, 0.035)
    if (i === 11 || i === 0) block(yellow, 4.1, h + 0.002, z + 0.105, 2.906, 0.006, 0.09)
  }
  block(gray, 4.1, 1.08, -5.56, 2.9, 2.16, 1.88, true)
  for (let x of [2.67, 5.53]) {
    for (let i of [0, 3, 6, 9, 11, 15]) {
      block(yellow, x, Math.min(12, i + 1) * 0.18 + 0.48, -0.94 - i * 0.32, 0.053, 1, 0.053, true)
    }
    for (let h of [0.48, 0.99]) {
      rail(x, 1.17 + h, -2.7, 4.14, Math.atan(0.18 / 0.32))
      rail(x, 2.16 + h, -5.47, 2.03)
    }
  }
  block(iron, 4.1, 3.5, -6.36, 2.19, 2.7, 0.17)
  for (let s of [-1, 1]) {
    block(gray, 4.1 + s * 0.51, 3.47, -6.25, 1, 2.58, 0.08)
    block(black, 4.1 + s * 0.51, 3.79, -6.2, 0.37, 0.66, 0.03)
    block(iron, 4.1 + s * 0.16, 3.28, -6.16, 0.22, 0.054, 0.06)
  }
  block(iron, 4.1, 5.15, -6.3, 1.95, 0.16, 0.34)
  block(glass, 4.1, 5.14, -6.12, 1.79, 0.084, 0.03)
  // A low handrail by the marked test circle, also reachable during a fall.
  rail(-0.76, 0.94, -1.03, 1.38)
  for (const z of [-1.69, -0.37]) {
    block(yellow, -0.76, 0.46, z, 0.059, 0.92, 0.059, true)
    block(iron, -0.76, 0.065, z, 0.085, 0.13, 0.085)
    block(iron, -0.76, 0.014, z, 0.18, 0.028, 0.18)
  }
  for (let [mat, geos] of batching) {
    const m = new T.Mesh(mergeGeometries(geos), mat)
    m.castShadow = mat !== glass && mat !== groundMat
    m.receiveShadow = mat !== glass
    scene.add(m)
  }
  function prop(x, y, z, ball = false) {
    const mesh = new T.Group()
    function add(geo, mat, x = 0, y = 0, z = 0) {
      const m = new T.Mesh(geo, mat)
      m.position.set(x, y, z)
      m.castShadow = m.receiveShadow = true
      mesh.add(m)
    }
    const size = ball ? 0.168 : 0.37
    if (ball) {
      add(new T.SphereGeometry(size, 32, 20), material(0xf76b22))
      for (let i = 0; i < 3; i++) {
        add(new T.TorusGeometry(size, 0.003, 5, 48), black)
        mesh.children.at(-1).rotation.y = (i * Math.PI) / 3
      }
    } else {
      add(new RoundedBoxGeometry(0.74, 0.74, 0.74, 2, 0.04), material(0x485054))
      add(new T.BoxGeometry(0.744, 0.025, 0.744), yellow, 0, 0.21, 0)
      for (let s of [-1, 1]) {
        add(new RoundedBoxGeometry(0.77, 0.084, 0.77, 1, 0.016), iron, 0, s * 0.29, 0)
        add(new T.BoxGeometry(0.26, 0.078, 0.014), black, 0, 0.09, s * 0.37)
        for (let t of [-1, 1])
          add(new RoundedBoxGeometry(0.085, 0.72, 0.085, 1, 0.01), iron, s * 0.333, 0, t * 0.333)
        add(new T.BoxGeometry(0.018, 0.1, 0.76), yellow, s * 0.265, -0.14, 0)
      }
    }
    // Batch the trim and handles by material within each moving object.
    if (!ball) {
      const parts = new Map()
      for (const m of mesh.children) {
        if (!parts.has(m.material)) parts.set(m.material, [])
        m.updateMatrix()
        const geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry
        parts.get(m.material).push(geo.applyMatrix4(m.matrix))
      }
      mesh.clear()
      for (const [mat, geos] of parts) add(mergeGeometries(geos), mat)
    }
    const body = world.createRigidBody(
      R.RigidBodyDesc.dynamic().setTranslation(x, y, z).setAngularDamping(0.55).setCcdEnabled(true),
    )
    const col = world.createCollider(
      (ball ? R.ColliderDesc.ball(size) : R.ColliderDesc.cuboid(0.38, 0.37, 0.38))
        .setMass(ball ? 1.8 : 12)
        .setFriction(0.65)
        .setRestitution(ball ? 0.62 : 0.08),
      body,
    )
    scene.add(mesh)
    props.push({ mesh, body, col, size, type: ball ? 'ball' : 'box', shadow: contact(scene, size * 4) })
  }
  prop(-2.55, 0.38, -1.7)
  prop(-3.42, 0.38, -1.86)
  prop(-3, 0.38 + 0.75, -1.78)
  prop(2.03, 0.38, -2.65)
  prop(1.06, 0.172, -0.12, true)
  prop(4.5, 0.38, 4)
  const bar = new T.Group()
  const steel = material(0x89959c, { metalness: 0.48, roughness: 0.36 })
  for (const [a, b, r, mat] of [
    [-0.46, 0.46, 0.046, steel],
    [-0.12, 0.12, 0.048, iron],
    [-0.412, -0.355, 0.048, yellow],
    [0.355, 0.412, 0.048, yellow],
    [-0.477, -0.44, 0.05, black],
    [0.44, 0.477, 0.05, black],
  ]) {
    const part = new T.Mesh(new T.CylinderGeometry(r, r, b - a, 16), mat)
    part.position.y = (a + b) * 0.5
    part.castShadow = part.receiveShadow = true
    bar.add(part)
  }
  scene.add(bar)
  const barBody = world.createRigidBody(
    R.RigidBodyDesc.dynamic()
      .setTranslation(-1.06, 0.055, 0.34)
      .setRotation(new T.Quaternion().setFromEuler(new T.Euler(0, -0.55, Math.PI / 2)))
      .setCcdEnabled(true)
      .setAngularDamping(1.3),
  )
  const barCol = world.createCollider(
    R.ColliderDesc.capsule(0.43, 0.05).setMass(3.8).setRestitution(0.17).setFriction(0.87),
    barBody,
  )
  props.push({
    type: 'rod',
    mesh: bar,
    body: barBody,
    col: barCol,
    size: 0.105,
    shadow: contact(scene, 1.33),
  })
  scene.add(new T.HemisphereLight(0xf5f9ff, 0xffe6d3, 1.68))
  const sun = new T.DirectionalLight(0xfff0d7, 3.4)
  sun.position.set(-7.3, 9, 3.22)
  sun.castShadow = true
  Object.assign(sun.shadow.camera, { left: -10, right: 10, bottom: -10, top: 10, near: 0.1, far: 32 })
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.normalBias = 0.012
  sun.shadow.bias = -0.00017
  scene.add(sun)
  const fill = new T.DirectionalLight(0xd8ebff, 0.75)
  fill.position.set(1, 3, 5)
  scene.add(fill)
  return { props, sun, supports }
}
