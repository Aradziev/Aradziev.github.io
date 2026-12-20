// Wave refraction solver for SD Swell Map (runs in a background worker).
//
// For one swell (direction it comes FROM, peak period) it works out, over the real seafloor:
//   * travel time T(x,y) of the wave crests (eikonal equation |grad T| = 1/c, solved by fast marching), where c is the
//     linear-theory phase speed for that period at the local depth. Crests are the lines T = t + n*period, so drawing them
//     for a few values of t and stepping through them animates the swell rolling in, bending over canyons and reefs.
//   * a refraction "focus" field: rays (lines along grad T) are traced from the open sea and counted per cell. More rays
//     than offshore = wave energy converging (bigger waves), fewer = spreading out / sheltered. Value = ray-density ratio.
// Two grids: a coarse one (~128 m) over the whole map, and a fine one (~24 m) around the current view, seeded from the
// coarse travel times at its edges so swell arrives already bent by everything upstream.
// Bathymetry comes from SD Depth Map's own elevation tiles (USGS CoNED topobathy, Terrarium-encoded webp).

var TILE_BASE='', IDX={}, tileCache={}, tileOrder=[];
var EARTH=40075016.686;
var DATA={w:-117.46,e:-117.17,s:32.62,n:33.28};       // where the topobathy tiles exist
var COARSE={w:-117.53,e:-117.17,s:32.62,n:33.28,m:128}; // coarse grid: data area + deep water to the west
var FINE_M=24, FINE_N=640;                              // fine grid: 640 x 640 cells of 24 m (~15 km)
var PHASES=10;                                          // animation steps per wave period

function lon2x(l){return (l+180)/360;}
function lat2y(a){var s=Math.sin(a*Math.PI/180);return 0.5-Math.log((1+s)/(1-s))/(4*Math.PI);}
function x2lon(x){return x*360-180;}
function y2lat(y){var n=Math.PI-2*Math.PI*y;return 180/Math.PI*Math.atan(0.5*(Math.exp(n)-Math.exp(-n)));}

// ---------- elevation tiles
function tile(z,x,y){var k=z+'/'+x+'/'+y;
  if(!IDX[k])return Promise.resolve(null);
  if(!tileCache[k]){tileOrder.push(k);if(tileOrder.length>60)delete tileCache[tileOrder.shift()];
    tileCache[k]=fetch(TILE_BASE+'dem/'+k+'.webp').then(function(r){if(!r.ok)throw 0;return r.blob();}).then(createImageBitmap)
      .then(function(bm){var c=new OffscreenCanvas(512,512),g=c.getContext('2d');g.drawImage(bm,0,0);
        var d=g.getImageData(0,0,512,512).data,e=new Float32Array(512*512);
        for(var i=0;i<e.length;i++){var k4=i*4;e[i]=d[k4+3]<128?NaN:d[k4]*256+d[k4+1]+d[k4+2]/256-32768;}return e;})
      .catch(function(){return null;});}
  return tileCache[k];}
// elevation sampler over world coords (0..1) at tile zoom z: loads every tile the box touches, then samples bilinearly
function sampler(z,x0,y0,x1,y1){var n=Math.pow(2,z),tx0=Math.floor(x0*n),tx1=Math.floor(x1*n),ty0=Math.floor(y0*n),ty1=Math.floor(y1*n),ps=[],keys=[];
  for(var tx=tx0;tx<=tx1;tx++)for(var ty=ty0;ty<=ty1;ty++){keys.push(tx+'/'+ty);ps.push(tile(z,tx,ty));}
  return Promise.all(ps).then(function(ts){var T={};keys.forEach(function(k,i){T[k]=ts[i];});
    function px(tx,ty,i,j){if(i<0||j<0||i>511||j>511){tx+=i>511?1:i<0?-1:0;ty+=j>511?1:j<0?-1:0;i=(i+512)%512;j=(j+512)%512;}
      var t=T[tx+'/'+ty];return t?t[j*512+i]:NaN;}
    return function(x,y){var fx=x*n*512-0.5,fy=y*n*512-0.5,i=Math.floor(fx),j=Math.floor(fy),ax=fx-i,ay=fy-j;
      var tx=Math.floor(i/512),ty=Math.floor(j/512),li=i-tx*512,lj=j-ty*512;
      var a=px(tx,ty,li,lj),b=px(tx,ty,li+1,lj),c=px(tx,ty,li,lj+1),d=px(tx,ty,li+1,lj+1);
      if(a!==a||b!==b||c!==c||d!==d){var m=[a,b,c,d].filter(function(v){return v===v;});if(!m.length)return NaN;
        var s=0;m.forEach(function(v){s+=v;});return s/m.length;}
      return a*(1-ax)*(1-ay)+b*ax*(1-ay)+c*(1-ax)*ay+d*ax*ay;};});}

