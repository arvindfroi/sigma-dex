"""Our own backdrops for the battle page: 320x180, few colours, ordered dither. Drawn by this script, no game art.
~/sigma-toolchain/venv312/bin/python scripts/showdown/backdrops.py site/showdown/img"""
import numpy as np, sys
from PIL import Image
W,H=320,180; B=np.array([[0,8,2,10],[12,4,14,6],[3,11,1,9],[15,7,13,5]])/16.0
hexa=lambda s:np.array([int(s[i:i+2],16) for i in (1,3,5)],float)
def ramp(cols,t,x,y):                         # t 0..1 -> colours with a 4x4 dither between neighbours
    n=len(cols)-1; v=np.clip(t,0,.9999)*n; i=v.astype(int); f=v-i; up=(f>B[y%4,x%4]); return np.array([hexa(c) for c in cols])[np.minimum(i+up,n)]
def noise(rng,w,h,s):
    g=rng.random((h//s+3,w//s+3)); y,x=np.mgrid[0:h,0:w]/s; yi,xi=y.astype(int),x.astype(int); fy,fx=y-yi,x-xi; fy,fx=fy*fy*(3-2*fy),fx*fx*(3-2*fx)
    return (g[yi,xi]*(1-fx)+g[yi,xi+1]*fx)*(1-fy)+(g[yi+1,xi]*(1-fx)+g[yi+1,xi+1]*fx)*fy
def ridge(rng,base,amp,steps):
    x=np.arange(W); r=np.zeros(W)
    for k in range(steps): r+=np.sin(x/ (70/(1.7**k)) + rng.random()*9)*amp/(1.6**k)
    return (base+r).astype(int)
def make(name,seed,sky,far,near,ground,stripe,tufts,extra=None):
    rng=np.random.default_rng(seed); y,x=np.mgrid[0:H,0:W]; hor=62
    im=ramp(sky,y/hor,x,y); n=noise(rng,W,H,26)+.5*noise(rng,W,H,11)
    cloud=(n*(1-abs(y-22)/34)>.86)&(y<44); im[cloud]=hexa(sky[-1])*.35+255*.65 if name!="dusk" else hexa("#b56a9c")
    if extra=='sea':
        band=(y>=hor-14)&(y<hor); im[band]=ramp(far,(y-hor+14)/14,x,y)[band]; g=rng.random((H,W//6+1)); sp=(g[y,x//6]>.86)&band&(y%3==0); im[sp]=255
    else:
        r=ridge(rng,hor-20,7,4); m=(y>=r)&(y<hor); im[m]=ramp(far,((y-r)/30.0),x,y)[m]
        if extra=='snow': c=(y>=r)&(y<r+5+ (x%7)//2)&(y<hor); im[c]=[250,252,255]
        r=ridge(rng,hor-7,3,5); m=(y>=r)&(y<hor); im[m]=ramp(near,((y-r)/12.0),x,y)[m]
    d=np.clip((y-hor)/(H-hor),0,1); m=y>=hor; im[m]=ramp(ground,d**.75,x,y)[m]
    k=np.sin((np.log(np.maximum(y-hor,0)+6))*9+noise(rng,W,H,40)*1.4); s=m&(k>.72)&((x+y)%2==0); im[s]=hexa(stripe)
    for _ in range(150):
        ty=int(hor+4+(rng.random()**.6)*(H-hor-8)); tx=int(rng.integers(2,W-6)); z=1+int((ty-hor)/45); c=hexa(tufts[rng.integers(len(tufts))])
        for dx,dy in ((0,0),(1,-1),(2,0)) if z<2 else ((0,0),(0,-1),(1,-2),(2,0),(2,-1),(3,-1),(4,0)):
            yy,xx=ty+dy,tx+dx
            if 0<=yy<H and 0<=xx<W: im[yy,xx]=c
    out=Image.fromarray(im.clip(0,255).astype('uint8')).quantize(28,dither=0); out.save(f'{sys.argv[1]}/bg-{name}.png',optimize=True)
make('meadow',4,['#7fb2f0','#a9cdf7','#d8e8fb','#f3ecfb'],['#8f8fd0','#a9a6de','#c3bdea'],['#5f9f7a','#79b688'],['#8fcf86','#7cc37a','#69b06c','#589a62'],'#a6dd98',['#4f9a58','#c9f0a6','#5fae66'])
make('shore',9,['#5fa8ee','#93c8f6','#cfe9fb','#fdf1e2'],['#3f86cc','#5fb0dc','#a4e0e4'],[],['#f3e2b4','#ead29c','#ddbf86','#cfac74'],'#fbf0cf',['#cba867','#fff6db','#b89458'],'sea')
make('snow',15,['#8d9bdc','#b3bdec','#d9def7','#f4effc'],['#7d86c0','#99a2d6','#b9c0e6'],['#7f9fc0','#a5c0d8'],['#f6f8ff','#e4eafb','#d0d9f2','#bcc6e6'],'#ffffff',['#aab6dc','#ffffff','#93a2cc'],'snow')
make('dusk',23,['#4a3f8f','#8557a8','#d9789c','#f8c08a'],['#4a3a78','#5d4a90'],['#3d2f63','#4b3a74'],['#8a6aa6','#775a95','#634a82','#523c70'],'#a07fbb',['#4a3566','#b890cc','#5c4480'])
