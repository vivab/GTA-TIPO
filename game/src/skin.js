import * as T from 'three'
import { maxMarks } from './impact.js'

// Split the original eyelid shape left/right, then give lips, teeth and
// tongue their own displacement field driven by one jaw opening value.
function expressions(mesh) {
  const g = mesh.geometry,
    name = mesh.material.name
  const p = g.attributes.position

  const attributes = (g.morphAttributes.position ??= [])
  if (name === 'Skin' || name === 'Lashes') {
    const left = attributes[0],
      right = left.clone()
    for (let i = 0; i < p.count; i++) (p.getX(i) > 0 ? right : left).setXYZ(i, 0, 0, 0)
    right.name = 'BlinkRight'
    attributes.splice(2, 0, right)
  }
  g.morphTargetsRelative = true
  mesh.updateMorphTargets()
}

let grain
function noise() {
  if (grain) return grain
  const pixels = new Uint8Array(256 * 256 * 4)
  let seed = 23
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    pixels[i] = seed >>> 24
  }
  grain = new T.DataTexture(pixels, 256, 256, T.RGBAFormat)
  grain.wrapS = grain.wrapT = T.RepeatWrapping
  grain.magFilter = T.LinearFilter
  grain.generateMipmaps = true
  grain.minFilter = T.LinearMipMapLinearFilter
  grain.needsUpdate = true
  return grain
}
const vary = 'varying vec3 restPoint;\n'
const defs = `
uniform sampler2D skinNoise;
uniform vec4 marks[${maxMarks}];
uniform vec4 woundFrame[${maxMarks}];
uniform vec4 woundData[${maxMarks}];
uniform int markCount;
`
// Local surface coordinates keep the discolouration continuous over UV seams.
const colour = `
vec2 faceCoord=restPoint.xy+vec2(restPoint.z*.37,-restPoint.z*.22);
vec3 fine=texture2D(skinNoise,faceCoord*6.).rgb;
vec3 medium=texture2D(skinNoise,faceCoord*1.35).rgb;
float skinWet=0.;
#ifndef FABRIC
float wrinkle=sin(restPoint.y*2340.+cos(restPoint.x*123.)*1.6+medium.x);
float mask=smoothstep(1.69,1.71,restPoint.y)*(1.-smoothstep(1.723,1.75,restPoint.y))*smoothstep(.085,.14,restPoint.z);
diffuseColor.rgb*=1.+.104*(fine.r-.5)+.07*(medium.y-.5)-.055*mask*pow(max(0.,wrinkle),6.);
#endif
for(int i=0;i<markCount;i++){
  vec3 d=restPoint-marks[i].xyz;
  float radius=marks[i].w;
  vec3 n=woundFrame[i].xyz;
  float stage=woundFrame[i].w;
  vec4 meta=woundData[i];
  float age=meta.x;
  vec3 horizontal=normalize(cross(abs(n.y)>.95?vec3(0.,0.,1.):vec3(0.,1.,0.),n));
  vec3 vertical=cross(n,horizontal);
  vec2 q=vec2(dot(d,horizontal),dot(d,vertical))/radius;
  float depth=abs(dot(d,n))/radius;
  if(depth>1.8||dot(q,q)>15.)continue;
  float edge=smoothstep(.02,.23,age+.08)*(1.-smoothstep(.63,1.74,depth));
  float blotch=texture2D(skinNoise,faceCoord*.38).r-.5;
  bool sharp=meta.y>1.5;
  float variant=sharp?meta.y-3.:meta.y;
  vec2 axis=vec2(cos(variant*1.7),sin(variant*1.7));
  vec2 local=vec2(dot(q,axis),dot(q,vec2(-axis.y,axis.x)));
  float dist=length(local*vec2(.86,1.19+.44*variant))+.21*(medium.x-.5)+.34*blotch;
  float time=abs(meta.z);
  #ifdef FABRIC
  // Dry abrasion and frayed edges precede the wet layer.
  float scuff=edge*(1.-smoothstep(.14,1.05,dist));
  diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*.55+vec3(.11)*fine.r,scuff*.78);
  if(stage<1.5)continue;
  float slit=abs(local.y+.083*blotch+(sharp?.008:.044)*sin(local.x*43.));
  float span=sharp?1.38:.76;
  float endFade=1.-smoothstep(span*.61,span,abs(local.x));
  float seam=(1.-smoothstep(.036,.105,slit))*endFade*edge;
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.019,.014,.012)+vec3(.14,.082,.051)*fine.r,seam);
  float threads=smoothstep(.048,.108,slit)*(1.-smoothstep(.112,.21,slit));
  diffuseColor.rgb+=vec3(.19)*step(.63,fine.r)*threads*endFade*edge;
  if(stage<2.5||time<=.002)continue;
  edge*=smoothstep(.0,2.4,time);
  #else
  float bruise=(1.-smoothstep(.09,1.2,dist))*edge*(sharp?.23:1.);
  vec3 tint=mix(vec3(.35,.07,.095),vec3(.112+.06*variant,.032,.069-.028*variant),smoothstep(.0,1.8,age)*.86);
  diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.83,.45,.37),bruise);
  diffuseColor.rgb=mix(diffuseColor.rgb,tint,bruise*(.58+.14*medium.g));
  if(stage<1.5)continue;
  float line=local.y+.125*blotch+.058*(fine.x-.5)+.049*sin(local.x*(14.+variant*9.));
  if(variant<-.3)line+=.22*abs(local.x);
  if(variant>.32)line=min(abs(line),abs(line-.19-.16*local.x));
  if(sharp)line=local.y+.044*blotch+.023*sin(local.x*8.);
  float streak=sin(56.*local.y+4.*blotch);
  float scratch=(1.-smoothstep(.14,.78,dist))*smoothstep(.47,.87,fine.g+.25*medium.r+.19*streak);
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.37,.036,.022),edge*scratch*.82);
  if(stage<2.5)continue;
  #endif
  #ifdef FABRIC
  // Fabric absorbs moisture along fibres instead of forming a stream.
  float wick=smoothstep(.0,7.,time);
  float fuzz=blotch*.46+.17*(medium.y-.5)+.07*(fine.x-.5);
  vec2 bias=vec2(sin(meta.w),-cos(meta.w));
  float spread=length((q-bias*.16*wick)*vec2(.94,1.08))+fuzz;
  float radiusWet=.1+wick*(stage>3.5?.96:.63);
  float fabricStain=edge*(1.-smoothstep(radiusWet*.60,radiusWet+.18,spread));
  float flecks=step(.73,medium.r)*step(.56,fine.g)*edge*(1.-smoothstep(radiusWet,radiusWet+.61,spread));
  float wetCore=edge*(1.-smoothstep(.0,radiusWet*.72,spread));
  vec3 soaked=mix(diffuseColor.rgb*vec3(.35,.07,.08),vec3(.094,.002,.006),.58+.28*medium.g);
  diffuseColor.rgb=mix(diffuseColor.rgb,soaked,max(fabricStain,flecks));
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.17,.004,.006),wetCore*.66*(1.-seam));
  skinWet=max(skinWet,wetCore*.27*(1.-smoothstep(14.,42.,time)));
  #else
  float cutWidth=sharp?.079:stage>3.5?.104:.061;
  float cut=(meta.z<0.&&stage<3.5?0.:1.)*(1.-smoothstep(cutWidth*.35,cutWidth,abs(line)))*(1.-smoothstep(.18,sharp?1.48:stage>3.5?.78:.49,abs(local.x)));
  vec2 downFlow=vec2(sin(meta.w),-cos(meta.w));
  vec2 flow=vec2(dot(q,vec2(-downFlow.y,downFlow.x)),dot(q,downFlow));
  float tail=(.64*smoothstep(.0,3.,time)+.36*smoothstep(2.,21.,time))*(sharp?3.15:stage>3.5?2.85:2.12)*(1.+variant*.15);
  float wav=.073*sin(flow.y*3.3+meta.y*3.)+.09*blotch+.032*(fine.x-.5);
  float stream=abs(flow.x-.055-wav-.045*flow.y);
  float width=(sharp?.135:stage>3.5?.123:.094)*(.95-.115*flow.y+.26*medium.r);
  float drip=(1.-smoothstep(.018,max(.024,width),stream))*(1.-smoothstep(tail-.09,tail+.07,flow.y))*smoothstep(-.11,.03,flow.y);
  float drop=(1.-smoothstep(.037,.126,length(vec2(stream,(flow.y-tail)*.67))))*smoothstep(.1,.45,time);
  float fork=abs(flow.x+.25+wav*.62+.07*flow.y);
  float second=(1.-smoothstep(.018,.075,fork))*smoothstep(-.07,.15,flow.y)*(1.-smoothstep(tail*.54,tail*.58+.04,flow.y));
  float moving=fract(time*.41+variant)*tail;
  float bead=(1.-smoothstep(.045,.157,length(vec2(stream,(flow.y-moving)*.56))))*(1.-smoothstep(24.,45.,time));
  float halo=(1.-smoothstep(.02,.39,abs(line)))*(1.-smoothstep(.4,.86,dist));
  float blood=clamp(max(max(cut,bead),max(drip,drop))+.53*scratch+.38*halo+second*(.38+.35*variant),0.,1.)*edge;
  vec3 red=mix(vec3(.235,.003,.006),vec3(.075,.001,.002),cut*.78+.21*smoothstep(3.,25.,age));
  diffuseColor.rgb=mix(diffuseColor.rgb,red,blood);
  skinWet=max(skinWet,blood*(1.-smoothstep(21.,52.,time)));
  #endif
}`