// ---------- grid
function makeGrid(x0,y0,nx,ny,cs,latc){return {x0:x0,y0:y0,nx:nx,ny:ny,cs:cs,h:cs*EARTH*Math.cos(latc*Math.PI/180)};}
// depth (m, positive down) for every cell; land / no data = 0
function fillDepth(G,samp){var D=new Float32Array(G.nx*G.ny),wx=lon2x(DATA.w);
  for(var j=0;j<G.ny;j++){var y=G.y0+(j+0.5)*G.cs;for(var i=0;i<G.nx;i++){var x=G.x0+(i+0.5)*G.cs,e=samp(x,y);
    if(e!==e)e=x<wx?-800:5;            // no data: open ocean west of the survey, land elsewhere
    D[j*G.nx+i]=e<-0.4?-e:0;}}
  return D;}

// linear wave phase speed (Hunt 1979 approximation to the dispersion relation)
function phaseSpeed(h,T){var w=2*Math.PI/T,y=w*w*h/9.81;
  var kh=Math.sqrt(y*y+y/(1+0.6667*y+0.3555*y*y+0.1608*y*y*y+0.0632*y*y*y*y+0.0218*Math.pow(y,5)+0.0065*Math.pow(y,6)));
  return w*h/kh;}

// ---------- fast marching (first-order, lazy-deletion binary heap)
// swell doesn't feel seafloor bumps much smaller than its wavelength, so the depth is smoothed over ~1/3 of a wavelength
// (measured at 10 m depth) before working out speeds; land stays land
function smoothDepth(G,D,tp){var L=tp*phaseSpeed(10,tp),r=Math.round(L/3/G.h/2.2);if(r<1)return D;
  var W=new Float32Array(D.length);for(var k=0;k<D.length;k++)W[k]=D[k]>0?D[k]:NaN;
  W=blur(blur(W,G.nx,G.ny,r),G.nx,G.ny,r);for(var k=0;k<D.length;k++)if(!(D[k]>0))W[k]=0;return W;}
function march(G,D,tp,seedT){var N=G.nx*G.ny,nx=G.nx,ny=G.ny,T=new Float32Array(N).fill(Infinity),S=new Float32Array(N),st=new Uint8Array(N),h=G.h;
  var DS=smoothDepth(G,D,tp);
  for(var k=0;k<N;k++)S[k]=D[k]>0?1/phaseSpeed(Math.max(DS[k],0.6),tp):Infinity;
  var cap=1<<16,hk=new Float64Array(cap),hi=new Int32Array(cap),hn=0;
  function push(key,idx){if(hn>=cap){cap*=2;var a=new Float64Array(cap),b=new Int32Array(cap);a.set(hk);b.set(hi);hk=a;hi=b;}
    var p=hn++;while(p>0){var q=(p-1)>>1;if(hk[q]<=key)break;hk[p]=hk[q];hi[p]=hi[q];p=q;}hk[p]=key;hi[p]=idx;}
  function pop(){var r=hi[0],key=hk[--hn],idx=hi[hn],p=0;
    while(true){var c=2*p+1;if(c>=hn)break;if(c+1<hn&&hk[c+1]<hk[c])c++;if(hk[c]>=key)break;hk[p]=hk[c];hi[p]=hi[c];p=c;}
    hk[p]=key;hi[p]=idx;return r;}
  seedT.forEach(function(s){var k=s[0];if(S[k]===Infinity)return;if(s[1]<T[k]){T[k]=s[1];}});
  for(var k=0;k<N;k++)if(T[k]<Infinity){st[k]=2;}
  function upd(k){if(st[k]===2||S[k]===Infinity)return;var i=k%nx,j=(k-i)/nx;
    var a=Math.min(i>0&&st[k-1]===2?T[k-1]:Infinity,i<nx-1&&st[k+1]===2?T[k+1]:Infinity),
        b=Math.min(j>0&&st[k-nx]===2?T[k-nx]:Infinity,j<ny-1&&st[k+nx]===2?T[k+nx]:Infinity),sh=S[k]*h,t;
    if(a===Infinity&&b===Infinity)return;
    if(Math.abs(a-b)>=sh)t=Math.min(a,b)+sh;else t=(a+b+Math.sqrt(2*sh*sh-(a-b)*(a-b)))/2;
    if(t<T[k]){T[k]=t;st[k]=1;push(t,k);}}
  for(var k=0;k<N;k++)if(st[k]===2){var i=k%nx;if(i>0)upd(k-1);if(i<nx-1)upd(k+1);if(k>=nx)upd(k-nx);if(k<N-nx)upd(k+nx);}
  while(hn>0){var k=pop();if(st[k]===2)continue;st[k]=2;var i=k%nx;
    if(i>0)upd(k-1);if(i<nx-1)upd(k+1);if(k>=nx)upd(k-nx);if(k<N-nx)upd(k+nx);}
  return {T:T,S:S};}

