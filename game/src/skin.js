import { fabric } from './wardrobe.js'
import * as T from 'three'
import { maxMarks } from './impact.js'

// All NPCs can share the split eyelids and other immutable vertex buffers.
// Morph influences live on each mesh. Section cuts allocate their own geometry.
const prepared = new WeakMap()
function expressions(mesh) {
  const source = mesh.geometry
  const cached = prepared.get(source)
  if (cached) {
    mesh.geometry = cached
    mesh.updateMorphTargets()
    return
  }
  const name = mesh.material.name
  const g = (mesh.geometry = ['Skin', 'Lashes'].includes(name) ? source.clone() : source)
  prepared.set(source, g)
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
uniform highp sampler2D woundTable;
uniform int markCount;
uniform float bloodOpacity;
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
// Pores, fine folds below the eyes and warm capillary variation.
vec2 orbit=vec2(abs(restPoint.x)-.03,restPoint.y-1.672);
float face=smoothstep(.094,.14,restPoint.z)*smoothstep(1.553,1.608,restPoint.y);
float hollow=length(orbit*vec2(1.,1.62));
float lowerLid=face*(1.-smoothstep(.0,.004,abs(hollow-.022)))*(1.-smoothstep(-.012,0.,orbit.y));
float pores=smoothstep(.75,.95,fine.b)*smoothstep(.18,.62,medium.x);
float cheek=face*(1.-smoothstep(.008,.045,length(orbit+vec2(-.014,.028))));
diffuseColor.rgb*=1.-.093*lowerLid-.085*pores;
diffuseColor.rgb*=vec3(1.+cheek*.064,1.-cheek*(.039+.05*medium.r),1.-cheek*.059);
diffuseColor.rgb*=1.+.104*(fine.r-.5)+.07*(medium.y-.5)-.055*mask*pow(max(0.,wrinkle),6.);
#endif
for(int i=0;i<markCount;i++){
    vec4 mark=texelFetch(woundTable,ivec2(0,i),0);
    if(any(greaterThan(abs(restPoint-mark.xyz),vec3(mark.w*4.3))))continue;
    vec4 frame=texelFetch(woundTable,ivec2(1,i),0);
    vec4 detail=texelFetch(woundTable,ivec2(2,i),0);
  vec3 d=restPoint-mark.xyz;
  float radius=mark.w;
  vec3 n=frame.xyz;
  float stage=frame.w;
  vec4 meta=detail;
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
  #ifdef SCALP
  // Matted hair is darker between clumps, with a wet highlight along the part.
  float part=abs(local.y+.1*blotch+.045*sin(local.x*7.));
  float clumps=smoothstep(.22,.78,medium.r+.35*(fine.r-.5));
  float track=(1.-smoothstep(.0,.13+.07*clumps,part))*(1.-smoothstep(.25,sharp?1.44:.74,abs(local.x)));
  float matt=(1.-smoothstep(.04,1.05,dist))*edge;
  diffuseColor.rgb*=1.-.52*matt;
  if(stage>1.5){
    float wet=clamp(track*edge+matt*clumps*.82,0.,1.)*bloodOpacity;
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.11,.006,.007),wet);
    skinWet=max(skinWet,wet);
  }
  continue;
  #endif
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
  edge*=smoothstep(.0,2.4,time)*bloodOpacity;
  #else
  float rim=dist+.21*(medium.b-.5)+.086*sin(atan(local.y,local.x)*5.+variant*3.);
  float bruise=(1.-smoothstep(.09,1.27,rim))*edge*(sharp?.23:1.);
  float stipple=smoothstep(.54,.91,.67*fine.g+.33*medium.b);
  float vessels=stipple*edge*(1.-smoothstep(.38,1.21,rim));
  diffuseColor.rgb*=vec3(1.-.19*vessels,1.-.48*vessels,1.-.35*vessels);
  float redness=(1.-smoothstep(.25,1.66,rim))*edge;
  diffuseColor.rgb*=vec3(1.,1.-.23*redness,1.-.21*redness);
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
  vec2 fibre=vec2(dot(local,vec2(.92,.39)),dot(local,vec2(-.39,.92)));
  float weave=.056*sin(fibre.y*83.+blotch*3.)+.026*sin(fibre.x*65.+3.*medium.g);
  float wickEdge=.09*sin(atan(q.y,q.x)*7.+variant*10.)+.17*(medium.b-.5);
  float spread=length(vec2(local.x*(sharp?.66:.83),local.y*1.29))+fuzz+weave+wickEdge;
  spread=min(spread,length((q-bias*.39*wick)*vec2(1.09,.98))+fuzz+.15+weave);
  float radiusWet=.1+wick*(stage>3.5?.96:.63);
  float fabricStain=edge*(1.-smoothstep(radiusWet*.60,radiusWet+.18,spread));
  float flecks=step(.73,medium.r)*step(.56,fine.g)*edge*(1.-smoothstep(radiusWet,radiusWet+.61,spread));
  float wetCore=edge*(1.-smoothstep(.0,radiusWet*.72,spread));
  diffuseColor.rgb*=1.-.36*edge*(1.-smoothstep(.06,.19,abs(spread-radiusWet*.81)));
  vec3 soaked=mix(diffuseColor.rgb*vec3(.35,.07,.08),vec3(.094,.002,.006),.58+.28*medium.g);
  diffuseColor.rgb=mix(diffuseColor.rgb,soaked,max(fabricStain,flecks));
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.17,.004,.006),wetCore*.66*(1.-seam));
  skinWet=max(skinWet,wetCore*.27*(1.-smoothstep(14.,42.,time)));
  #else
  float cutWidth=(sharp?.087:stage>3.5?.104:.061)*(.67+.53*medium.b+.34*(fine.r-.5));
  float raised=(1.-smoothstep(.0,.085,abs(abs(line)-cutWidth)))*(1.-smoothstep(.2,sharp?1.42:.72,abs(local.x)))*edge;
  diffuseColor.rgb*=1.+raised*(line>.0?.2:-.38);
  float cut=(meta.z<0.&&stage<3.5?0.:1.)*(1.-smoothstep(cutWidth*.35,cutWidth,abs(line)))*(1.-smoothstep(.18,sharp?1.48:stage>3.5?.78:.49,abs(local.x)));
  vec2 downFlow=vec2(sin(meta.w),-cos(meta.w));
  vec2 flow=vec2(dot(q,vec2(-downFlow.y,downFlow.x)),dot(q,downFlow));
  float tail=(.64*smoothstep(.0,3.,time)+.36*smoothstep(2.,21.,time))*(sharp?3.15:stage>3.5?2.85:2.12)*(1.+variant*.15);
  float wav=.073*sin(flow.y*3.3+meta.y*3.)+.09*blotch+.032*(fine.x-.5);
  float stream=abs(flow.x-.055-wav-.045*flow.y);
  float width=(sharp?.135:stage>3.5?.123:.094)*(.95-.115*flow.y+.26*medium.r);
  float drip=(1.-smoothstep(.018,max(.024,width),stream))*(1.-smoothstep(tail-.09,tail+.07,flow.y))*smoothstep(-.11,.03,flow.y);
  float fork=abs(flow.x+.25+wav*.62+.07*flow.y);
  float second=(1.-smoothstep(.018,.075,fork))*smoothstep(-.07,.15,flow.y)*(1.-smoothstep(tail*.54,tail*.58+.04,flow.y));
  float specks=step(.73,medium.r)*step(.68,fine.g)*(1.-smoothstep(.85,2.52,dist));
  float halo=(1.-smoothstep(.02,.39,abs(line)))*(1.-smoothstep(.4,.86,dist));
  float run=clamp(drip+second*(.38+.35*variant),0.,1.);
  float blood=clamp(max(cut,run)+.8*specks+.53*scratch+.38*halo,0.,1.)*edge*bloodOpacity;
  float drying=smoothstep(3.,36.,age)*(1.-.8*run);
  float clot=clamp(.24*medium.g+.22*blotch+.53*cut+.4*drying,0.,1.);
  vec3 red=mix(vec3(.243,.005,.009),vec3(.059,.002,.003),clot);
  float meniscus=(1.-smoothstep(.0,.028,abs(stream-width*.69)))*drip;
  red+=vec3(.068,.009,.006)*meniscus;
  diffuseColor.rgb=mix(diffuseColor.rgb,red,blood);
  diffuseColor.rgb*=1.-.53*cut*edge;
  float sheen=.64+.24*sin(time*3.1-flow.y*5.+variant)*run;
  skinWet=max(skinWet,blood*min(1.,sheen+.36*meniscus)*(1.-drying*.7));
  #endif
}`

export class Skin {
  constructor(model) {
    this.shapes = []
    // Each row contains rest position, surface frame and wound parameters.
    // Avoid exceeding mobile uniform limits as more marks accumulate.
    const layer = () => ({
      woundTable: {
        value: new T.DataTexture(
          new Float32Array(maxMarks * 12),
          3,
          maxMarks,
          T.RGBAFormat,
          T.FloatType,
        ),
      },
      markCount: { value: 0 },
      skinNoise: { value: noise() },
      bloodOpacity: { value: 1 },
    })
    this.layers = { Sport: layer(), Shoes: layer(), Skin: layer(), Hair: layer() }
    this.uniforms = this.layers.Sport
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
      if (!['Skin', 'Sport', 'Shoes', 'Hair', 'Teeth'].includes(mat.name)) return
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
        const outfit = mat.userData.outfit
        if (outfit) for (const [key, value] of Object.entries(outfit)) shader.uniforms[key] = { value }
        Object.assign(shader.uniforms, this.layers[mat.name])
        shader.vertexShader =
          defs +
          shader.vertexShader.replace(
            '#include <morphtarget_vertex>',
            `
          #include <morphtarget_vertex>
          for(int i=0;i<markCount;i++){
            vec4 mark=texelFetch(woundTable,ivec2(0,i),0);
            if(distance(position,mark.xyz)>mark.w*1.6)continue;
            vec4 frame=texelFetch(woundTable,ivec2(1,i),0);
            vec4 detail=texelFetch(woundTable,ivec2(2,i),0);
            float radius=mark.w;
            float dist=length(position-mark.xyz)/radius;
            float strength=smoothstep(.03,1.3,detail.x);
            float swell=(1.-smoothstep(.0,1.13,dist))*.00093*frame.w;
            // A narrow indentation with raised edges for blade tracks.
            if(detail.y>1.5 && dist<1.6){
              vec3 n=frame.xyz;
              vec3 h=normalize(cross(abs(n.y)>.95?vec3(0.,0.,1.):vec3(0.,1.,0.),n));
              vec3 v=cross(n,h);
              float angle=(detail.y-3.)*1.7;
              float offset=abs(dot(position-mark.xyz,v*cos(angle)-h*sin(angle)))/radius;
              swell=(.0016*exp(-65.*pow(abs(offset-.2),2.))-.0025*exp(-98.*offset*offset))*(1.-smoothstep(.3,1.42,dist));
            }else if(position.y>1.60&&position.z>.12){
              swell*=1.+.37*smoothstep(.4,4.,detail.x);
            }
            transformed+=normal*strength*swell;
          }`,
          )
        shader.fragmentShader =
          vary +
          defs +
          (outfit ? 'uniform vec3 shirt,pants,trim;uniform int pattern;\n' : '') +
          shader.fragmentShader
            .replace(
              '#include <color_fragment>',
              '#include <color_fragment>\n' +
                (['Sport', 'Shoes'].includes(mat.name)
                  ? '#define FABRIC\n'
                  : mat.name === 'Hair'
                    ? '#define SCALP\n'
                    : '') +
                (outfit ? fabric : '') +
                colour,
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
    for (const u of Object.values(this.layers)) {
      u.markCount.value = 0
      u.bloodOpacity.value = trauma.bloodOpacity
    }
    trauma.marks.forEach(
      ({ center: p, width, stage, normal, age, zone, variant, sharp, flowAge, flowAngle, layer }) => {
        const u = this.layers[layer]
        const i = u.markCount.value++
        const data = u.woundTable.value.image.data
        const j = i * 12
        p.toArray(data, j)
        data[j + 3] = width
        normal.toArray(data, j + 4)
        data[j + 7] = stage
        data[j + 8] = age
        data[j + 9] = sharp ? 3 + variant : variant
        data[j + 10] = (zone === 'nose' ? -1 : 1) * (flowAge + 0.001)
        data[j + 11] = flowAngle || 0
      },
    )
    for (const u of Object.values(this.layers))
      if (u.markCount.value) u.woundTable.value.needsUpdate = true
    const mouth = Math.max(trauma.level('teeth'), trauma.level('lips'), trauma.level('jaw'))
    const squint = (side) =>
      Math.max(
        blink,
        0.205 * trauma.level('eye' + side),
        0.099 * trauma.level('brow' + side) + 0.049 * trauma.level('cheek' + side),
      )
    this.chip.value = trauma.chip
    this.missing.value = trauma.missing
    for (const mesh of this.shapes) {
      const f = mesh.morphTargetInfluences
      if (f.length >= 3) {
        f[0] = squint('_l')
        f[1] = tension
        f[2] = squint('_r')
      }
      if (mesh.material.name !== 'Lashes')
        f[f.length - 1] = Math.min(
          1,
          trauma.gasp * 0.79 +
            mouth * 0.165 +
            trauma.spitPose * 0.55 +
            trauma.flinch * 0.49 +
            (trauma.sleep > 0 ? 0.22 : 0),
        )
    }
  }
}
