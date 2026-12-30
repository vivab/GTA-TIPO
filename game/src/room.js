import * as T from 'three'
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
export const bounds = [-20, 20, -20, 20]
export const ground = () => 0

// Seeded tiles keep terrain detail stable between resets.
function randomSource() {
  let seed = 127
  return () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
function turf() {
  const rand = randomSource()
  const map = texture(1024, 1024, (c) => {
    c.fillStyle = '#596735'
    c.fillRect(0, 0, 1024, 1024)
    const palette = [
      '#394322',
      '#485224',
      '#74843c',
      '#7d8f48',
      '#a3a457',
      '#6f8034',
      '#374824',
      '#93a052',
    ]
    for (let i = 0; i < 165000; i++) {
      const x = rand() * 1024,
        y = rand() * 1024,
        l = 4 + rand() * 12
      c.strokeStyle = palette[Math.floor(rand() * palette.length)]
      c.lineWidth = 0.6 + rand() * 2.2
      c.beginPath()
      c.moveTo(x, y)
      c.lineTo(x + l * (rand() - 0.5), y + l * (rand() - 0.5))
      c.stroke()
    }
  })
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.repeat.set(50, 50)
  map.anisotropy = 4
  return map
}
function sky(scene) {
  const dome = new T.Mesh(
    new T.SphereGeometry(130, 36, 22),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 dir;
 void main(){dir=position;gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);}`,
      fragmentShader: `varying vec3 dir;
 float hash(vec2 p){vec3 a=fract(vec3(p.xyx)*.1031);a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}
 float noise(vec2 p){vec2 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+1.),u.x),u.y);}
 void main(){
 vec3 d=normalize(dir);float y=max(.0,d.y);
 vec3 col=mix(vec3(.79,.88,.92),vec3(.09,.32,.67),pow(smoothstep(.0,.68,y),.39));
 vec2 p=d.xz*2.7/(.09+y);
 float n=.5*noise(p)+.25*noise(p*2.2)+.14*noise(p*4.6)+.075*noise(p*9.3)+.035*noise(p*18.);
 col=mix(col,vec3(1.34,1.37,1.39),smoothstep(.48,.73,n)*smoothstep(.02,.17,y));
 float sun=max(0.,dot(d,normalize(vec3(-6.,9.,4.))));
 gl_FragColor=vec4(col+vec3(1.,.86,.6)*(pow(sun,40.)*.62+pow(sun,950.)*4.),1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 }`,
    }),
  )
  dome.frustumCulled = false
  dome.renderOrder = -2
  scene.add(dome)
}
// Tapered grass tufts in a camera-centred patch. Wrap whole tufts outside
// the fade radius so the roots never slide as the player walks.
function blades(scene) {
  const rand = randomSource(),
    positions = [],
    colors = [],
    roots = []
  for (let i = 0; i < 24000; i++) {
    const x = rand() * 16,
      z = rand() * 16,
      h = 0.018 + 0.073 * rand() ** 2
    for (let j = 0; j < 3; j++) {
      const a = rand() * 6.28,
        dx = Math.sin(a),
        dz = Math.cos(a),
        w = 0.002 + 0.005 * rand(),
        l = h * (0.5 + 0.65 * rand())
      const color = new T.Color().lerpColors(new T.Color(0x648331), new T.Color(0xd4c477), rand() ** 2)
      positions.push(dx * w, 0, dz * w, -dx * w, 0, -dz * w, -dz * l * 0.48, l, dx * l * 0.48)
      const dark = color.clone().multiplyScalar(0.22)
      colors.push(...dark, ...dark, ...color)
      roots.push(x, z, x, z, x, z)
    }
  }
  const geo = new T.BufferGeometry()
  for (const [name, arr, size] of [
    ['position', positions, 3],
    ['color', colors, 3],
    ['rootXZ', roots, 2],
  ])
    geo.setAttribute(name, new T.Float32BufferAttribute(arr, size))
  const mat = new T.MeshLambertMaterial({ side: T.DoubleSide, vertexColors: true })
  geo.computeVertexNormals()
  mat.onBeforeCompile = (s) => {
    s.vertexShader =
      'attribute vec2 rootXZ;\n' +
      s.vertexShader
        .replace(
          '#include <begin_vertex>',
          `
  vec2 rel=mod(rootXZ-cameraPosition.xz+8.,16.)-8.;
  vec3 transformed=position*(1.-smoothstep(4.,8.,length(rel)));
  transformed.xz+=cameraPosition.xz+rel;`,
        )
        .replace(
          '#include <defaultnormal_vertex>',
          '#include <defaultnormal_vertex>\ntransformedNormal=normalMatrix*vec3(0.,1.,0.);',
        )
  }
  const m = new T.Mesh(geo, mat)
  m.frustumCulled = false
  m.receiveShadow = true
  scene.add(m)
  return m
}
export function makeRoom(scene, world, R) {
  sky(scene)
  const map = turf()
  const mat = new T.MeshStandardMaterial({ map, roughness: 1, bumpMap: map, bumpScale: 0.009 })
  mat.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace(
      '#include <map_fragment>',
      `
  #include <map_fragment>
  vec2 q=vMapUv;
  float large=sin(q.x*.62+sin(q.y*.86))+cos(q.y*1.14+sin(q.x*.57));
  float tuftNoise=sin(q.x*4.6+cos(q.y*6.))+sin(q.y*3.+q.x*1.7);
  diffuseColor.rgb*=vec3(.89,1.,.91)*(.96+.12*large+.07*tuftNoise);
  diffuseColor.rgb+=vec3(.012,.006,0.)*tuftNoise;`,
    )
  }
  const field = new T.Mesh(new T.PlaneGeometry(200, 200), mat)
  field.rotation.x = -Math.PI / 2
  field.receiveShadow = true
  scene.add(field)
  world.createCollider(R.ColliderDesc.cuboid(100, 0.1, 100).setTranslation(0, -0.1, 0).setFriction(0.84))
  const grass = blades(scene)
  const sun = new T.DirectionalLight(0xffefd7, 2.38)
  sun.castShadow = true
  Object.assign(sun.shadow.camera, { left: -10, right: 10, bottom: -10, top: 10, near: 0.1, far: 40 })
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.normalBias = 0.009
  sun.shadow.bias = -0.00015
  scene.add(sun, sun.target, new T.HemisphereLight(0xe4efff, 0xb7ac82, 1.56))
  return { props: [], supports: [], sun, grass }
}
