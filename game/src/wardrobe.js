import * as T from 'three'

// Palette, knit cap / baseball cap and cloth pattern are independent of damage.
const looks = [
  [0x345467, 0x263344, 0xe7dcb9, 0x202c38],
  [0xe2d6be, 0x384335, 0x2d3f43, 0x473b30],
  [0x9a602c, 0x22232c, 0xe3c68a, 0x262731],
  [0x23252e, 0x596377, 0x94a2ad, 0x293143],
  [0x536444, 0x423e38, 0xcac8ae, 0x59553a],
  [0x875653, 0x252629, 0xe8c9a1, 0x49302a],
]
function hat(head, color, cap) {
  const cloth = new T.MeshStandardMaterial({ color, roughness: 0.95, side: T.DoubleSide })
  const group = new T.Group()
  group.position.set(0, 0.079, 0.002)
  group.rotation.x = -0.035
  head.add(group)
  function piece(g, material = cloth) {
    const m = new T.Mesh(g, material)
    m.castShadow = m.receiveShadow = true
    group.add(m)
    return m
  }
  function lathe(profile, rib) {
    const g = new T.LatheGeometry(
      profile.map(([r, y]) => new T.Vector2(r, y)),
      rib ? 192 : 48,
    )
    const p = g.attributes.position
    for (let i = 0; i < p.count; i++) {
      const k = rib ? 1 + 0.012 * Math.sin((Math.floor(i / profile.length) * Math.PI) / 2) : 1
      p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * 1.23 * k)
    }
    g.computeVertexNormals()
    piece(g)
  }
  if (!cap) {
    lathe(
      [
        [0.083, -0.018],
        [0.089, 0.018],
        [0.085, 0.06],
        [0.073, 0.086],
        [0.048, 0.107],
        [0.017, 0.117],
        [0, 0.12],
      ],
      true,
    )
    lathe(
      [
        [0.084, -0.021],
        [0.092, -0.018],
        [0.093, 0.01],
        [0.091, 0.02],
        [0.084, 0.022],
      ],
      true,
    )
  } else {
    lathe([
      [0.084, -0.008],
      [0.088, 0],
      [0.087, 0.041],
      [0.078, 0.063],
      [0.059, 0.08],
      [0.028, 0.093],
      [0, 0.096],
    ])
    const brim = new T.PlaneGeometry(1, 1, 24, 8),
      p = brim.attributes.position
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) * 2,
        t = p.getY(i) + 0.5
      p.setXYZ(i, 0.085 * x, -0.017 * x * x - 0.013 * t, 0.049 + 0.135 * t - 0.05 * x * x * t)
    }
    brim.computeVertexNormals()
    piece(brim)
    piece(new T.SphereGeometry(0.008, 12, 8)).position.y = 0.095
  }
  const tag = piece(
    new T.BoxGeometry(0.029, 0.016, 0.003),
    new T.MeshStandardMaterial({ color: 0xd9cdae }),
  )
  tag.position.set(0, cap ? 0.031 : 0.002, cap ? 0.107 : 0.115)
}
export function dress(rig, index, hostile, friendly) {
  const [top, pants, trim, hatColor] = looks[index % looks.length]
  const outfit = {
    shirt: new T.Color(
      hostile
        ? [0xa12825, 0x79242c, 0xcc4536][index % 3]
        : friendly
          ? [0x207c4e, 0x448748, 0x136b59][index % 3]
          : top,
    ),
    pants: new T.Color(pants),
    trim: new T.Color(trim),
    pattern: index % 4,
  }
  rig.traverse((m) => {
    if (m.isMesh && m.material.name === 'Sport') m.material.userData.outfit = outfit
  })
  if (index % 3 !== 0) hat(rig.getObjectByName('head'), hatColor, index % 3 === 2)
}
export const fabric = `
vec3 bodyP=restPoint;
float lightness=dot(diffuseColor.rgb,vec3(.23,.66,.11));
bool top=bodyP.y>1.038;
float sideX=abs(bodyP.x);
vec3 dye=top?shirt:pants;
if(top){
 if(pattern==1 && abs(bodyP.y-1.304)<.047)dye=trim;
 if(pattern==2 && (bodyP.y>1.416||abs(bodyP.y-1.387)<.006))dye=trim;
 if(pattern==3 && mod(bodyP.y+.014,.049)<.006)dye=mix(shirt,trim,.7);
 if(pattern==0 && sideX>.242 && bodyP.y<1.37)dye=trim;
}else if(pattern!=1 && abs(sideX-(.223-.046*bodyP.y))<.007 && bodyP.y<.925)dye=trim;
diffuseColor.rgb=dye*clamp(lightness*(top?11.:32.),.31,1.58);
`