// unit propagation vector (grid x = east, grid y = south) for a swell coming FROM bearing dir
function propVec(dir){var b=(dir+180)*Math.PI/180;return [Math.sin(b),-Math.cos(b)];}

// ---------- rays by Snell's law -> focus (ray density relative to open water). Unlike lines along grad T, these rays
// cross each other after converging, as real wave energy does, so a caustic is a local hot spot rather than a sink.
function focus(G,D,T,S,dir,inDir){var nx=G.nx,ny=G.ny,N=nx*ny,lc=new Float32Array(N),acc=new Float32Array(N);
  for(var k=0;k<N;k++)lc[k]=S[k]<Infinity?-Math.log(S[k]):NaN;          // ln(phase speed)
  function water(x,y){var i=Math.floor(x),j=Math.floor(y);return i>=0&&j>=0&&i<nx&&j<ny&&S[j*nx+i]<Infinity;}
  // gradient of ln c at (x,y) in cell units, bilinear from central differences
  function grad(x,y){var i=Math.floor(x-0.5),j=Math.floor(y-0.5),ax=x-0.5-i,ay=y-0.5-j,gx=0,gy=0,w=0;
    for(var q=0;q<4;q++){var ii=i+(q&1),jj=j+(q>>1);if(ii<1||jj<1||ii>=nx-1||jj>=ny-1)continue;var k=jj*nx+ii;
      var l=lc[k-1],r=lc[k+1],u=lc[k-nx],d=lc[k+nx],c=lc[k];if(c!==c)continue;
      var wq=((q&1)?ax:1-ax)*((q>>1)?ay:1-ay),dx=(r===r&&l===l)?(r-l)/2:r===r?r-c:l===l?c-l:0,dy=(d===d&&u===u)?(d-u)/2:d===d?d-c:u===u?c-u:0;
      gx+=wq*dx;gy+=wq*dy;w+=wq;}
    return w>0?[gx/w,gy/w]:[0,0];}
  var SP=0.35,STEP=0.5,maxSteps=4*(nx+ny);
  function trace(x,y,dx,dy){for(var n=0;n<maxSteps;n++){if(!water(x,y))return;acc[Math.floor(y)*nx+Math.floor(x)]+=STEP;
      var g=grad(x,y),gd=g[0]*dx+g[1]*dy,ex=dx-(g[0]-gd*dx)*STEP*0.5,ey=dy-(g[1]-gd*dy)*STEP*0.5,m=Math.hypot(ex,ey);ex/=m;ey/=m;
      var mx=x+ex*STEP*0.5,my=y+ey*STEP*0.5;if(!water(mx,my))return;g=grad(mx,my);gd=g[0]*ex+g[1]*ey;
      var nx2=dx-(g[0]-gd*ex)*STEP,ny2=dy-(g[1]-gd*ey)*STEP;m=Math.hypot(nx2,ny2);
      x+=ex*STEP;y+=ey*STEP;dx=nx2/m;dy=ny2/m;}}
  // seed along every edge the swell flows in by; direction there from inDir(x,y) (plane wave offshore, coarse grid's
  // wavefront direction for the fine window)
  // real swell arrives spread over roughly +-10 degrees, which blurs caustics; rays go out in 5 directions across that
  // spread (each set 5x sparser, so the total ray count and the normalisation stay the same)
  var SPREAD=[-12,-6,0,6,12],SPk=SP*SPREAD.length;
  function seedEdge(len,pos,nin,rot){var carry=Math.random()*SPk,cr=Math.cos(rot),sr=Math.sin(rot);
    for(var s=0;s<len;s++){var p=pos(s+0.5);if(!water(p[0],p[1]))continue;var d0=inDir(p[0],p[1]);if(!d0)continue;
      var d=[d0[0]*cr-d0[1]*sr,d0[0]*sr+d0[1]*cr],f=d[0]*nin[0]+d[1]*nin[1];if(f<=0.05)continue;carry+=f;
      while(carry>=SPk){carry-=SPk;var q=pos(s+Math.random());trace(q[0]+nin[0]*0.01,q[1]+nin[1]*0.01,d[0],d[1]);}}}
  SPREAD.forEach(function(a){var r=a*Math.PI/180;
    seedEdge(nx,function(s){return [s,0.02];},[0,1],r);
    seedEdge(nx,function(s){return [s,ny-0.02];},[0,-1],r);
    seedEdge(ny,function(s){return [0.02,s];},[1,0],r);
    seedEdge(ny,function(s){return [nx-0.02,s];},[-1,0],r);});
  for(var k=0;k<N;k++)acc[k]=S[k]<Infinity&&D[k]>0?acc[k]*SP:NaN;
  var r=Math.max(2,Math.round(60/G.h*2));return blur(blur(acc,nx,ny,r),nx,ny,r);}
