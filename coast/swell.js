// SD3D: swell on top of the depth map.
//   * Swell components: measured now at a CDIP buoy (its spectrum split into separate swells), and forecast from the
//     CDIP MOP model at the same spot (swell and wind swell), stepping through the next ~4 days.
//   * Wave height layer: CDIP MOP nearshore model, 100 m grid, already includes island shadowing and shoaling.
//   * Swell arrows: still arrows per swell, bending with the seafloor (wave-worker.js); size = how much reaches each spot.
//   * Shelter: where reefs and points block / spread (blue) or focus (orange) the swells, all swells combined.
//   * What-if: any direction / period, to see which spots stay sheltered.
// All data comes straight from CDIP's public THREDDS server (it allows browser access); nothing is stored.
(function(){
var CDIP='https://thredds.cdip.ucsd.edu/thredds/dodsC/cdip/';
var MOPG=CDIP+'model/MOP_grids/D_0.001_';            // San Diego grid, 0.001 deg (~100 m)
var G0={lat:32.5,lon:-117.599,d:0.001},I0=120,I1=780,J0=139,J1=429,SH=2,SD=4;   // rows/cols we use (map area), strides
var NR=Math.floor((I1-I0)/SH)+1,NC=Math.floor((J1-J0)/SH)+1,NR4=Math.floor((I1-I0)/SD)+1,NC4=Math.floor((J1-J0)/SD)+1;
var DEEP='[430][207]';                                 // grid cell at the Torrey Pines Outer buoy, ~550 m deep
var BUOYS=[{id:'100',name:'Torrey Pines Outer'},{id:'191',name:'Point Loma South'}];
var COLORS=[[255,255,255],[255,206,92],[130,225,255]];
var FT=3.28084,PH=10;
var $=function(id){return document.getElementById(id);};

// ---------- small helpers
var DIRS=['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
function dirName(d){return DIRS[Math.round(((d%360)+360)%360/22.5)%16];}
function ft(m){var f=m*FT;return f<10?f.toFixed(1):Math.round(f)+'';}
var TZ='America/Los_Angeles';
function when(t,withDay){var d=new Date(t*1000);
  return d.toLocaleString('en-US',{timeZone:TZ,weekday:withDay?'short':undefined,hour:'numeric',minute:withDay?undefined:'2-digit'}).replace(':00','');}
// OPeNDAP binary (.dods): text header, then each requested array as XDR (count, count, big-endian values) in header order
function dods(url){return fetch(url).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.arrayBuffer();}).then(function(buf){
  var u8=new Uint8Array(buf),mark=[10,68,97,116,97,58,10],at=-1;     // "\nData:\n"
  for(var i=0;i<u8.length-7&&at<0;i++){var ok=true;for(var k=0;k<7;k++)if(u8[i+k]!==mark[k]){ok=false;break;}if(ok)at=i;}
  var head=new TextDecoder().decode(u8.subarray(0,at)),dv=new DataView(buf),o=at+7,out={},re=/(Float32|Float64|Int32|Int16|Byte|UInt16|UInt32)\s+(\w+)\[/g,m;
  while((m=re.exec(head))){var n=dv.getInt32(o);o+=8;var a,ty=m[1];
    if(ty==='Byte'){a=new Uint8Array(buf.slice(o,o+n));o+=Math.ceil(n/4)*4;}
    else if(ty==='Float64'){a=new Float64Array(n);for(var i=0;i<n;i++)a[i]=dv.getFloat64(o+i*8);o+=n*8;}
    else{a=new Float32Array(n);for(var i=0;i<n;i++)a[i]=ty==='Float32'?dv.getFloat32(o+i*4):ty==='Int32'?dv.getInt32(o+i*4):dv.getInt32(o+i*4);o+=n*4;}
    out[m[2]]=a;}
  return out;});}
function q(s){return s.replace(/\[/g,'%5B').replace(/\]/g,'%5D');}

// ---------- split a buoy spectrum into separate swells: peaks of energy vs frequency, split at the valleys between them
// (and where the direction jumps), each part's height from its energy, period from its peak, direction energy-weighted
function partition(f,bw,E,dir){var n=f.length,S=new Float32Array(n),use=[];
  for(var i=0;i<n;i++)S[i]=(E[Math.max(0,i-1)]+2*E[i]+E[Math.min(n-1,i+1)])/4;
  for(var i=0;i<n;i++)if(f[i]>=0.04&&f[i]<=0.33&&E[i]>=0)use.push(i);
  var mx=0;use.forEach(function(i){mx=Math.max(mx,S[i]);});
  var peaks=use.filter(function(i){return S[i]>=0.04*mx&&(i===use[0]||S[i]>=S[i-1])&&(i===use[use.length-1]||S[i]>S[i+1]);});
  // valley between neighbouring peaks
  var cuts=[];for(var p=1;p<peaks.length;p++){var a=peaks[p-1],b=peaks[p],v=a;for(var i=a;i<=b;i++)if(S[i]<S[v])v=i;
    var ad=Math.abs(((dir[a]-dir[b]+540)%360)-180),deep=S[v]<0.75*Math.min(S[a],S[b]);
    if(deep||ad>30)cuts.push(v);}
  var parts=[],start=use[0];cuts.concat([use[use.length-1]+1]).forEach(function(c){parts.push([start,c]);start=c;});
  var out=parts.map(function(pr){var e=0,cs=0,sn=0,pk=pr[0];
    for(var i=pr[0];i<pr[1];i++){if(use.indexOf(i)<0)continue;var w=E[i]*bw[i];e+=w;cs+=w*Math.cos(dir[i]*Math.PI/180);sn+=w*Math.sin(dir[i]*Math.PI/180);if(E[i]>E[pk])pk=i;}
    var tp=1/f[pk];return {hs:4*Math.sqrt(e),tp:tp,dir:(Math.atan2(sn,cs)*180/Math.PI+360)%360,kind:tp>=10?'swell':'wind swell'};});
  return out.filter(function(c){return c.hs>=0.1;}).sort(function(a,b){return b.hs-a.hs;}).slice(0,3);}

// ---------- data
var S={times:[],sel:0,comps:{},frames:{},now:null,err:null,wi:false,wiDir:270,wiTp:14,lay:{crest:true,hs:false,focus:false},only:-1};   // only: which swell is shown on the map (-1 = all)
function loadBuoy(k){var b=BUOYS[k];if(!b)return Promise.reject(new Error('no buoy'));var u=CDIP+'realtime/'+b.id+'p1_rt.nc';
  return fetch(u+'.dds').then(function(r){return r.text();}).then(function(t){var n=+(t.match(/waveTime\[waveTime = (\d+)\]/)||[])[1];if(!n)throw new Error('no data');var i=n-1;
    return dods(q(u+'.dods?waveTime['+i+'],waveFrequency,waveBandwidth,waveEnergyDensity.waveEnergyDensity['+i+'][0:1:63],waveMeanDirection.waveMeanDirection['+i+'][0:1:63]'));})
  .then(function(d){var t=d.waveTime[0];if(Date.now()/1000-t>4*3600)throw new Error('stale');
    var c=partition(d.waveFrequency,d.waveBandwidth,d.waveEnergyDensity,d.waveMeanDirection);if(!c.length)throw new Error('flat');
    return {t:t,comps:c,src:b.name+' buoy'};})
  .catch(function(){return loadBuoy(k+1);});}
// forecast at the deep-water cell: swell-only grid + swell-and-sea grid -> swell + wind swell
function loadDeep(){var v=function(g){return dods(q(MOPG+g+'.nc.dods?waveTime,waveHs.waveHs[0:1:15]'+DEEP+',waveTp.waveTp[0:1:15]'+DEEP+',waveDp.waveDp[0:1:15]'+DEEP));};
  return Promise.all([v('forecast'),v('seaswellfc')]).then(function(r){var sw=r[0],to=r[1],out=[];
    for(var k=0;k<to.waveTime.length;k++){var c=[],hs=sw.waveHs[k];
      if(hs>0)c.push({hs:hs,tp:sw.waveTp[k],dir:sw.waveDp[k],kind:sw.waveTp[k]>=10?'swell':'wind swell'});
      var sea=Math.sqrt(Math.max(0,to.waveHs[k]*to.waveHs[k]-(hs>0?hs*hs:0)));
      if(sea>=0.12&&Math.abs(((to.waveDp[k]-(c[0]?c[0].dir:999)+540)%360)-180)>12)c.push({hs:sea,tp:Math.min(to.waveTp[k],to.waveTp[k]<10?to.waveTp[k]:8),dir:to.waveDp[k],kind:'wind swell'});
      c.sort(function(a,b){return b.hs-a.hs;});out.push({t:to.waveTime[k],comps:c});}
    return out;});}
function nowcastTime(){return dods(q(MOPG+'seaswellnc.nc.dods?waveTime')).then(function(d){var t=d.waveTime;return {t:t[t.length-1],i:t.length-1};});}
// one map frame of the nearshore model: height every 200 m, period and direction every 400 m
function frame(tt){var key=tt.file+tt.i;if(!S.frames[key]){
  var c='['+tt.i+']['+I0+':'+SH+':'+I1+']['+J0+':'+SH+':'+J1+']',c4='['+tt.i+']['+I0+':'+SD+':'+I1+']['+J0+':'+SD+':'+J1+']';
  S.frames[key]=dods(q(MOPG+tt.file+'.nc.dods?waveHs.waveHs'+c+',waveTp.waveTp'+c4+',waveDp.waveDp'+c4)).then(function(d){return {hs:d.waveHs,tp:d.waveTp,dp:d.waveDp};});
  S.frames[key].catch(function(){delete S.frames[key];});}
  return S.frames[key];}

function start(){var b=loadBuoy(0).catch(function(){return null;}),dp=loadDeep().catch(function(){return null;}),nc=nowcastTime().catch(function(){return null;});
  Promise.all([b,dp,nc]).then(function(r){var bu=r[0],fc=r[1]||[],nw=r[2],now=Date.now()/1000,times=[];
    var nowC=bu?bu.comps:(fc.length?fc.reduce(function(a,x){return Math.abs(x.t-now)<Math.abs(a.t-now)?x:a;}).comps:[]);
    times.push({now:true,t:bu?bu.t:nw?nw.t:now,comps:nowC,src:bu?bu.src:'CDIP MOP model',file:nw?'seaswellnc':'seaswellfc',
      i:nw?nw.i:Math.max(0,fc.findIndex(function(x){return x.t>now-3*3600;}))});
    fc.forEach(function(x,k){if(x.t>now+2*3600)times.push({t:x.t,comps:x.comps,file:'seaswellfc',i:k});});
    S.times=times;if(!bu&&!fc.length&&!nw)S.err='Couldn\u2019t reach CDIP for swell data right now. What-if still works.';
    $('swT').max=times.length-1;$('tRow').hidden=times.length<2;select(0);});}

// ---------- UI: compass, list, time
var compass=$('compass');
function drawCompass(cs){var h='<g id="cg"><circle r="44" fill="none" stroke="currentColor" stroke-opacity=".25"/>';
  for(var a=0;a<360;a+=30){var r1=a%90?40:37,x=Math.sin(a*Math.PI/180),y=-Math.cos(a*Math.PI/180);h+='<line x1="'+x*r1+'" y1="'+y*r1+'" x2="'+x*44+'" y2="'+y*44+'" stroke="currentColor" stroke-opacity=".35"/>';}
  h+='<text x="0" y="-27" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor" opacity=".7">N</text>';
  // shoreline hint: San Diego coast faces west, land to the east
  h+='<path d="M8 -42 Q 2 -10 6 6 Q 9 22 4 42" fill="none" stroke="#c9b48a" stroke-width="2" stroke-opacity=".55"/>';
  cs.forEach(function(c,i){var op=S.wi||S.only<0||S.only===i?1:0.3,a=c.dir*Math.PI/180,x=Math.sin(a),y=-Math.cos(a),L=Math.min(34,10+c.hs*FT*5),r0=44,r1=44-L,col='rgb('+COLORS[i].join(',')+')',
      bx=x*r1,by=y*r1,px=-y,py=x,w=4+Math.min(4,c.hs*FT);
    h+='<g opacity="'+op+'"><line x1="'+x*r0+'" y1="'+y*r0+'" x2="'+(x*(r1+5))+'" y2="'+(y*(r1+5))+'" stroke="'+col+'" stroke-width="'+(1.5+Math.min(3,c.hs*FT*0.6))+'" stroke-linecap="round" style="filter:drop-shadow(0 0 1px #000)"/>';
    h+='<path d="M'+bx+' '+by+' L'+(x*(r1+9)+px*w)+' '+(y*(r1+9)+py*w)+' L'+(x*(r1+9)-px*w)+' '+(y*(r1+9)-py*w)+'Z" fill="'+col+'" style="filter:drop-shadow(0 0 1px #000)"/></g>';});
  compass.innerHTML=h+'</g>';turnCompass();}
function turnCompass(){var g=$('cg');if(g)g.setAttribute('transform','rotate('+(-map.getBearing())+')');}
map.on('rotate',turnCompass);
function comps(){var t=S.times[S.sel];return S.wi?[{hs:1,tp:S.wiTp,dir:S.wiDir,kind:'what-if'}]:t?t.comps:[];}
function render(){var t=S.times[S.sel],cs=comps();drawCompass(cs);
  if(cs.length)swellRows(cs.map(function(c){return {col:sevColor(c.hs*FT*MAXF),hs:c.hs*FT,mx:c.hs*FT*MAXF,tp:c.tp,dir:c.dir};}),'Offshore');
  else{$('swCap').textContent='';$('swList').innerHTML='<div class="none">'+(S.err||(S.times.length?'Flat: no swell to speak of.':'Loading swell…'))+'</div>';}
  var top=cs[0];$('swSum').innerHTML=S.wi?'What-if: '+dirName(S.wiDir)+' · '+S.wiTp+' s':top?ft(top.hs)+' ft · '+Math.round(top.tp)+' s · '+dirName(top.dir)+(cs.length>1?' +'+(cs.length-1):''):S.err?'no data':'loading…';
  $('swSrc').innerHTML=!t?'':(t.now?t.src+' · '+when(t.t):'CDIP forecast')+' · <a href="https://cdip.ucsd.edu" target="_blank" rel="noopener">CDIP</a>';
  $('swTv').textContent=!t||t.now?'Now':when(t.t,true);
  $('wiDirV').textContent=dirName(S.wiDir)+' '+S.wiDir+'°';$('wiTpV').textContent=S.wiTp+' s';
  $('hsKey').hidden=!(S.lay.hs&&!S.wi);$('lyHs').disabled=S.wi;$('fcKey').hidden=!S.lay.focus;}
// one tidy row per swell: severity dot, height, max wave, period, direction
function swellRows(r,cap){$('swCap').textContent=cap;
  $('swList').innerHTML=r.map(function(o){return '<div class="sr"><i style="background:'+o.col+'"></i><b>'+(o.hs<10?o.hs.toFixed(1):Math.round(o.hs))+' ft</b><span>max '+Math.round(o.mx)+'</span><span>'+Math.round(o.tp)+' s</span><span>'+dirName(o.dir)+' '+Math.round(o.dir)+'°</span></div>';}).join('');}
function select(k){S.sel=k;var n=comps().length;if(S.only>=n)S.only=0;render();loadFrame();solveAll();}
// pick which swell the arrows, shelter colours and tap readout show
$('swList').addEventListener('click',function(e){var b=e.target.closest('button[data-i]');if(!b)return;var i=+b.dataset.i;
  S.only=i;render();shelterKey={};updateShelter();pushDeck();showFocus();drawPointer();});
function shown(i){return S.wi||S.only<0||S.only===i;}
$('swT').addEventListener('input',function(){select(+this.value);});
$('swT').addEventListener('change',function(){this.blur();});
function press(id,on){$(id).setAttribute('aria-pressed',on);}
$('lyCrest').onclick=function(){S.lay.crest=!S.lay.crest;press('lyCrest',S.lay.crest);$('sevKey').hidden=!S.lay.crest;drawPointer();};
$('lyHs').onclick=function(){S.lay.hs=!S.lay.hs;press('lyHs',S.lay.hs);showHs();render();};
$('lyFocus').onclick=function(){S.lay.focus=!S.lay.focus;press('lyFocus',S.lay.focus);showFocus();render();};
$('lyWi').onclick=function(){S.wi=!S.wi;press('lyWi',S.wi);$('wiRows').hidden=!S.wi;$('tRow').hidden=S.wi||S.times.length<2;
  showHs();showFocus();render();solveAll();};
var wiT=0;function wiInput(){S.wiDir=+$('wiDir').value;S.wiTp=+$('wiTp').value;render();clearTimeout(wiT);wiT=setTimeout(solveAll,180);}
$('wiDir').addEventListener('input',wiInput);$('wiTp').addEventListener('input',wiInput);
$('wiDir').addEventListener('change',function(){this.blur();});$('wiTp').addEventListener('change',function(){this.blur();});
var phone=matchMedia('(max-width:640px), (pointer:coarse) and (max-height:500px)').matches;
var swOn=true;try{swOn=localStorage.getItem('swellOn')!=='0';}catch(e){}
function setSwell(on){swOn=on;$('swell').hidden=!on;$('tgSwell').setAttribute('aria-pressed',on);S.lay.crest=on;if(typeof drawPointer==='function')drawPointer();try{localStorage.setItem('swellOn',on?'1':'0');}catch(e){}}
$('tgSwell').onclick=function(){setSwell(!swOn);};
function openCard(on){$('swell').classList.toggle('closed',!on);$('swHead').setAttribute('aria-expanded',on);}
openCard(false);   // starts collapsed (phones and desktop); tap the header to open
$('swHead').onclick=function(){openCard($('swell').classList.contains('closed'));};

// layers can only be added once the map style has loaded
// (checks the style itself, not the 'load' event, which waits for every outside tile server to answer)
function whenStyle(fn){if(map.style&&map.style._loaded&&map.getLayer('mpafill'))fn();else setTimeout(function(){whenStyle(fn);},250);}
// ---------- wave height layer (MOP grid -> image in map projection, so it lines up exactly)
// warm colours that fade out where waves are small, so sheltered water keeps its depth colours and exposed water glows
var HS_STOPS=[[0,[110,60,190,0]],[1,[140,70,205,0.12]],[2,[190,70,190,0.24]],[3,[235,80,140,0.34]],[4,[250,120,80,0.42]],[6,[255,180,60,0.52]],[9,[255,240,160,0.62]]];
function hsColor(f){var a=HS_STOPS[0],b=a;for(var i=0;i<HS_STOPS.length;i++){if(HS_STOPS[i][0]<=f)a=HS_STOPS[i];if(HS_STOPS[i][0]>=f){b=HS_STOPS[i];break;}b=HS_STOPS[i];}
  var t=b[0]>a[0]?(f-a[0])/(b[0]-a[0]):0;return [0,1,2,3].map(function(k){var v=a[1][k]+(b[1][k]-a[1][k])*t;return k<3?Math.round(v):Math.round(v*255);});}
$('hsBar').style.background='linear-gradient(90deg,'+HS_STOPS.map(function(s){return 'rgba('+s[1].slice(0,3).join(',')+','+Math.min(1,0.15+s[1][3]*1.4)+') '+(s[0]/9*100)+'%';}).join(',')+')';
$('hsMax').textContent='0 – 9+ ft';
function mercY(lat){var s=Math.sin(lat*Math.PI/180);return 0.5-Math.log((1+s)/(1-s))/(4*Math.PI);}
function mercLat(y){var n=Math.PI-2*Math.PI*y;return 180/Math.PI*Math.atan(0.5*(Math.exp(n)-Math.exp(-n)));}
var HB={w:G0.lon+(J0-0.5*SH)*G0.d,e:G0.lon+(J1+0.5*SH)*G0.d,s:G0.lat+(I0-0.5*SH)*G0.d,n:G0.lat+(I1+0.5*SH)*G0.d},curFrame=null,hsUrl=null;
function drawHs(fr){var H=NR*2,W=NC,c=document.createElement('canvas');c.width=W;c.height=H;var g=c.getContext('2d'),img=g.createImageData(W,H),o=img.data;
  var y0=mercY(HB.n),y1=mercY(HB.s);
  for(var r=0;r<H;r++){var lat=mercLat(y0+(r+0.5)/H*(y1-y0)),gi=Math.round((lat-G0.lat)/G0.d),ri=Math.round((gi-I0)/SH);if(ri<0||ri>=NR)continue;
    for(var cc=0;cc<W;cc++){var v=fr.hs[ri*NC+cc],p=(r*W+cc)*4;if(!(v>=0))continue;var col=hsColor(v*FT);o[p]=col[0];o[p+1]=col[1];o[p+2]=col[2];o[p+3]=col[3];}}
  g.putImageData(img,0,0);return new Promise(function(res){c.toBlob(function(b){res(URL.createObjectURL(b));});});}
function hsCoords(){return [[HB.w,HB.n],[HB.e,HB.n],[HB.e,HB.s],[HB.w,HB.s]];}
var frameFailed=false;
function loadFrame(){var t=S.times[S.sel];if(!t)return;var k=S.sel;curFrame=null;frameFailed=false;   // never read the old time's waves
  frame(t).then(function(fr){if(S.sel!==k)return;curFrame=fr;showWaves();return drawHs(fr).then(function(url){if(S.sel!==k)return;
    whenStyle(function(){var src=map.getSource('mophs');if(src)src.updateImage({url:url,coordinates:hsCoords()});
    else map.addSource('mophs',{type:'image',url:url,coordinates:hsCoords()}),map.addLayer({id:'mophs',type:'raster',source:'mophs',paint:{'raster-opacity':1,'raster-fade-duration':0,'raster-resampling':'linear'}},'mpafill');
    if(hsUrl)setTimeout(URL.revokeObjectURL.bind(URL,hsUrl),2000);hsUrl=url;showHs();});});},
    function(){if(S.sel===k){frameFailed=true;showWaves();}})   // CDIP out of reach: fall back to our own estimate
  .catch(function(){});}
function showHs(){if(map.getLayer('mophs'))map.setLayoutProperty('mophs','visibility',S.lay.hs&&!S.wi?'visible':'none');}

// ---------- swell lines + focus (worker)
var W=new Worker('wave-worker.js?v=13'),reqId=0,want={},have={};    // per swell slot: wanted scenario / latest result
var ready=IDX.then(function(s){W.postMessage({type:'init',base:new URL(TB+'t/',location.href).href,index:Object.keys(s)});});   // solves wait for this
var DATA={w:-117.46,e:-117.17,s:32.62,n:33.28};
function lon2x(l){return (l+180)/360;}
// where the pointer reads: screen centre on phones; on desktop ~22% of the height above centre, found at sea level
// where the pointer reads. Phones: screen centre. Desktop: wherever it was dragged to (kept as a fraction of the window,
// remembered), by default ~22% of the height above centre; read at sea level under that screen spot
var ptrPos=null;try{ptrPos=JSON.parse(localStorage.getItem('swellPtr')||'null');}catch(e){}
function isPhone(){return matchMedia('(max-width:640px), (pointer:coarse) and (max-height:500px)').matches;}
function pointerSpot(){var el=map.getContainer(),W=el.clientWidth,H=el.clientHeight,x=W/2,y=H/2;
  if(isPhone()){
    // phones: the needle stays put in the top-left corner, just under the swell box
    var sw=$('swell').getBoundingClientRect();x=80;y=Math.min(H-200,(sw.height?sw.bottom:60)+90);
    return {x:x,y:y,ll:map.transform.screenPointToLocation(new maplibregl.Point(x,y))};}
  if(!isPhone()){if(ptrPos){x=Math.max(30,Math.min(W-30,ptrPos[0]*W));y=Math.max(30,Math.min(H-30,ptrPos[1]*H));}else y=H/2-Math.round(H*0.22);}
  var ll=(x===W/2&&y===H/2)?map.getCenter():map.transform.screenPointToLocation(new maplibregl.Point(x,y));
  return {x:x,y:y,ll:ll};}
function fineCenter(){var z=map.getZoom(),c=isPhone()?map.getCenter():pointerSpot().ll;if(z<12)return null;
  if(c.lng<DATA.w-0.03||c.lng>DATA.e||c.lat<DATA.s||c.lat>DATA.n)return null;
  var step=0.015;return [Math.round(c.lng/step)*step,Math.round(c.lat/step)*step];}
var queue=[],busy=false;
function solveAll(){var cs=comps().filter(function(c){return c.hs>=0.12&&c.tp>=5;}).slice(0,3),fc=fineCenter();
  want={n:cs.length};cs.forEach(function(c,i){var dir=Math.round(c.dir/2)*2,tp=Math.round(c.tp*2)/2;want[i]={dir:dir,tp:tp,fc:fc,hs:c.hs,tp0:c.tp,dir0:c.dir};});
  for(var i=0;i<3;i++)if(!want[i])delete have[i];
  queue=[];for(var i=0;i<cs.length;i++){var w=want[i],h=have[i],sameS=h&&h.dir===w.dir&&h.tp===w.tp;
    var needFine=w.fc&&!(sameS&&h.fine&&h.fc&&h.fc[0]===w.fc[0]&&h.fc[1]===w.fc[1]);
    if(!sameS||needFine)queue.push({slot:i,dir:w.dir,tp:w.tp,coarse:!sameS,fc:w.fc});}
  pushDeck();showFocus();pump();setBusy();}
function pump(){if(busy||!queue.length)return;var j=queue.shift();busy=true;j.id=++reqId;
  var x=j.fc?[lon2x(j.fc[0]),mercY(j.fc[1])]:null;
  W.cur=j;ready.then(function(){W.postMessage({type:'solve',id:j.id,slot:j.slot,dir:j.dir,tp:j.tp,coarse:j.coarse,fine:x});});}
W.onmessage=function(e){var m=e.data,j=W.cur;busy=false;
  if(m.type==='solved'){var w=want[j.slot];
    if(w&&w.dir===m.dir&&w.tp===m.tp){var h=have[j.slot];if(!h||h.dir!==m.dir||h.tp!==m.tp)h=have[j.slot]={dir:m.dir,tp:m.tp};
      if(m.coarse)h.coarse=m.coarse;if(m.fine){h.fine=m.fine;h.fc=j.fc;}h.v=(h.v||0)+1;
      updateShelter();pushDeck();if(frameFailed)showWaves();}}
  else console.warn('wave worker',m.msg);
  pump();setBusy();};
function setBusy(){var b=$('swSum');if(!b)return;var on=busy||queue.length>0,s=b.querySelector('.busy');
  if(on&&!s){s=document.createElement('span');s.className='busy';s.title='Working out swell arrows';b.appendChild(s);}else if(!on&&s)s.remove();}
var moveT=0;function refreshSpot(){clearTimeout(moveT);moveT=setTimeout(function(){var fc=fineCenter(),w=want[0];
  if(!w)return;if((fc&&(!w.fc||fc[0]!==w.fc[0]||fc[1]!==w.fc[1]))||(!fc&&w.fc))solveAll();else{pushDeck();showFocus();}},250);}
map.on('moveend',refreshSpot);
map.on('zoom',function(){showFocus();});

// ---------- shelter colour: all current swells combined, each weighted by its energy (height squared), so the colour
// says how much of the total swell reaches each spot. Blue = blocked / spread out by reefs and points, orange = focused.
function swellsReady(kind){var out=[];for(var i=0;i<want.n;i++){if(!shown(i))continue;var h=have[i],w=want[i];if(!h||!w||h.dir!==w.dir||h.tp!==w.tp)return null;
    var g=kind==='fine'?(h.fine&&h.fc&&w.fc&&h.fc[0]===w.fc[0]&&h.fc[1]===w.fc[1]?h.fine:null):h.coarse;if(!g)return null;out.push({g:g,wt:w.hs*w.hs});}
  return out.length?out:null;}
function combined(list){var g0=list[0].g,n=g0.F.length,C=new Float32Array(n),ws=0;list.forEach(function(x){ws+=x.wt;});
  for(var k=0;k<n;k++){var v=0,ok=true;for(var q=0;q<list.length;q++){var f=list[q].g.F[k];if(f!==f){ok=false;break;}v+=f*list[q].wt;}C[k]=ok?v/ws:NaN;}
  return C;}
function shelterRGBA(F){var o=new Uint8ClampedArray(F.length*4);
  for(var k=0;k<F.length;k++){var r=F[k],p=k*4;if(r!==r)continue;
    if(r<1){var a=Math.min(1,(1-r)/0.75);o[p]=55;o[p+1]=105;o[p+2]=255;o[p+3]=Math.round(a*a*185);}
    else{var a=Math.min(1,(r-1)/1.2);o[p]=255;o[p+1]=Math.round(150-90*a);o[p+2]=40;o[p+3]=Math.round(Math.sqrt(a)*a*210);}}
  return o;}
var shelterUrls={},shelterKey={},shelterF={};
function updateShelter(){['coarse','fine'].forEach(function(kind){var list=swellsReady(kind);if(!list)return;
    var key=list.map(function(x){return x.g.bounds[0].join()+x.wt.toFixed(3);}).join('|')+list.map(function(x,i){return have[i].dir+'/'+have[i].tp;}).join();
    if(shelterKey[kind]===key)return;shelterKey[kind]=key;var g=list[0].g,C=combined(list);shelterF[kind]={F:C,nx:g.nx,ny:g.ny,bounds:g.bounds};
    var c=document.createElement('canvas');c.width=g.nx;c.height=g.ny;c.getContext('2d').putImageData(new ImageData(shelterRGBA(C),g.nx,g.ny),0,0);
    c.toBlob(function(b){whenStyle(function(){var url=URL.createObjectURL(b),id=kind==='fine'?'focF':'focC',src=map.getSource(id);
      if(src)src.updateImage({url:url,coordinates:g.bounds});
      else{map.addSource(id,{type:'image',url:url,coordinates:g.bounds});map.addLayer({id:id,type:'raster',source:id,paint:{'raster-opacity':0.8,'raster-fade-duration':0,'raster-resampling':'linear'}},'mpafill');}
      if(shelterUrls[id])setTimeout(URL.revokeObjectURL.bind(URL,shelterUrls[id]),2000);shelterUrls[id]=url;showFocus();});});});}
function useFine(){return !!(swellsReady('fine')&&map.getZoom()>=12);}
function showFocus(){var f=useFine(),on=S.lay.focus;
  if(map.getLayer('focC'))map.setLayoutProperty('focC','visibility',on&&!f&&swellsReady('coarse')?'visible':'none');
  if(map.getLayer('focF'))map.setLayoutProperty('focF','visibility',on&&f?'visible':'none');}

// ---------- the pointer: one marker fixed at the centre of the screen (it follows the camera). For each swell it draws an
// arrow pointing the way that swell travels at that exact spot (after bending over the seafloor), coloured by severity:
// the biggest waves to expect there (about 1.8 x the swell's height at that spot), green when small, red when big.
var MAXF=1.8,SEV=[[0,[46,204,96]],[3,[150,215,60]],[5,[245,205,45]],[7,[250,135,40]],[10,[232,48,48]]];
function sevColor(f){var a=SEV[0],b=SEV[SEV.length-1];for(var i=0;i<SEV.length-1;i++)if(f>=SEV[i][0]&&f<=SEV[i+1][0]){a=SEV[i];b=SEV[i+1];break;}
  if(f>=b[0])a=b;var t=b[0]>a[0]?(f-a[0])/(b[0]-a[0]):0;return 'rgb('+[0,1,2].map(function(k){return Math.round(a[1][k]+(b[1][k]-a[1][k])*t);}).join(',')+')';}
var EARTH_C=40075016.686*Math.cos(32.9*Math.PI/180);
var ptr=document.createElement('div');ptr.id='ptr';ptr.innerHTML='<svg viewBox="-110 -110 220 220" aria-hidden="true"></svg><div class="pi"></div><div class="grab" title="Drag to move the swell needle · double-click to reset"></div>';document.body.appendChild(ptr);
// desktop: drag the needle's round end to put it anywhere on screen; it stays there as the map moves
(function(){var g=ptr.querySelector('.grab'),drag=null;
  g.addEventListener('pointerdown',function(e){if(isPhone())return;e.preventDefault();e.stopPropagation();try{g.setPointerCapture(e.pointerId);}catch(x){}
    var P=pointerSpot();drag={dx:e.clientX-P.x,dy:e.clientY-P.y};ptr.classList.add('dragging');});
  g.addEventListener('pointermove',function(e){if(!drag)return;var el=map.getContainer();
    ptrPos=[(e.clientX-drag.dx)/el.clientWidth,(e.clientY-drag.dy)/el.clientHeight];schedulePointer();});
  function end(){if(!drag)return;drag=null;ptr.classList.remove('dragging');try{localStorage.setItem('swellPtr',JSON.stringify(ptrPos));}catch(e){}refreshSpot();}
  g.addEventListener('pointerup',end);g.addEventListener('pointercancel',end);
  g.addEventListener('dblclick',function(e){e.preventDefault();e.stopPropagation();ptrPos=null;try{localStorage.removeItem('swellPtr');}catch(x){}schedulePointer();refreshSpot();});
  window.addEventListener('resize',schedulePointer);})();
// ---------- zones: the needle shows one fixed reading per stretch of coast, so it doesn't jump around over every reef.
// Each zone's reading point sits ~1 km offshore in ~60-100 ft of water (outside local reef effects, but still showing
// whether the whole area is shadowed or exposed). Zones run north to south; 'n' is the zone's northern edge (latitude).
var ZONES=[
  {name:'Oceanside / Carlsbad',n:90,    pt:[-117.372,33.150]},
  {name:'Encinitas',           n:33.090,pt:[-117.310,33.045]},
  {name:'Solana Beach / Del Mar',n:33.000,pt:[-117.285,32.970]},
  {name:"Torrey Pines / Black's",n:32.935,pt:[-117.272,32.910]},
  {name:'La Jolla',            n:32.875,pt:[-117.294,32.830]},
  {name:'Pacific Beach / Mission Beach',n:32.802,pt:[-117.273,32.785]},
  {name:'Ocean Beach / Sunset Cliffs',n:32.757,pt:[-117.273,32.735]},
  {name:'Point Loma',          n:32.715,pt:[-117.265,32.680]}];
// the zone for a spot; null when it's more than ~5 km out to sea from the zone's reading point (then: open-ocean buoy)
function zoneAt(lng,lat){var z=null;for(var i=0;i<ZONES.length;i++)if(lat<ZONES[i].n)z=ZONES[i];
  if(!z||(z.pt[0]-lng)*111320*Math.cos(lat*Math.PI/180)>4000)return null;return z;}
// a zone's reading for one swell: nearest point of the whole-coast (coarse) wave grid to the zone's reading point
function zoneSample(h,z){var g=h.coarse&&h.coarse.arrows;if(!g)return null;var lng=z.pt[0],lat=z.pt[1],cl=Math.cos(lat*Math.PI/180),best=null,bd=Infinity;
  for(var k=0;k<g.length;k+=5){var dx=(g[k]-lng)*cl,dy=g[k+1]-lat,d=dx*dx+dy*dy;if(d<bd){bd=d;best=k;}}
  if(best===null||Math.sqrt(bd)*111320>1500)return null;return {b:g[best+2],f:g[best+3]};}
// nearest solved sample (direction + focus) to a point, for one swell
function sampleNear(h,lng,lat){var g=null,lim;
  if(useFine()&&h.fine){var b=h.fine.bounds;if(lng>b[0][0]&&lng<b[1][0]&&lat<b[0][1]&&lat>b[2][1]){g=h.fine.arrows;lim=260;}}
  if(!g){g=h.coarse&&h.coarse.arrows;lim=700;}if(!g)return null;
  var cl=Math.cos(lat*Math.PI/180),best=null,bd=Infinity;
  for(var k=0;k<g.length;k+=5){var dx=(g[k]-lng)*cl,dy=g[k+1]-lat,d=dx*dx+dy*dy;if(d<bd){bd=d;best=k;}}
  if(best===null||Math.sqrt(bd)*111320>lim)return null;return {b:g[best+2],f:g[best+3]};}
function screenAngle(lng,lat,b){var p0=map.project([lng,lat]),r=b*Math.PI/180,
  p1=map.project([lng+Math.sin(r)*200/(111320*Math.cos(lat*Math.PI/180)),lat+Math.cos(r)*200/111320]);
  return Math.atan2(p1.x-p0.x,-(p1.y-p0.y));}
var ptrRaf=0;function schedulePointer(){if(!ptrRaf)ptrRaf=requestAnimationFrame(function(){ptrRaf=0;drawPointer();});}
map.on('move',schedulePointer);
function drawPointer(){if(!S.lay.crest){ptr.hidden=true;return;}ptr.hidden=false;
  // desktop: the pointer sits ~22% of the screen height above centre so the middle of the view stays clear (phones: centre)
  var P=pointerSpot(),W2=P.x,H2=P.y,off=0;ptr.style.left=P.x+'px';ptr.style.top=P.y+'px';
  var c=P.ll,rows=[],list=[],body='',labels=[];
  var zc=isPhone()?map.getCenter():c,zone=zoneAt(zc.lng,zc.lat);
  for(var i=0;i<(want.n||0);i++){var h=have[i],w=want[i];if(!zone||!h||!w||h.dir!==w.dir||h.tp!==w.tp)continue;var s0=zoneSample(h,zone);if(s0)list.push([i,h,w,s0]);}
  function f1(v){return v.toFixed(1);}
  // each swell: one slim tapered needle from the dot toward where that swell is heading at this spot,
  // coloured by severity (biggest waves to expect here), with its label just past the tip
  // each needle is a shape lying on the ground: built in metres around the centre spot and run through the map's own 3D
  // projection, so tilting the camera foreshortens it like the seafloor (flatter view = thinner, shorter needle)
  var cw=W2,chh=H2-off,mpp=40075016.686*Math.cos(c.lat*Math.PI/180)/(512*Math.pow(2,map.getZoom())),
      kx=1/(111320*Math.cos(c.lat*Math.PI/180)),ky=1/111320;
  // projected at sea level (not on the seafloor), so the needle keeps its shape over canyons and reefs
  function proj(e,n){var q=map.transform.locationToScreenPoint(new maplibregl.LngLat(c.lng+e*kx,c.lat+n*ky));return [q.x-cw,q.y-chh];}
  var c0=proj(0,0),shadows='',fills='';
  list.forEach(function(it){var w=it[2],s=it[3];
    var hs=w.hs*Math.sqrt(Math.max(0,s.f))*FT,mx=hs*MAXF,col=sevColor(mx),br=s.b*Math.PI/180,dx=Math.sin(br),dy=Math.cos(br),qx=dy,qy=-dx,
      L=(84+Math.min(30,hs*4))*mpp,R=9*mpp,ph=Math.acos(R/L),pts=[proj(dx*L,dy*L)];
    // tip, then round the back of the teardrop from one tangent point to the other
    for(var k=0;k<=16;k++){var t=ph+(2*Math.PI-2*ph)*k/16,ce=Math.cos(t),se=Math.sin(t);pts.push(proj(R*(ce*dx+se*qx),R*(ce*dy+se*qy)));}
    var d='M'+pts.map(function(p){return f1(p[0])+' '+f1(p[1]);}).join('L')+'Z';
    shadows+='<path d="'+d+'" fill="rgba(0,0,0,.3)" stroke="rgba(0,0,0,.3)" stroke-width="3" stroke-linejoin="round"/>';
    fills+='<path d="'+d+'" fill="'+col+'" fill-opacity="'+(list.length>1?0.82:1)+'"/>';
    rows.push({col:col,hs:hs,mx:mx,tp:w.tp0,dir:w.dir0});});
  // several swells blend: one shared soft outline under all needles, then the fills (slightly see-through, no edge lines)
  body+=shadows+(list.length>1?'<g style="mix-blend-mode:screen">'+fills+'</g>':fills);
  // the centre pip lies flat too: a small circle on the water, run through the same projection
  var pr=(list.length?2.8:5)*mpp,pp=[];for(var k=0;k<20;k++){var t=k/20*2*Math.PI;pp.push(proj(Math.cos(t)*pr,Math.sin(t)*pr));}
  body+='<path d="M'+pp.map(function(p){return f1(p[0])+' '+f1(p[1]);}).join('L')+'Z" fill="#fff"'+(list.length?'':' stroke="rgba(0,0,0,.65)" stroke-width="2"')+'/>';
  ptr.querySelector('svg').innerHTML=body;
  // all the numbers live in the swell box: the swells at the map centre (or offshore when the centre has none)
  if(rows.length){ptr.dataset.k='';swellRows(rows,zone.name);return;}
  var t0=S.times[S.sel];if(!t0)return;var off=comps().map(function(c){return {col:sevColor(c.hs*FT*MAXF),hs:c.hs*FT,mx:c.hs*FT*MAXF,tp:c.tp,dir:c.dir};});
  var k=c.lng.toFixed(4)+c.lat.toFixed(4);ptr.dataset.k=k;
  elevAt(c.lng,c.lat).then(function(h){if(ptr.dataset.k!==k)return;swellRows(off,zone?zone.name+' · almost none reaches here':'Open ocean (buoy)');});}
window.swellDeckLayers=function(){schedulePointer();return [];};

// ---------- tap: the waves at that spot, as one number next to the depth
function cellAt(lat,lng){var gi=Math.round((lat-G0.lat)/G0.d),gj=Math.round((lng-G0.lon)/G0.d);
  return {r:Math.round((gi-I0)/SH),c:Math.round((gj-J0)/SH)};}
function gridAt(g,lng,lat){if(!g||!g.F)return null;var b=g.bounds,
  x=(lon2x(lng)-lon2x(b[0][0]))/(lon2x(b[1][0])-lon2x(b[0][0])),y=(mercY(lat)-mercY(b[0][1]))/(mercY(b[2][1])-mercY(b[0][1]));
  if(x<0||y<0||x>=1||y>=1)return null;var v=g.F[Math.floor(y*g.ny)*g.nx+Math.floor(x*g.nx)];return v===v?v:null;}
// can a wave get from b to a without crossing land? (checks the ground every ~1/8 of the way)
function overWater(ax,ay,bx,by){var ps=[];for(var i=1;i<8;i++)ps.push(elevAt(ax+(bx-ax)*i/8,ay+(by-ay)*i/8));
  return Promise.all(ps).then(function(h){return h.every(function(v){return v===null||v<TIDE_TOP;});});}
// wave height at a spot and in open water (feet). It comes from CDIP's nearshore model for the chosen time: the nearest few
// cells that reach the spot over water, closer ones counting more. The model stops at ~15 ft of water, so closer in this is
// the height arriving from just outside. Only if CDIP can't be reached: the buoy's swells and our own refraction estimate.
function wavesAt(lng,lat){
  if(curFrame){var fr=curFrame,o=cellAt(lat,lng),cl=Math.cos(lat*Math.PI/180),near=[],deep=fr.hs[Math.round((430-I0)/SH)*NC+Math.round((207-J0)/SH)];
    for(var r=Math.max(0,o.r-4);r<=Math.min(NR-1,o.r+4);r++)for(var c=Math.max(0,o.c-4);c<=Math.min(NC-1,o.c+4);c++){var v=fr.hs[r*NC+c];if(!(v>=0))continue;
      var x=G0.lon+(J0+c*SH)*G0.d,y=G0.lat+(I0+r*SH)*G0.d,m=Math.hypot((x-lng)*cl,y-lat)*111320;if(m<700)near.push({v:v,x:x,y:y,m:m});}
    near=near.sort(function(a,b){return a.m-b.m;}).slice(0,6);
    return Promise.all(near.map(function(n){return overWater(lng,lat,n.x,n.y);})).then(function(ok){var s=0,w=0,m0=null;
      near.forEach(function(n,i){if(!ok[i])return;if(m0===null)m0=n.m;if(n.m>m0+250)return;var q=1/(n.m*n.m+2500);s+=q*n.v;w+=q;});
      return w?{ft:s/w*FT,off:deep>0?deep*FT:null}:null;});}
  if(!frameFailed)return Promise.resolve(null);   // still loading: the line appears when the frame arrives
  var fine=useFine(),e=0,e0=0;for(var i=0;i<(want.n||0);i++){var h=have[i],w=want[i],f=h&&w?gridAt(fine?h.fine:h.coarse,lng,lat):null;if(f===null)continue;e+=w.hs*w.hs*f;e0+=w.hs*w.hs;}
  return Promise.resolve(e0>0?{ft:Math.sqrt(e)*FT,off:Math.sqrt(e0)*FT}:null);}
// whole feet, half feet when small: the model isn't more exact than that
function roundFt(f){return f>=4?String(Math.round(f)):String(Math.round(f*2)/2);}
// Waves can't stand taller than the water lets them: on Torrey Pines Beach the wave height tops out at ~0.6 x the depth
// (Thornton & Guza 1982). Shallower than that, they've already broken farther out, so say so instead of giving a height.
function waveText(w,depthFt){if(w.ft<0.25)return 'Almost no waves here';var n='~'+roundFt(w.ft)+' ft waves';
  if(w.ft>0.6*depthFt)return 'Surf zone · '+n+' break outside here';
  var p=w.off?Math.round((w.ft/w.off-1)*100):0;
  return n+' · '+(Math.abs(p)<10?'same as offshore':p>0?'bigger than offshore':p<-55?'mostly blocked here':'smaller than offshore');}
var lastTap=null,tapN=0;
function showWaves(){var t=lastTap,el=$('rw'),n=++tapN;if(!t)return;
  if(t.h>0){el.hidden=true;return;}   // dry at low tide: no waves to give
  wavesAt(t.lng,t.lat).then(function(w){if(n!==tapN)return;el.hidden=!w;if(w)el.textContent=waveText(w,-t.h*FT);});}
map.on('click',function(e){if(typeof measuring!=='undefined'&&measuring)return;var lo=e.lngLat.lng,la=e.lngLat.lat;
  elevAt(lo,la).then(function(h){if(h===null||h>TIDE_TOP)return;lastTap={lng:lo,lat:la,h:h};showWaves();});});   // land: leave the last reading alone

// attribution + go
map.once('load',function(){var a=map._controls.filter(function(c){return c._updateAttributions;})[0];
  map.getSource('dem').attribution+=' · Waves: <a href="https://cdip.ucsd.edu" target="_blank" rel="noopener">CDIP</a> (Scripps)';if(a)a._updateAttributions();});
render();start();setSwell(swOn);
})();
