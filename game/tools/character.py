"""Generate Kinetic's rigged model. Run from repo root with paths to MPFB data and CC0 system assets."""
import sys,json,struct,io
import numpy as np
from pathlib import Path
from PIL import Image,ImageDraw
from collections import defaultdict
data,assets=map(Path,sys.argv[1:3])
def obj(path,only=None):
    v,uv,f,g=[],[],[],defaultdict(set)
    group=''
    for line in open(path,errors='ignore'):
        w=line.split()
        if not w: continue
        if w[0]=='v': v.append([float(i) for i in w[1:4]])
        if w[0]=='vt': uv.append([float(w[1]),1-float(w[2])])
        if w[0]=='g':group=w[1]
        if w[0]=='f':
            face=[tuple(int(i)-1 for i in p.split('/')[:2]) for p in w[1:]]
            g[group].update(p[0] for p in face)
            if not only or group==only:f.append(face)
    return np.array(v),np.array(uv),f,g
base,uv,faces,groups=obj(data/'3dobjs/base.obj','body')
v=base.copy()
def morph(name,weight):
    a=np.loadtxt(data/('targets/'+name+'.target.gz'))
    v[a[:,0].astype(int)]+=a[:,1:]*weight
morph('macrodetails/caucasian-male-young',.84)
morph('macrodetails/african-male-young',.16)
morph('macrodetails/universal-male-young-maxmuscle-averageweight',.52)
morph('macrodetails/universal-male-young-averagemuscle-maxweight',.12)
rig=json.load(open(data/'rigs/standard/rig.game_engine.json'))
weights=json.load(open(data/'rigs/standard/weights.game_engine.json'))['weights']
names=list(weights)
def joint(name):return v[list(groups[name])].mean(0)
joints={k:joint(rig[k]['head']['cube_name']) for k in names}
W=np.zeros((len(v),len(names)+2))
for k,vs in weights.items():
    for idx,w in vs: W[idx,names.index(k)]=w
for s in 'lr':
    names.append('eye_'+s)
    joints[names[-1]]=joint('joint-'+s+'-eye')
hidden=set()
def clothes(path):
    d=assets/path
    _,u,f,_=obj(next(d.glob('*.obj')))
    a=[]
    scale=np.ones(3)
    lines=next(d.glob('*.mhclo')).read_text().split('delete_verts')
    if len(lines)>1:
        last=-1
        for word in lines[1].split():
            if word=='-': start=last
            elif word.isnumeric():
                last=int(word)
                if 'start' in locals():
                    hidden.update(range(start,last))
                    del start
                hidden.add(last)
    for line in lines[0].splitlines():
        p=line.split()
        if not p: continue
        if p[0].endswith('_scale'):
            i='xyz'.index(p[0][0])
            scale[i]=abs(v[int(p[1]),i]-v[int(p[2]),i])/float(p[3])
        if p[0].isnumeric():
            a.append([float(x) for x in p] if len(p)>1 else [int(p[0]),0,0,1,0,0,0,0,0])
    a=np.array(a)
    ix=a[:,:3].astype(int)
    pos=(v[ix]*a[:,3:6,None]).sum(1)+a[:,6:]*scale
    w=(W[ix]*a[:,3:6,None]).sum(1)
    if path.startswith('eyes'):
        w[:]=0
        w[pos[:,0]>0,-2]=1
        w[pos[:,0]<=0,-1]=1
    elif not path.startswith('clothes'):
        w[:]=0
        w[:,names.index('head')]=1
    print(path,len(pos),pos.min(0).round(2),pos.max(0).round(2))
    return pos,u,f,w
parts={'Sport':clothes('clothes/male_casualsuit06'),'Shoes':clothes('clothes/shoes05'),'Hair':clothes('hair/short01'),'Brows':clothes('eyebrows/eyebrow008'),'Lashes':clothes('eyelashes/eyelashes01'),'Eyes':clothes('eyes/high-poly'),'Teeth':clothes('teeth/teeth_base'),'Tongue':clothes('tongue/tongue01')}
parts['Skin']=v,uv,[face for face in faces if not all(i in hidden for i,t in face)],W
lo=parts['Shoes'][0][:,1].min()
unit=1.8/(max(v[list(groups['body']),1].max(),parts['Hair'][0][:,1].max())-lo)
origin=[0,lo,0]
def metric(p):return (p-origin)*unit
for k in names:
    if not k.endswith('_r') and ('_' not in k or not k[0] in 'timp r' or k.startswith(('middle_01','thigh'))):print(k,metric(joints[k]).round(4))