function blur(a,nx,ny,r){var o=new Float32Array(a.length),t=new Float32Array(a.length);
  for(var j=0;j<ny;j++)for(var i=0;i<nx;i++){var s=0,c=0;for(var d=-r;d<=r;d++){var ii=i+d;if(ii<0||ii>=nx)continue;var v=a[j*nx+ii];if(v===v){s+=v;c++;}}t[j*nx+i]=a[j*nx+i]===a[j*nx+i]&&c?s/c:NaN;}
  for(var j=0;j<ny;j++)for(var i=0;i<nx;i++){var s=0,c=0;for(var d=-r;d<=r;d++){var jj=j+d;if(jj<0||jj>=ny)continue;var v=t[jj*nx+i];if(v===v){s+=v;c++;}}o[j*nx+i]=t[j*nx+i]===t[j*nx+i]&&c?s/c:NaN;}
  return o;}
// focus field -> RGBA: blue where waves spread out / sheltered, orange-red where they converge
function focusRGBA(F){var o=new Uint8ClampedArray(F.length*4);
  for(var k=0;k<F.length;k++){var r=F[k],p=k*4;if(r!==r)continue;
    if(r<1){var a=Math.min(1,(1-r)/0.75);o[p]=60;o[p+1]=110;o[p+2]=255;o[p+3]=Math.round(a*a*170);}
    else{var a=Math.min(1,(r-1)/1.2);o[p]=255;o[p+1]=Math.round(150-90*a);o[p+2]=40;o[p+3]=Math.round(Math.sqrt(a)*a*210);}}
  return o;}

