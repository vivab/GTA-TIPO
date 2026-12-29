import {
  BufferGeometry,
  BufferAttribute,
  Vector3,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  DoubleSide,
  Color,
} from 'three'

// Clip the indexed surface in bind space. Both halves get their own edge
// vertices, including UVs, tangents and face morphs. No triangle or vertex
// may depend on bones across a disconnected joint afterwards.
export function splitSurface(mesh, root, descendants) {
  const geo = mesh.geometry
  const { position, skinWeight, skinIndex } = geo.attributes
  const bones = mesh.skeleton.bones
  const inside = bones.map((b) => descendants.has(b))
  const sideBone = [bones.indexOf(root.parent), bones.indexOf(root)]
  if (sideBone.includes(-1)) return
  const material = mesh.material.name
  const scalar = new Float32Array(position.count)
  let changed = false
  for (let i = 0; i < position.count; i++) {
    let w = 0
    for (let k = i * 4; k < i * 4 + 4; k++) if (inside[skinIndex.array[k]]) w += skinWeight.array[k]
    let level = w
    // Keep the shirt collar on the shoulders and the shoe on its foot.
    if (root.name === 'neck_01') {
      if (material === 'Sport') level = 0
      else if (material === 'Skin' && Math.abs(position.getX(i)) < 0.14)
        level = Math.min(1, Math.max(0, 0.5 + (position.getY(i) - 1.548) * 45))
    }
    if (material === 'Shoes' && root.name.startsWith('foot_'))
      level = Number(Math.sign(position.getX(i)) === (root.name.endsWith('_l') ? 1 : -1))
    scalar[i] = level
    if (level > 0.5 ? w < 0.999999 : w > 0.000001) changed = true
  }
  const rim = [],
    extras = [],
    indices = [],
    tri = geo.index.array
  const interpolate = (a, b, t) =>
    new Vector3()
      .fromBufferAttribute(position, a)
      .lerp(new Vector3().fromBufferAttribute(position, b), t)
  for (let i = 0; i < tri.length; i += 3) {
    const a = tri[i],
      b = tri[i + 1],
      c = tri[i + 2]
    if (scalar[a] > 0.5 === scalar[b] > 0.5 && scalar[b] > 0.5 === scalar[c] > 0.5) {
      indices.push(a, b, c)
      continue
    }
    for (const side of [false, true]) {
      const poly = []
      for (let j = 0; j < 3; j++) {
        const u = tri[i + j],
          v = tri[i + ((j + 1) % 3)]
        const keep = scalar[u] > 0.5
        if (keep === side) poly.push(u)
        if (keep === scalar[v] > 0.5) continue
        const t = (0.5 - scalar[u]) / (scalar[v] - scalar[u])
        poly.push(position.count + extras.length)
        extras.push({ u, v, t, side })
        if (side) rim.push(interpolate(u, v, t))
      }
      indices.push(poly[0], poly[1], poly[2])
      if (poly.length === 4) indices.push(poly[0], poly[2], poly[3])
    }
  }
  if (!changed && !rim.length) return
  function expand(attr) {
    const { itemSize: n, array: src } = attr
    const dst = new src.constructor(src.length + n * extras.length)
    dst.set(src)
    let i = src.length
    for (const { u, v, t } of extras)
      for (let k = 0; k < n; k++) dst[i++] = src[n * u + k] * (1 - t) + src[n * v + k] * t
    const out = new BufferAttribute(dst, n, attr.normalized)
    out.name = attr.name
    return out
  }
  const out = new BufferGeometry()
  out.setIndex(indices)
  for (const [name, attr] of Object.entries(geo.attributes)) out.setAttribute(name, expand(attr))
  out.morphTargetsRelative = geo.morphTargetsRelative
  for (const [name, attrs] of Object.entries(geo.morphAttributes))
    out.morphAttributes[name] = attrs.map(expand)
  const { skinIndex: ids, skinWeight: ws } = out.attributes
  for (let i = 0; i < ids.count; i++) {
    const extra = i >= position.count
    const side = extra ? extras[i - position.count].side : scalar[i] > 0.5
    let sum = 0
    if (!extra) {
      for (let k = i * 4; k < i * 4 + 4; k++) {
        if (inside[ids.array[k]] !== side) ws.array[k] = 0
        sum += ws.array[k]
      }
    }
    if (sum > 1e-6) {
      for (let k = i * 4; k < i * 4 + 4; k++) ws.array[k] /= sum
    } else {
      ids.setXYZW(i, sideBone[+side], 0, 0, 0)
      ws.setXYZW(i, 1, 0, 0, 0)
    }
  }
  return { geometry: out, rim }
}

// The actual intersection segments form the outside ring of each end cap.
// A shallow inset and irregular concentric bands catch moving highlights.
export function closeSection(rim, bone, inverse, center, normal) {
  const vertices = [],
    colors = []
  const rings = [1, 0.89, 0.73, 0.32, 0.21, 0]
  const palette = [0x4c0d10, 0xa43d37, 0x651012, 0x440609, 0x9b564a, 0x490d0e].map((c) => new Color(c))
  let radius = 0
  for (const v of rim) radius += v.distanceTo(center) / rim.length
  function vertex(v, j) {
    const detail = Math.sin(v.x * 420 + v.y * 460 + v.z * 323 + 3 * j)
    const t = rings[j]
    const p = center
      .clone()
      .lerp(v, t)
      .addScaledVector(normal, radius * (1 - t) * (-0.16 + 0.065 * detail * t))
    vertices.push(...p.applyMatrix4(inverse))
    colors.push(...palette[j].clone().multiplyScalar(1 + detail * t * 0.29))
  }
  for (let i = 0; i < rim.length; i += 2) {
    const a = rim[i],
      b = rim[i + 1]
    for (let j = 0; j < rings.length - 1; j++) {
      vertex(a, j)
      vertex(b, j)
      vertex(a, j + 1)
      if (j < rings.length - 2) {
        vertex(b, j)
        vertex(b, j + 1)
        vertex(a, j + 1)
      }
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geo.computeVertexNormals()
  const cap = new Mesh(
    geo,
    new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.36 }),
  )
  cap.receiveShadow = cap.castShadow = true
  bone.add(cap)
  return cap
}
