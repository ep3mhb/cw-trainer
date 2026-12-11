import numpy as np, os, math
NODIM=bool(os.environ.get("NODIM"))
from PIL import Image, ImageFilter
def nrm(v): return v/np.linalg.norm(v,axis=-1,keepdims=True)
def env(R):
    x=R[...,0]; y=R[...,1]; z=R[...,2]
    front=np.clip(z,0,1)**3*0.55                      # camera-side fill card
    soft=np.clip((y-0.15)*1.8,0,1)**1.4*1.1            # big softbox above
    strip=np.exp(-((x-0.55)**2)/0.02)*0.9+np.exp(-((x+0.6)**2)/0.03)*0.5   # two strip lights
    floor=np.clip(-y,0,1)*0.05
    return np.clip(0.06+front+soft+strip*np.clip(z+0.3,0,1)+floor,0,1.8)
def render(kind, diam_px, height_frac, pitch_deg=14, axis='z', ss=3, pad=0.5):
    """kind: 'main','small','bnc','topknob'. axis z = toward camera (front panel), y = up (top surface)."""
    r=1.0; h=height_frac*2
    p=math.radians(pitch_deg)
    d=np.array([0,-math.sin(p),-math.cos(p)])
    up=np.array([0,math.cos(p),-math.sin(p)]); right=np.array([1.0,0,0])
    W=int(diam_px*(1+pad))*ss; Hh=int(diam_px*(1+pad+ (0.6 if axis=='y' else 0.3)))*ss
    scale=2.0/(diam_px*ss)
    us=(np.arange(W)-W/2)*scale; vs=-(np.arange(Hh)-Hh*(0.55 if axis=='z' else 0.62))*scale
    U,V=np.meshgrid(us,vs)
    O=U[...,None]*right+V[...,None]*up-10*d
    # to local frame: axis direction a, local coords where axis = z
    if axis=='z': M=np.eye(3)
    else: M=np.array([[1,0,0],[0,0,-1],[0,1,0]])  # world y -> local z
    Ol=O@M.T; dl=M@d
    # side
    a=dl[0]**2+dl[1]**2; b=2*(Ol[...,0]*dl[0]+Ol[...,1]*dl[1]); c=Ol[...,0]**2+Ol[...,1]**2-r*r
    disc=b*b-4*a*c; hit_s=disc>=0; sq=np.sqrt(np.maximum(disc,0))
    t1=(-b-sq)/(2*a)
    zs=Ol[...,2]+t1*dl[2]; hit_s&=(zs>=0)&(zs<=h)
    tcap=(h-Ol[...,2])/dl[2]; Pc=Ol+tcap[...,None]*dl; rc=np.sqrt(Pc[...,0]**2+Pc[...,1]**2); hit_c=rc<=r
    # choose nearest
    use_cap=hit_c&(~hit_s|(tcap<t1))
    use_side=hit_s&~use_cap
    P=np.where(use_cap[...,None],Pc,Ol+t1[...,None]*dl)
    phi=np.arctan2(P[...,1],P[...,0])
    N=np.zeros_like(P); col=np.zeros(P.shape[:2]+(3,)); 
    # side normals + knurl
    kn={'main':120,'small':60,'bnc':0,'topknob':48,'knob2':64,'mic':90,'jack':40,'iknob':150,'jack2':0}[kind]
    ph2=phi+ (0.10*np.sin(phi*kn) if kn else 0)
    Ns=np.stack([np.cos(ph2),np.sin(ph2),np.zeros_like(phi)],-1)
    # cap normals with features
    rr=rc/r
    Nc=np.zeros_like(P); Nc[...,2]=1
    feat=np.zeros(P.shape[:2],int)
    if kind=='main':
        ring=(rr>0.80)&(rr<0.875); bev=(rr>=0.875)
        rad=np.stack([np.cos(phi),np.sin(phi),0*phi],-1)
        Nc=np.where(ring[...,None],nrm(np.array([0,0,1])+rad*np.sin((rr[...,None]-0.8375)/0.0375*1.4)*1.1),Nc)
        Nc=np.where(bev[...,None],nrm(np.array([0,0,1])+rad*1.2),Nc)
        # dimple at (0.42,0.32)
        dx=Pc[...,0]-0.40; dy=Pc[...,1]-0.36; dr=np.sqrt(dx*dx+dy*dy); dim=(dr<0.2)&(not NODIM)
        Nc=np.where(dim[...,None],nrm(np.stack([-dx/0.2*1.6,-dy/0.2*1.6,np.ones_like(dx)],-1)),Nc)
        feat=np.where(ring,1,np.where(bev,2,np.where(dim,3,0)))
    if kind in('small','topknob'):
        cap=rr<0.78; rad=np.stack([np.cos(phi),np.sin(phi),0*phi],-1)
        Nc=np.where(((rr>0.72)&(rr<0.8))[...,None],nrm(np.array([0,0,1])+rad*0.8),Nc)
        feat=np.where(rr<0.74,4,np.where(rr<0.8,5,6))
        line=(np.abs(Pc[...,0])<0.05)&(Pc[...,1]>0.25)&(Pc[...,1]<0.65); feat=np.where(line,7,feat)
    if kind=='bnc':
        feat=np.where(rr<0.30,8,np.where(rr<0.62,9,np.where(rr<0.72,10,11)))
        pin=(rr<0.12); feat=np.where(pin,12,feat)
    if kind=='knob2':
        rad=np.stack([np.cos(phi),np.sin(phi),0*phi],-1)
        ring=(rr>0.84)&(rr<0.90); bev=rr>=0.90
        Nc=np.where(ring[...,None],nrm(np.array([0,0,1])+rad*np.sin((rr[...,None]-0.87)/0.03*1.3)*0.9),Nc)
        Nc=np.where(bev[...,None],nrm(np.array([0,0,1])+rad*1.3),Nc)
        line=(np.abs(Pc[...,0])<0.045)&(Pc[...,1]>0.30)&(Pc[...,1]<0.78)
        feat=np.where(line,7,np.where(ring,1,np.where(bev,2,0)))
    if kind=='mic':
        rad=np.stack([np.cos(phi),np.sin(phi),0*phi],-1)
        lip=(rr>0.80); wall=(rr>0.66)&(rr<=0.80)
        Nc=np.where(lip[...,None],nrm(np.array([0,0,1])+rad*((rr[...,None]-0.80)/0.2*1.6)),Nc)
        Nc=np.where(wall[...,None],nrm(np.array([0,0,0.35])-rad),Nc)
        feat=np.where(lip,20,np.where(wall,21,22))
        pins=np.zeros_like(rr,bool)
        for i in range(8):
            a=i/8*2*np.pi+np.pi/8; px,py=0.42*np.cos(a),0.42*np.sin(a)
            pins|=((Pc[...,0]-px)**2+(Pc[...,1]-py)**2)<0.075**2; dk=((Pc[...,0]-px)**2+(Pc[...,1]-py)**2)<0.11**2; holes=dk if i==0 else holes|dk
        pins|=(Pc[...,0]**2+Pc[...,1]**2)<0.07**2
        key=(np.abs(Pc[...,0])<0.06)&(Pc[...,1]>0.55)&(Pc[...,1]<0.67)
        holes|=(Pc[...,0]**2+Pc[...,1]**2)<0.11**2
        feat=np.where(pins&(rr<0.66),23,np.where(holes&(rr<0.66),24,np.where(key,21,feat)))
    if kind=='jack':
        rad=np.stack([np.cos(phi),np.sin(phi),0*phi],-1)
        hole=rr<0.36; nut=rr>0.5
        Nc=np.where(((rr>0.36)&(rr<0.5))[...,None],nrm(np.array([0,0,0.4])-rad),Nc)
        Nc=np.where(nut[...,None],nrm(np.array([0,0,1])+rad*((rr[...,None]-0.5)/0.5*0.9)),Nc)
        feat=np.where(hole,30,np.where(nut,31,32))
    if kind=='iknob':
        rad=np.stack([np.cos(phi),np.sin(phi),0*phi],-1)
        capm=rr<0.70; gap=(rr>=0.70)&(rr<0.76); ringm=rr>=0.76
        Nc=np.where(capm[...,None],nrm(np.array([0,0,1])+rad*(rr[...,None]/0.70)**2*0.55),Nc)
        kn2=np.sin(phi*150)*0.35
        tang=np.stack([-np.sin(phi),np.cos(phi),0*phi],-1)
        Nc=np.where(ringm[...,None],nrm(np.array([0,0,1])+rad*0.9+tang*kn2[...,None]),Nc)
        line=(np.abs(Pc[...,0])<0.035)&(Pc[...,1]>0.38)&(Pc[...,1]<0.68)
        feat=np.where(line,7,np.where(capm,40,np.where(gap,41,42)))
    if kind=='jack2':
        rad=np.stack([np.cos(phi),np.sin(phi),0*phi],-1)
        hole=rr<0.30; cup=(rr>=0.30)&(rr<0.62); rim=rr>=0.62
        Nc=np.where(cup[...,None],nrm(np.array([0,0,0.5])-rad),Nc)
        Nc=np.where(rim[...,None],nrm(np.array([0,0,1])+rad*0.5),Nc)
        feat=np.where(hole,50,np.where(cup,51,52))
    N=np.where(use_cap[...,None],Nc,Ns)
    Nw=N@M  # back to world
    R=d-2*(Nw*d).sum(-1,keepdims=True)*Nw
    E=env(R)
    L=nrm(np.array([-0.25,0.85,0.45])); diff=np.clip((Nw*L).sum(-1),0,1)
    out=np.zeros(P.shape[:2]+(3,))
    def metal(tint,rough=0.0,k=1.0): return np.clip(E[...,None]*np.array(tint)*k,0,1)
    if kind=='main':
        spun=np.abs(np.cos(phi+0.75))**6+0.5*np.abs(np.cos(phi-0.55))**10
        grooves=0.82+0.18*np.sin(rr*300)
        face=np.clip((0.02+0.95*spun*(0.25+0.75*rr)+0.08*E)*grooves,0,1)[...,None]*np.array([0.78,0.80,0.84])
        rubber=(0.05+0.16*diff+0.22*np.clip(E-0.2,0,1))[...,None]*np.array([1,1,1.05])
        chrome=metal([1,1,1.02],k=1.0)
        _dr=np.sqrt((Pc[...,0]-0.40)**2+(Pc[...,1]-0.36)**2)
        rim=np.clip(1-np.abs(_dr-0.19)/0.015,0,1)
        dimc=np.clip((0.02+0.85*np.clip(E-0.35,0,1)**1.3)[...,None]*np.array([0.85,0.87,0.92])+rim[...,None]*0.6*np.clip(E,0,1)[...,None],0,1)
        cc=np.where((feat==1)[...,None],chrome,np.where((feat==2)[...,None],rubber*1.05,np.where((feat==3)[...,None],dimc,face)))
        out=np.where(use_cap[...,None],cc,rubber)
    elif kind in('small','topknob'):
        alum=np.clip(0.18+0.75*E,0,1.2)[...,None]*np.array([0.80,0.82,0.86])
        capc=(0.04+0.12*diff+0.25*np.clip(E-0.5,0,1))[...,None]*np.array([1,1,1.05])
        cc=np.where((feat==4)[...,None],capc,np.where((feat==5)[...,None],metal([1,1,1.02]),np.where((feat==7)[...,None],np.array([0.92,0.93,0.95]),alum)))
        out=np.where(use_cap[...,None],cc,alum)
    elif kind=='bnc':
        chrome=metal([1,1,1.03],k=1.1)
        cc=np.where((feat==8)[...,None],np.array([0.9,0.9,0.86])*(0.6+0.4*diff[...,None]),
           np.where((feat==9)[...,None],chrome*0.9,np.where((feat==10)[...,None],np.array([0.03,0.03,0.03]),chrome)))
        cc=np.where((feat==12)[...,None],np.array([0.95,0.78,0.35])*(0.6+0.5*diff[...,None]),cc)
        zz=P[...,2]
        studs=use_side&(np.abs(np.sin(phi))>0.985)&(zz>h*0.45)&(zz<h*0.7)
        band=use_side&(zz<h*0.25)
        side=np.where(band[...,None],chrome*0.75,chrome)
        side=np.where(studs[...,None],np.clip(chrome*1.6+0.2,0,1),side)
        out=np.where(use_cap[...,None],cc,side)
    elif kind=='knob2':
        spun=0.25+0.75*(np.abs(np.cos(phi-0.9))**10+np.abs(np.cos(phi+0.9))**10*0.6)
        grooves=0.9+0.1*np.sin(rr*140)
        face=np.clip((0.20+0.45*spun+0.25*E)*grooves,0,1)[...,None]*np.array([0.78,0.80,0.84])
        rubber=(0.05+0.16*diff+0.22*np.clip(E-0.2,0,1))[...,None]*np.array([1,1,1.05])
        chrome=metal([1,1,1.02])
        cc=np.where((feat==1)[...,None],chrome,np.where((feat==2)[...,None],rubber*1.05,np.where((feat==7)[...,None],np.array([0.12,0.12,0.13]),face)))
        out=np.where(use_cap[...,None],cc,rubber)
    elif kind=='mic':
        chrome=metal([1,1,1.03],k=1.05)
        ins=np.clip(0.30+0.45*E,0,1)[...,None]*np.array([0.74,0.75,0.78])
        gold=np.clip(0.55+0.6*E,0,1.3)[...,None]*np.array([0.92,0.93,0.95])
        wall=(0.02+0.06*np.clip(E,0,1))[...,None]*np.ones(3)
        cc=np.where((feat==20)[...,None],chrome,np.where((feat==21)[...,None],wall,np.where((feat==23)[...,None],gold,np.where((feat==24)[...,None],np.array([0.05,0.05,0.06]),ins))))
        out=np.where(use_cap[...,None],cc,chrome*0.85)
    elif kind=='jack':
        chrome=metal([1,1,1.03],k=1.05)
        cc=np.where((feat==30)[...,None],np.array([0.01,0.01,0.01]),np.where((feat==32)[...,None],chrome*0.35,chrome))
        out=np.where(use_cap[...,None],cc,chrome*0.8)
    elif kind=='iknob':
        silver=np.clip((0.42+0.75*E)*(0.75+0.25*np.sin(phi*150)),0,1.25)[...,None]*np.array([0.84,0.86,0.9])
        capc=(0.035+0.10*diff+0.55*np.clip(E-0.55,0,1))[...,None]*np.array([1,1,1.04])
        cc=np.where((feat==40)[...,None],capc,np.where((feat==41)[...,None],np.array([0.01,0.01,0.01]),np.where((feat==7)[...,None],np.array([0.9,0.9,0.92]),silver)))
        out=np.where(use_cap[...,None],cc,silver*0.9)
    elif kind=='jack2':
        cup=(0.03+0.10*np.clip(E,0,1))[...,None]*np.ones(3)
        rim=(0.07+0.10*diff+0.25*np.clip(E-0.4,0,1))[...,None]*np.array([1,1,1.04])
        cc=np.where((feat==50)[...,None],np.array([0.0,0.0,0.0]),np.where((feat==51)[...,None],cup,rim))
        out=np.where(use_cap[...,None],cc,rim)
    alpha=(use_cap|use_side).astype(float)
    img=np.dstack([np.clip(out,0,1)*255,alpha*255]).astype(np.uint8)
    im=Image.fromarray(img,'RGBA')
    # contact shadow: footprint (base circle) projected, offset downward, blurred
    sh=Image.new('L',im.size,0)
    from PIL import ImageDraw
    # base circle at local z=0: in screen it's an ellipse; approximate
    cx=W/2; cy=Hh*(0.55 if axis=='z' else 0.62)
    R0=diam_px*ss/2
    dd=ImageDraw.Draw(sh)
    if axis=='z': dd.ellipse([cx-R0*1.02,cy-R0*0.9+R0*0.22,cx+R0*1.02,cy+R0*1.08+R0*0.22],fill=210)
    else: dd.ellipse([cx-R0*1.15,cy-R0*0.45,cx+R0*1.15,cy+R0*0.5],fill=200)
    sh=sh.filter(ImageFilter.GaussianBlur(R0*0.18))
    shadow=Image.new('RGBA',im.size,(0,0,0,0)); shadow.putalpha(sh)
    comp=Image.alpha_composite(shadow,im)
    comp=comp.resize((W//ss,Hh//ss),Image.LANCZOS)
    return comp, (cx/ss, cy/ss)
if __name__=='__main__':
    import json,sys
    out=sys.argv[1]; outs={}
    for name,kind,d,hf,ax,pitch in [('iknob','iknob',116,0.55,'z',16),('jack2','jack2',84,0.04,'z',16),('mic','mic',150,0.18,'z',16),('main','main',536,0.24,'z',16),('bnc','bnc',90,0.75,'y',18)]:
        im,c=render(kind,d,hf,pitch,ax); im.save(f'{out}/{name}.png'); outs[name]={'size':im.size,'center':c}
    json.dump(outs,open(f'{out}/meta.json','w')); print(outs)