// ---------- crest lines: contours of T at every period/PHASES, chained into polylines
function crests(G,D,T,F,tp,minDepth){var nx=G.nx,ny=G.ny,dl=tp/PHASES,pts=new Map(),px=[],py=[],nb=[],out=[];
  function key(e,l){return e*8192+((l%8192)+8192)%8192;}
  function pt(e,l,x,y){var k=key(e,l),p=pts.get(k);if(p===undefined){p=px.length;pts.set(k,p);px.push(x);py.push(y);nb.push(-1,-1);levelOf.push(l);}return p;}
  var levelOf=[];
  function link(a,b){if(nb[2*a]<0)nb[2*a]=b;else nb[2*a+1]=b;if(nb[2*b]<0)nb[2*b]=a;else nb[2*b+1]=a;}
  for(var j=0;j<ny-1;j++)for(var i=0;i<nx-1;i++){var k=j*nx+i,a=T[k],b=T[k+1],c=T[k+nx+1],d=T[k+nx];
    if(!(a<Infinity&&b<Infinity&&c<Infinity&&d<Infinity))continue;
    if(D[k]<minDepth||D[k+1]<minDepth||D[k+nx]<minDepth||D[k+nx+1]<minDepth)continue;
    // no swell energy gets here (enclosed bays, deep shadow behind a point): no crest lines
    if(!(F[k]>0.12&&F[k+1]>0.12&&F[k+nx]>0.12&&F[k+nx+1]>0.12))continue;
    var lo=Math.min(a,b,c,d),hi=Math.max(a,b,c,d),l0=Math.ceil(lo/dl),l1=Math.floor(hi/dl);
    if(hi-lo>tp*1.5)continue;                       // a kink where two wave fronts meet: skip rather than draw a fan
    var eT=2*k,eL=2*k+1,eR=2*(k+1)+1,eB=2*(k+nx),x=i+0.5,y=j+0.5;
    for(var l=l0;l<=l1;l++){var L=l*dl,c4=[];
      if((a<L)!==(b<L))c4.push(pt(eT,l,x+(L-a)/(b-a),y));
      if((b<L)!==(c<L))c4.push(pt(eR,l,x+1,y+(L-b)/(c-b)));
      if((d<L)!==(c<L))c4.push(pt(eB,l,x+(L-d)/(c-d),y+1));
      if((a<L)!==(d<L))c4.push(pt(eL,l,x,y+(L-a)/(d-a)));
      if(c4.length===2)link(c4[0],c4[1]);
      else if(c4.length===4){if((a+b+c+d)/4<L===(a<L)){link(c4[0],c4[1]);link(c4[2],c4[3]);}else{link(c4[0],c4[3]);link(c4[1],c4[2]);}}}}
  var n=px.length,seen=new Uint8Array(n);
  function walk(s){var path=[],p=s,prev=-1;while(p>=0&&!seen[p]){seen[p]=1;path.push(p);var q=nb[2*p]!==prev?nb[2*p]:nb[2*p+1];
      if(q===prev&&nb[2*p]===nb[2*p+1])q=-1;prev=p;p=q;}
    if(path.length<3)return;var lvl=levelOf[s],m=Math.floor(lvl/PHASES),rk=0;while(rk<3&&m%2===0&&m!==0){rk++;m/=2;}
    var f=new Float32Array(path.length*2);
    for(var t=0;t<path.length;t++){var q=path[t];f[2*t]=x2lon(G.x0+px[q]*G.cs);f[2*t+1]=y2lat(G.y0+py[q]*G.cs);}
    out.push({p:f,ph:((lvl%PHASES)+PHASES)%PHASES,rk:rk});}
  for(var p=0;p<n;p++)if(!seen[p]&&(nb[2*p]<0||nb[2*p+1]<0))walk(p);
  for(var p=0;p<n;p++)if(!seen[p])walk(p);
  return out;}

// ---------- direction arrows: every `step` cells, the local travel direction (bearing, degrees) and the focus value there.
// rk = how coarse a grid the point also belongs to (0..3), so zoomed-out views can show every 2nd/4th/8th arrow.
// each swell (slot) gets its own staggered grid so arrows of different swells don't sit on top of each other
function arrows(G,D,T,F,step,minDepth,slot){var nx=G.nx,ny=G.ny,o=[],ox=slot?Math.round(step/2):0,oy=slot===1?Math.round(step/2):0;
  for(var j=step+oy;j<ny-step;j+=step)for(var i=step+ox;i<nx-step;i+=step){var k=j*nx+i;
    if(!(T[k]<Infinity)||D[k]<minDepth||!(F[k]>0.06))continue;
    var l=T[k-1],r=T[k+1],u=T[k-nx],d=T[k+nx];if(!(l<Infinity&&r<Infinity&&u<Infinity&&d<Infinity))continue;
    var gx=r-l,gy=d-u;if(!(gx||gy))continue;
    var a=(i-ox)/step,b=(j-oy)/step,rk=0;while(rk<3&&a%2===0&&b%2===0){rk++;a/=2;b/=2;}
    o.push(x2lon(G.x0+(i+0.5)*G.cs),y2lat(G.y0+(j+0.5)*G.cs),(Math.atan2(gx,-gy)*180/Math.PI+360)%360,F[k],rk);}
  return new Float32Array(o);}