export class Skin {
  constructor(model) {
    this.shapes = []
    const arrays = () => ({ value: Array.from({ length: maxMarks }, () => new T.Vector4()) })
    this.uniforms = {
      marks: arrays(),
      woundFrame: arrays(),
      woundData: arrays(),
      markCount: { value: 0 },
      skinNoise: { value: noise() },
    }
    this.chip = { value: 0 }
    this.missing = { value: 0 }
    model.traverse((o) => {
      if (!o.isSkinnedMesh) return
      const mat = o.material
      if (['Skin', 'Lashes', 'Teeth', 'Tongue'].includes(mat.name)) {
        expressions(o)
        this.shapes.push(o)
      }
      if (mat.name === 'Eyes') {
        mat.roughness = 0.21
        mat.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `
            vec3 highlight=normalize(vec3(-.25,.42,.86));
            float catchlight=pow(max(0.,dot(normal,highlight)),185.);
            outgoingLight+=vec3(catchlight*.74);
            #include <opaque_fragment>`,
          )
        }
      }
      if (!['Skin', 'Sport', 'Teeth'].includes(mat.name)) return
      mat.customProgramCacheKey = () => mat.name + '-damage'
      mat.onBeforeCompile = (shader) => {
        shader.vertexShader =
          vary +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            '#include <begin_vertex>\nrestPoint=position;',
          )
        if (mat.name === 'Teeth') {
          shader.uniforms.chip = this.chip
          shader.uniforms.missing = this.missing
          shader.fragmentShader =
            vary +
            'uniform float chip, missing;\n' +
            shader.fragmentShader.replace(
              '#include <color_fragment>',
              `
            #include <color_fragment>
            diffuseColor.rgb*=vec3(.39,.35,.3);
            float tx=restPoint.x*chip;
            bool lost=restPoint.x<0.?mod(missing,2.)>.5:missing>=2.;
            if(lost && abs(restPoint.x)<.0084 && restPoint.z>.144 && restPoint.y>=1.602 && restPoint.y<1.617)discard;
            if(chip!=0. && tx>.0001 && tx<.008 && restPoint.z>.147 && restPoint.y>=1.602 && restPoint.y<1.609-.50*tx)discard;`,
            )
          return
        }
        Object.assign(shader.uniforms, this.uniforms)
        shader.vertexShader =
          defs +
          shader.vertexShader.replace(
            '#include <morphtarget_vertex>',
            `
          #include <morphtarget_vertex>
          for(int i=0;i<markCount;i++){
            float radius=marks[i].w;
            float dist=length(position-marks[i].xyz)/radius;
            float strength=smoothstep(.03,1.3,woundData[i].x);
            float swell=(1.-smoothstep(.0,1.13,dist))*.00093*woundFrame[i].w;
            transformed+=normal*strength*swell;
          }`,
          )
        shader.fragmentShader =
          vary +
          defs +
          shader.fragmentShader
            .replace(
              '#include <color_fragment>',
              '#include <color_fragment>\n' + (mat.name === 'Sport' ? '#define FABRIC\n' : '') + colour,
            )
            .replace(
              '#include <roughnessmap_fragment>',
              '#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,.24,skinWet);',
            )
            .replace(
              '#include <normal_fragment_maps>',
              '#include <normal_fragment_maps>\nnormal=normalize(normal+vec3((fine.rg-.5)*.064,0.));',
            )
            .replace(
              '#include <opaque_fragment>',
              `
            float wrap=pow(1.0-max(0.0,dot(normal,normalize(vViewPosition))),3.0);
            outgoingLight += diffuseColor.rgb * vec3(0.28,0.09,0.045)*(wrap+0.15);
            #include <opaque_fragment>`,
            )
      }
    })
  }
  update(trauma, blink, tension) {
    const u = this.uniforms
    u.markCount.value = trauma.marks.length
    trauma.marks.forEach(
      ({ center: p, width, stage, normal, age, zone, variant, sharp, flowAge, flowAngle }, i) => {
        const n = normal
        u.marks.value[i].set(p.x, p.y, p.z, width)
        u.woundFrame.value[i].set(n.x, n.y, n.z, stage)
        u.woundData.value[i].set(
          age,
          sharp ? 3 + variant : variant,
          (zone === 'nose' ? -1 : 1) * (flowAge + 0.001),
          flowAngle || 0,
        )
      },
    )
    const mouth = Math.max(trauma.level('teeth'), trauma.level('lips'), trauma.level('jaw'))
    this.chip.value = trauma.chip
    this.missing.value = trauma.missing
    for (const mesh of this.shapes) {
      const f = mesh.morphTargetInfluences
      if (f.length >= 3) {
        f[0] = Math.max(blink, 0.205 * trauma.level('eye_l'))
        f[1] = tension
        f[2] = Math.max(blink, 0.205 * trauma.level('eye_r'))
      }
      if (mesh.material.name !== 'Lashes')
        f[f.length - 1] = Math.min(
          1,
          mouth * 0.165 + trauma.spitPose * 0.55 + trauma.flinch * 0.49 + (trauma.sleep > 0 ? 0.22 : 0),
        )
    }
  }
}