fw=json.load(open(data/'rigs/standard/weights.default.json'))['weights']
# One smoothing pass, preserving the UV border of every face.
def refine(p,u,f,w):
    a=np.concatenate((p,w),1)
    edges={}
    points=list(a)
    tex=list(u)
    out=[]
    adj=defaultdict(set)
    for face in f:
        ci=len(points)
        ct=len(tex)
        points.append(a[[i for i,t in face]].mean(0))
        tex.append(u[[t for i,t in face]].mean(0))
        rim=[]
        for (i,t),(j,r) in zip(face,face[1:]+face[:1]):
            e=min(i,j),max(i,j)
            adj[i].add(j)
            adj[j].add(i)
            if e not in edges:
                edges[e]=len(points)
                points.append((a[i]+a[j])/2)
            rim.append((edges[e],len(tex)))
            tex.append((u[t]+u[r])/2)
        out.extend([[q,rim[i],(ci,ct),rim[i-1]] for i,q in enumerate(face)])
    for i,neighbors in adj.items():
        points[i]=.74*a[i]+.26*a[list(neighbors)].mean(0)
    b=np.array(points)
    return b[:,:3],np.array(tex),out,b[:,3:]
for key in ['Skin','Sport']:parts[key]=refine(*parts[key])
# Use the detailed face rig weights for lip separation instead of cutting along a plane.
jaw=np.zeros((len(v),3))
for name,vs in fw.items():
    amount={'jaw':-.009,'special04':-.009,'oris01':-.014,'oris07':-.009,'oris05':.005,'oris03':.003}.get(name.split('.')[0],0)
    for idx,weight in vs:
        jaw[idx,1]+=amount*weight
        jaw[idx,2]+=min(0,amount)*weight*.22
jaw=refine(v,uv,[face for face in faces if not all(i in hidden for i,t in face)],jaw)[3]
# Preserve the shape of the individual lower teeth when the mouth opens.
pt,_,ft,_=parts['Teeth']
dental=np.zeros_like(pt)
dental[metric(pt)[:,1]<1.604,1]=-.0105
edges=defaultdict(set)
for face in ft:
    for (a,t),(b,r) in zip(face,face[1:]+face[:1]):
        edges[a].add(b)
        edges[b].add(a)
seen=set()
for start in range(len(pt)):
    if start in seen:continue
    group=[start]
    seen.add(start)
    for i in group:
        for j in edges[i]-seen:
            seen.add(j)
            group.append(j)
    if len(group)<200:
        dental[group,1]=-.0105 if metric(pt[group])[:,1].mean()<1.608 else 0
dental[:,2]=dental[:,1]*.25

gl={'asset':{'version':'2.0','generator':'Kinetic'},'scene':0,'scenes':[{'nodes':[0]}]}
for typ in 'accessors nodes meshes textures materials images bufferViews'.split():gl[typ]=[]
blob=bytearray()
def push(key,entry):
    gl[key].append(entry)
    return len(gl[key])-1
def view(b):
    pos=len(blob)
    blob.extend(b)
    blob.extend(b'\0'*(-len(blob)%4))
    return push('bufferViews',dict(buffer=0,byteOffset=pos,byteLength=len(b)))
def acc(a,typ='VEC3',fmt='f'):
    a=np.asarray(a,dtype=fmt)
    x=dict(bufferView=view(a.tobytes()),componentType={'f':5126,'H':5123}[fmt],count=len(a),type=typ)
    if typ!='MAT4':gl['bufferViews'][-1]['target']=34963 if typ=='SCALAR' else 34962
    if typ=='VEC3':x.update(min=a.min(0).tolist(),max=a.max(0).tolist())
    return push('accessors',x)
inv=[]
for k in names:
    parent='head' if k.startswith('eye_') else rig[k]['parent']
    p=metric(joints[k])
    m=np.eye(4)
    m[3,:3]=-p
    inv.append(m)
    if parent:p-=metric(joints[parent])
    push('nodes',dict(name=k,translation=p.tolist()))
for k in names:
    parent='head' if k.startswith('eye_') else rig[k]['parent']
    if parent:gl['nodes'][names.index(parent)].setdefault('children',[]).append(names.index(k))