// ---------- solving
var coarseCache={},coarseG=null,coarseD=null,fineCache={};
function coarseGrid(){if(coarseG)return Promise.resolve();
  var x0=lon2x(COARSE.w),x1=lon2x(COARSE.e),y0=lat2y(COARSE.n),y1=lat2y(COARSE.s),latc=(COARSE.n+COARSE.s)/2,
      cs=COARSE.m/(EARTH*Math.cos(latc*Math.PI/180)),G=makeGrid(x0,y0,Math.round((x1-x0)/cs),Math.round((y1-y0)/cs),cs,latc);
  return sampler(10,x0,y0,x1,y1).then(function(s){coarseG=G;coarseD=fillDepth(G,s);});}
function planeSeeds(G,D,dir,tp){var p=propVec(dir),c0=phaseSpeed(4000,tp),seeds=[],nx=G.nx,ny=G.ny;
  function add(i,j){var k=j*nx+i;if(D[k]>0)seeds.push([k,((i+0.5)*p[0]+(j+0.5)*p[1])*G.h/c0]);}
  if(p[0]>0.02)for(var j=0;j<ny;j++)add(0,j);
  if(p[0]<-0.02)for(var j=0;j<ny;j++)add(nx-1,j);
  if(p[1]>0.02)for(var i=0;i<nx;i++)add(i,0);
  if(p[1]<-0.02)for(var i=0;i<nx;i++)add(i,ny-1);
  return seeds;}
function solveCoarse(dir,tp){var k=dir+'|'+tp;if(coarseCache[k])return coarseCache[k];
  var G=coarseG,D=coarseD,M=march(G,D,tp,planeSeeds(G,D,dir,tp)),T=M.T,p=propVec(dir),F=focus(G,D,T,M.S,dir,function(){return p;});
  var r={T:T,F:F};coarseCache[k]=r;var ks=Object.keys(coarseCache);if(ks.length>6)delete coarseCache[ks[0]];return r;}
function sampleT(G,T,x,y){var fx=(x-G.x0)/G.cs-0.5,fy=(y-G.y0)/G.cs-0.5,i=Math.floor(fx),j=Math.floor(fy),ax=fx-i,ay=fy-j;
  if(i<0||j<0||i>=G.nx-1||j>=G.ny-1)return Infinity;var k=j*G.nx+i,v=[T[k],T[k+1],T[k+G.nx],T[k+G.nx+1]],w=[(1-ax)*(1-ay),ax*(1-ay),(1-ax)*ay,ax*ay],s=0,ws=0;
  for(var q=0;q<4;q++)if(v[q]<Infinity){s+=v[q]*w[q];ws+=w[q];}return ws>0.3?s/ws:Infinity;}
var fineDepth={};
function fineGrid(cx,cy){var k=cx.toFixed(5)+','+cy.toFixed(5);if(fineDepth[k])return fineDepth[k];
  var latc=y2lat(cy),cs=FINE_M/(EARTH*Math.cos(latc*Math.PI/180)),x0=cx-cs*FINE_N/2,y0=cy-cs*FINE_N/2,G=makeGrid(x0,y0,FINE_N,FINE_N,cs,latc);
  // outside the coarse grid there's nothing to bring the swell in: treat as land
  var cx0=coarseG.x0,cx1=coarseG.x0+coarseG.nx*coarseG.cs,cy0=coarseG.y0,cy1=coarseG.y0+coarseG.ny*coarseG.cs;
  var pr=sampler(12,Math.max(x0,lon2x(DATA.w)),Math.max(y0,lat2y(DATA.n)),Math.min(x0+cs*FINE_N,lon2x(DATA.e)),Math.min(y0+cs*FINE_N,lat2y(DATA.s))).then(function(s){
    var D=fillDepth(G,function(x,y){if(x<cx0||x>cx1||y<cy0||y>cy1)return NaN;return s(x,y);});
    for(var j=0;j<G.ny;j++)for(var i=0;i<G.nx;i++){var x=G.x0+(i+0.5)*cs,y=G.y0+(j+0.5)*cs;if(x<cx0||x>cx1||y<cy0||y>cy1)D[j*G.nx+i]=0;}
    return {G:G,D:D};});
  fineDepth[k]=pr;var ks=Object.keys(fineDepth);if(ks.length>3)delete fineDepth[ks[0]];return pr;}
function solveFine(cx,cy,dir,tp,C){return fineGrid(cx,cy).then(function(g){var G=g.G,D=g.D,nx=G.nx,ny=G.ny,seeds=[],e=G.cs*2;
  // seed the fine grid's edges from the coarse travel times, but only where the swell flows INTO the window; edges it runs
  // along or leaves by are left free, otherwise they'd act as extra wave sources and leave seams in the result
  function seed(i,j,ni,nj){var x=G.x0+(i+0.5)*G.cs,y=G.y0+(j+0.5)*G.cs,t=sampleT(coarseG,C.T,x,y);if(t===Infinity)return;
    var gx=sampleT(coarseG,C.T,x+e,y)-sampleT(coarseG,C.T,x-e,y),gy=sampleT(coarseG,C.T,x,y+e)-sampleT(coarseG,C.T,x,y-e),m=Math.hypot(gx,gy);
    if(!(m>0)||m===Infinity){var p=propVec(dir);gx=p[0];gy=p[1];m=1;}
    if((gx*ni+gy*nj)/m>0.15)seeds.push([j*nx+i,t]);}
  for(var i=0;i<nx;i++){seed(i,0,0,1);seed(i,ny-1,0,-1);}
  for(var j=1;j<ny-1;j++){seed(0,j,1,0);seed(nx-1,j,-1,0);}
  var M=march(G,D,tp,seeds),T=M.T,p=propVec(dir);
  var F=focus(G,D,T,M.S,dir,function(x,y){var X=G.x0+x*G.cs,Y=G.y0+y*G.cs,gx=sampleT(coarseG,C.T,X+e,Y)-sampleT(coarseG,C.T,X-e,Y),gy=sampleT(coarseG,C.T,X,Y+e)-sampleT(coarseG,C.T,X,Y-e),m=Math.hypot(gx,gy);
    return m>0&&m<Infinity?[gx/m,gy/m]:p;});
  return {G:G,D:D,T:T,F:F};});}

function bounds(G){return [[x2lon(G.x0),y2lat(G.y0)],[x2lon(G.x0+G.nx*G.cs),y2lat(G.y0)],[x2lon(G.x0+G.nx*G.cs),y2lat(G.y0+G.ny*G.cs)],[x2lon(G.x0),y2lat(G.y0+G.ny*G.cs)]];}

onmessage=function(ev){var m=ev.data;
  if(m.type==='init'){TILE_BASE=m.base;m.index.forEach(function(k){IDX[k]=1;});return;}
  if(m.type==='solve'){
    coarseGrid().then(function(){var t0=Date.now(),C=solveCoarse(m.dir,m.tp),res={type:'solved',id:m.id,dir:m.dir,tp:m.tp,phases:PHASES};
      if(m.coarse){res.coarse={arrows:arrows(coarseG,coarseD,C.T,C.F,4,2,m.slot),F:C.F,nx:coarseG.nx,ny:coarseG.ny,bounds:bounds(coarseG)};}
      if(!m.fine){res.ms=Date.now()-t0;postMessage(res);return;}
      return solveFine(m.fine[0],m.fine[1],m.dir,m.tp,C).then(function(f){
        res.fine={arrows:arrows(f.G,f.D,f.T,f.F,8,1,m.slot),F:f.F,nx:f.G.nx,ny:f.G.ny,bounds:bounds(f.G),center:m.fine};
        res.ms=Date.now()-t0;postMessage(res);});
    }).catch(function(e){postMessage({type:'error',id:m.id,msg:String(e&&e.stack||e)});});}
};