gl['skins']=[dict(joints=list(range(len(names))),inverseBindMatrices=acc(inv,'MAT4'),skeleton=0)]
def tex(im,alpha=False):
    b=io.BytesIO()
    im.convert('RGBA' if alpha else 'RGB').save(b,'PNG' if alpha else 'JPEG',quality=91,optimize=True)
    return dict(index=push('textures',dict(source=push('images',dict(bufferView=view(b.getvalue()),mimeType='image/png' if alpha else 'image/jpeg')))))
def material(k):
    src=dict(Skin='skins/young_caucasian_male/*diffuse.png',Sport='clothes/male_casualsuit06/*ao.png',Shoes='clothes/shoes05/*diffuse.png',Hair='hair/short01/*png',Eyes='eyes/materials/brown_eye.png',Brows='eyebrows/eyebrow008/*png',Lashes='eyelashes/eyelashes01/*png',Teeth='teeth/teeth_base/*png',Tongue='tongue/tongue01/*png')
    im=Image.open(next(assets.glob(src[k])))
    cut=k in ['Hair','Brows','Lashes','Eyes']
    mat=dict(name=k,doubleSided=True)
    if cut:mat.update(alphaMode='MASK',alphaCutoff=.36)
    if k in ['Brows','Lashes']:
        mat.update(alphaMode='BLEND',doubleSided=False)
        del mat['alphaCutoff']
        rgba=np.array(im.convert('RGBA'))
        rgba[:,:,3]=(rgba[:,:,3]*(.69 if k=='Brows' else .56)).astype('uint8')
        im=Image.fromarray(rgba)
    im.thumbnail((2048,2048) if k=='Skin' else (1024,1024) if k in ['Sport','Hair'] else (512,512))
    rng=np.random.default_rng(42)
    if k=='Sport':
        a=np.array(im.convert('L'),dtype=float)/255
        rgb=np.zeros((*a.shape,3))
        rgb[:]=[49,55,64]
        rgb[:int(.426*len(a))]=[44,92,103]
        noise=rng.normal(0,3,a.shape)
        rgb=rgb*(.29+.79*a[:,:,None])+noise[:,:,None]
        im=Image.fromarray(np.clip(rgb,0,255).astype('uint8'))
        draw=ImageDraw.Draw(im)
        for poly in [[(221,140),(227,140),(221,161),(215,161)],[(230,140),(237,140),(228,150),(234,161),(227,161),(222,150)],[(240,140),(244,140),(235,151),(233,149)]]:
            draw.polygon(poly,fill=(245,201,96))
        n=Image.open(next(assets.glob('clothes/male_casualsuit06/*normal.png'))).resize(im.size)
        mat['normalTexture']=dict(**tex(n),scale=1.35)
    if k=='Eyes':
        a=np.array(im.convert('RGBA'))
        a[:,:,:3]=(a[:,:,:3]*.87).astype('uint8')
        im=Image.fromarray(a)
    if k=='Skin':
        rgb=np.array(im.convert('RGB'))*[.93,.865,.81]
        # Distances in the HM08 face atlas. Feathered beard, socket and temple shading.
        y,x=np.mgrid[0:2048,0:2048]
        dx=np.abs(y-1058)
        ramp=lambda a: np.clip(a,0,1)
        jaw=ramp((x-1916+np.minimum(dx,199)**1.42*.084)/34)*ramp((230-dx)/35)*ramp((2010-x)/42)
        lip=ramp((x-1812-.19*dx)/10)*ramp((1844+.17*dx-x)/9)*ramp((62-dx)/20)
        lip+=ramp((x-1881)/8)*ramp((1923-x)/9)*ramp((27-dx)/12)
        beard=np.maximum(jaw,lip)
        shade=beard*(.29+.48*(rng.random(dx.shape)>.75))
        rgb*=1-shade[:,:,None]*[.55,.47,.39]
        sockets=np.exp(-((x-1722)/34)**2-((dx-70)/49)**2)
        rgb*=1-.105*sockets[:,:,None]
        rgb*=1-.25*np.exp(-((x-1603)/75)**2-((dx-112)/77)**2)[:,:,None]
        rgb+=rng.normal(0,3,rgb.shape[:2])[:,:,None]
        im=Image.fromarray(np.clip(rgb,0,255).astype('uint8'))
    mat['pbrMetallicRoughness']=dict(baseColorTexture=tex(im,cut),metallicFactor=0,roughnessFactor={'Eyes':.22,'Skin':.61,'Hair':.69}.get(k,.89))
    return push('materials',mat)
for k,(p,u,f,w) in parts.items():
    u,rev=np.unique(u,axis=0,return_inverse=True)
    f=[[(i,int(rev[t])) for i,t in face] for face in f]
    pairs={}
    triangles=[]
    for face in f:
        ix=[pairs.setdefault(q,len(pairs)) for q in face]
        triangles.extend((ix[0],ix[i-1],ix[i]) for i in range(2,len(ix)))
    I,T=np.array(list(pairs)).T
    tri=np.array(triangles)
    a,b,c=I[tri].T
    normals=np.zeros_like(p)
    n=np.cross(p[b]-p[a],p[c]-p[a])
    for row in [a,b,c]:np.add.at(normals,row,n)
    normals/=np.maximum(1e-10,np.linalg.norm(normals,axis=1)[:,None])
    j=w[I].argsort(1)[:,-4:]
    sw=np.maximum(0,np.take_along_axis(w[I],j,1))
    sw/=sw.sum(1)[:,None]
    j[sw==0]=0
    assert np.isfinite(sw).all() and len(I)<65536
    attrib=dict(POSITION=acc(metric(p[I])),NORMAL=acc(normals[I]),TEXCOORD_0=acc(u[T],'VEC2'),JOINTS_0=acc(j,'VEC4','H'),WEIGHTS_0=acc(sw,'VEC4'))
    if k=='Sport':
        # Orthonormalize the UV tangent frame for the cloth normal map.
        (s1,t1),(s2,t2)=((u[T[tri[:,i]]]-u[T[tri[:,0]]]).T for i in [1,2])
        det=s1*t2-s2*t1
        invdet=np.divide(1,det,out=np.zeros_like(det),where=abs(det)>1e-10)[:,None]
        tan=np.zeros_like(p[I])
        bitan=np.zeros_like(tan)
        for row in tri.T:
            np.add.at(tan,row,((p[b]-p[a])*t2[:,None]-(p[c]-p[a])*t1[:,None])*invdet)
            np.add.at(bitan,row,((p[c]-p[a])*s1[:,None]-(p[b]-p[a])*s2[:,None])*invdet)
        N=normals[I]
        tan-=(tan*N).sum(1)[:,None]*N
        tan/=np.linalg.norm(tan,axis=1)[:,None]
        sign=np.where((np.cross(N,tan)*bitan).sum(1)<0,-1.,1.)
        assert np.isfinite(tan).all()
        attrib['TANGENT']=acc(np.column_stack((tan,sign)),'VEC4')
    prim=dict(attributes=attrib,indices=acc(tri.flatten(),'SCALAR','H'),material=material(k))
    mesh=dict(name=k,primitives=[prim])
    if k in ['Skin','Lashes','Brows']:
        x,y,z=p[I].T
        x=abs(x)
        dy=y-8.30
        delta=np.zeros((len(I),3))
        blink=(z>1.315)*np.clip((.22-abs(x-.302))/.095,0,1)*np.clip((.15-abs(dy))/.088,0,1)
        if k=='Lashes':blink=np.ones_like(blink)
        if k=='Brows':blink*=0
        delta[:,1]=(-.028-dy)*blink
        delta[:,2]=(.014+dy*dy*1.6)*blink
        tension=np.zeros_like(delta)
        tension[:,1]=(z>1.28)*np.exp(-((y-8.46)/.11)**2-((x-.21)/.25)**2)*(-.052)
        if k=='Skin':tension[:,1]-=(z>1.32)*np.exp(-((y-7.65)/.14)**2-((x-.24)/.11)**2)*.034
        prim['targets']=[dict(POSITION=acc(delta*unit)),dict(POSITION=acc(tension*unit))]
        mesh.update(weights=[0,0],extras=dict(targetNames=['Blink','Tension']))
    if k in ['Skin','Teeth','Tongue']:
        mouth={'Skin':jaw,'Teeth':dental}.get(k)
        if mouth is None:
            mouth=np.zeros_like(p)
            mouth[:,1]=-.009
        prim.setdefault('targets',[]).append(dict(POSITION=acc(mouth[I])))
        mesh.setdefault('weights',[]).append(0)
        mesh.setdefault('extras',dict(targetNames=[]))['targetNames'].append('Jaw')
    gl['scenes'][0]['nodes'].append(push('nodes',dict(name=k,skin=0,mesh=push('meshes',mesh))))
gl['buffers']=[dict(byteLength=len(blob))]
header=json.dumps(gl,separators=(',',':')).encode()
header+=b' '*(-len(header)%4)
Path('public/actor.glb').write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(header)+len(blob),len(header),b'JSON')+header+struct.pack('<I4s',len(blob),b'BIN\0')+blob)
