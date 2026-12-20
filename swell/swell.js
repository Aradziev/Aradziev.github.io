// SD Swell Map: swell on top of SD Depth Map.
//   * Swell components: measured now at a CDIP buoy (its spectrum split into separate swells), and forecast from the
//     CDIP MOP model at the same spot (swell and wind swell), stepping through the next ~4 days.
//   * Wave height layer: CDIP MOP nearshore model, 100 m grid, already includes island shadowing and shoaling.
//   * Swell lines: wave crests computed over the real seafloor (wave-worker.js), animated so they roll in and bend.
//   * Focus: where the seafloor concentrates (orange) or spreads (blue) the main swell.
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
var S={times:[],sel:0,comps:{},frames:{},now:null,err:null,wi:false,wiDir:270,wiTp:14,lay:{crest:true,hs:true,focus:false}};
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
  cs.forEach(function(c,i){var a=c.dir*Math.PI/180,x=Math.sin(a),y=-Math.cos(a),L=Math.min(34,10+c.hs*FT*5),r0=44,r1=44-L,col='rgb('+COLORS[i].join(',')+')',
      bx=x*r1,by=y*r1,px=-y,py=x,w=4+Math.min(4,c.hs*FT);
    h+='<line x1="'+x*r0+'" y1="'+y*r0+'" x2="'+(x*(r1+5))+'" y2="'+(y*(r1+5))+'" stroke="'+col+'" stroke-width="'+(1.5+Math.min(3,c.hs*FT*0.6))+'" stroke-linecap="round" style="filter:drop-shadow(0 0 1px #000)"/>';
    h+='<path d="M'+bx+' '+by+' L'+(x*(r1+9)+px*w)+' '+(y*(r1+9)+py*w)+' L'+(x*(r1+9)-px*w)+' '+(y*(r1+9)-py*w)+'Z" fill="'+col+'" style="filter:drop-shadow(0 0 1px #000)"/>';});
  compass.innerHTML=h+'</g>';turnCompass();}
function turnCompass(){var g=$('cg');if(g)g.setAttribute('transform','rotate('+(-map.getBearing())+')');}
map.on('rotate',turnCompass);
function comps(){var t=S.times[S.sel];return S.wi?[{hs:1,tp:S.wiTp,dir:S.wiDir,kind:'what-if'}]:t?t.comps:[];}
function render(){var t=S.times[S.sel],cs=comps();drawCompass(cs);
  $('swList').innerHTML=S.wi?'<div class="r"><i style="background:#fff"></i><div><b>From '+dirName(S.wiDir)+'</b> <span>'+S.wiDir+'° · '+S.wiTp+' s</span></div></div><div class="none">Pick a direction and period to see where it focuses and which spots stay sheltered.</div>'
    :cs.length?cs.map(function(c,i){return '<div class="r"><i style="background:rgb('+COLORS[i].join(',')+')"></i><div><b>'+ft(c.hs)+' ft</b> <span>'+c.kind+'</span><br><span>'+Math.round(c.tp)+' s · from '+dirName(c.dir)+' '+Math.round(c.dir)+'°</span></div></div>';}).join('')
    :'<div class="none">'+(S.err||(S.times.length?'Flat: no swell to speak of.':'Loading swell…'))+'</div>';
  var top=cs[0];$('swSum').innerHTML=S.wi?'What-if: '+dirName(S.wiDir)+' · '+S.wiTp+' s':top?ft(top.hs)+' ft · '+Math.round(top.tp)+' s · '+dirName(top.dir)+(cs.length>1?' +'+(cs.length-1):''):S.err?'no data':'loading…';
  $('swSrc').innerHTML=S.wi?'Swell lines and focus for this swell over the real seafloor.'
    :!t?'':t.now?'Measured '+when(t.t)+' at the '+t.src+(t.src.indexOf('buoy')>0?' (<a href="https://cdip.ucsd.edu" target="_blank" rel="noopener">CDIP</a>)':'')+'. Map: CDIP MOP nearshore model.'
    :'Forecast for '+when(t.t,true)+', CDIP MOP model (Scripps).';
  $('swTv').textContent=!t||t.now?'Now':when(t.t,true);
  $('wiDirV').textContent=dirName(S.wiDir)+' '+S.wiDir+'°';$('wiTpV').textContent=S.wiTp+' s';
  $('hsKey').hidden=!(S.lay.hs&&!S.wi);$('lyHs').disabled=S.wi;$('fcKey').hidden=!S.lay.focus;}
function select(k){S.sel=k;render();loadFrame();solveAll();}
$('swT').addEventListener('input',function(){select(+this.value);});
$('swT').addEventListener('change',function(){this.blur();});
function press(id,on){$(id).setAttribute('aria-pressed',on);}
$('lyCrest').onclick=function(){S.lay.crest=!S.lay.crest;press('lyCrest',S.lay.crest);pushDeck();};
$('lyHs').onclick=function(){S.lay.hs=!S.lay.hs;press('lyHs',S.lay.hs);showHs();render();};
$('lyFocus').onclick=function(){S.lay.focus=!S.lay.focus;press('lyFocus',S.lay.focus);showFocus();render();};
$('lyWi').onclick=function(){S.wi=!S.wi;press('lyWi',S.wi);$('wiRows').hidden=!S.wi;$('tRow').hidden=S.wi||S.times.length<2;
  if(S.wi&&!S.lay.focus){S.lay.focus=true;press('lyFocus',true);}showHs();showFocus();render();solveAll();};
var wiT=0;function wiInput(){S.wiDir=+$('wiDir').value;S.wiTp=+$('wiTp').value;render();clearTimeout(wiT);wiT=setTimeout(solveAll,180);}
$('wiDir').addEventListener('input',wiInput);$('wiTp').addEventListener('input',wiInput);
$('wiDir').addEventListener('change',function(){this.blur();});$('wiTp').addEventListener('change',function(){this.blur();});
var phone=matchMedia('(max-width:640px)').matches;
function openCard(on){$('swell').classList.toggle('closed',!on);$('swHead').setAttribute('aria-expanded',on);}
openCard(!phone);$('swHead').onclick=function(){openCard($('swell').classList.contains('closed'));};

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
function loadFrame(){var t=S.times[S.sel];if(!t)return;var k=S.sel;
  frame(t).then(function(fr){if(S.sel!==k)return;curFrame=fr;return drawHs(fr).then(function(url){if(S.sel!==k)return;
    var src=map.getSource('mophs');if(src)src.updateImage({url:url,coordinates:hsCoords()});
    else map.addSource('mophs',{type:'image',url:url,coordinates:hsCoords()}),map.addLayer({id:'mophs',type:'raster',source:'mophs',paint:{'raster-opacity':1,'raster-fade-duration':0,'raster-resampling':'linear'}},'mpafill');
    if(hsUrl)setTimeout(URL.revokeObjectURL.bind(URL,hsUrl),2000);hsUrl=url;showHs();});})
  .catch(function(){if(S.sel===k){curFrame=null;}});}
function showHs(){if(map.getLayer('mophs'))map.setLayoutProperty('mophs','visibility',S.lay.hs&&!S.wi?'visible':'none');}

// ---------- swell lines + focus (worker)
var W=new Worker('wave-worker.js'),reqId=0,want={},have={};    // per swell slot: wanted scenario / latest result
var ready=IDX.then(function(s){W.postMessage({type:'init',base:new URL(TB+'t/',location.href).href,index:Object.keys(s)});});   // solves wait for this
var DATA={w:-117.46,e:-117.17,s:32.62,n:33.28};
function lon2x(l){return (l+180)/360;}
function fineCenter(){var z=map.getZoom(),c=map.getCenter();if(z<12)return null;
  if(c.lng<DATA.w-0.03||c.lng>DATA.e||c.lat<DATA.s||c.lat>DATA.n)return null;
  var step=0.015;return [Math.round(c.lng/step)*step,Math.round(c.lat/step)*step];}
var queue=[],busy=false;
function solveAll(){var cs=comps().filter(function(c){return c.hs>=0.12&&c.tp>=5;}).slice(0,3),fc=fineCenter();
  want={n:cs.length};cs.forEach(function(c,i){var dir=Math.round(c.dir/2)*2,tp=Math.round(c.tp*2)/2;want[i]={dir:dir,tp:tp,fc:fc};});
  for(var i=0;i<3;i++)if(!want[i])delete have[i];
  queue=[];for(var i=0;i<cs.length;i++){var w=want[i],h=have[i],sameS=h&&h.dir===w.dir&&h.tp===w.tp;
    var needFine=w.fc&&!(sameS&&h.fine&&h.fc&&h.fc[0]===w.fc[0]&&h.fc[1]===w.fc[1]);
    if(!sameS||needFine)queue.push({slot:i,dir:w.dir,tp:w.tp,coarse:!sameS,fc:w.fc});}
  pushDeck();showFocus();pump();setBusy();}
function pump(){if(busy||!queue.length)return;var j=queue.shift();busy=true;j.id=++reqId;
  var x=j.fc?[lon2x(j.fc[0]),mercY(j.fc[1])]:null;
  W.cur=j;ready.then(function(){W.postMessage({type:'solve',id:j.id,dir:j.dir,tp:j.tp,coarse:j.coarse,fine:x});});}
W.onmessage=function(e){var m=e.data,j=W.cur;busy=false;
  if(m.type==='solved'){var w=want[j.slot];
    if(w&&w.dir===m.dir&&w.tp===m.tp){var h=have[j.slot];if(!h||h.dir!==m.dir||h.tp!==m.tp)h=have[j.slot]={dir:m.dir,tp:m.tp};
      if(m.coarse)h.coarse=m.coarse;if(m.fine){h.fine=m.fine;h.fc=j.fc;}h.v=(h.v||0)+1;
      if(j.slot===0)updateFocusImages();pushDeck();}}
  else console.warn('wave worker',m.msg);
  pump();setBusy();};
function setBusy(){var b=$('swSum');if(!b)return;var on=busy||queue.length>0,s=b.querySelector('.busy');
  if(on&&!s){s=document.createElement('span');s.className='busy';s.title='Working out swell lines';b.appendChild(s);}else if(!on&&s)s.remove();}
var moveT=0;map.on('moveend',function(){clearTimeout(moveT);moveT=setTimeout(function(){var fc=fineCenter(),w=want[0];
  if(!w)return;if((fc&&(!w.fc||fc[0]!==w.fc[0]||fc[1]!==w.fc[1]))||(!fc&&w.fc))solveAll();else{pushDeck();showFocus();}},250);});
map.on('zoom',function(){showFocus();});

function rgbaUrl(f){var c=document.createElement('canvas');c.width=f.nx;c.height=f.ny;c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(f.focus),f.nx,f.ny),0,0);
  return new Promise(function(res){c.toBlob(function(b){res(URL.createObjectURL(b));});});}
var focusUrls={};
function updateFocusImages(){var h=have[0];if(!h)return;
  [['focC',h.coarse],['focF',h.fine]].forEach(function(p){var id=p[0],f=p[1];if(!f||f._drawn)return;f._drawn=1;
    rgbaUrl(f).then(function(url){var src=map.getSource(id);if(src)src.updateImage({url:url,coordinates:f.bounds});
      else{map.addSource(id,{type:'image',url:url,coordinates:f.bounds});map.addLayer({id:id,type:'raster',source:id,paint:{'raster-opacity':0.8,'raster-fade-duration':0,'raster-resampling':'linear'}},'mpafill');}
      if(focusUrls[id])setTimeout(URL.revokeObjectURL.bind(URL,focusUrls[id]),2000);focusUrls[id]=url;showFocus();});});}
function useFine(){var h=have[0],w=want[0];return !!(h&&h.fine&&w&&w.fc&&h.fc&&h.fc[0]===w.fc[0]&&h.fc[1]===w.fc[1]&&map.getZoom()>=12);}
function showFocus(){var on=S.lay.focus&&have[0]&&want[0]&&have[0].dir===want[0].dir&&have[0].tp===want[0].tp,f=useFine();
  if(map.getLayer('focC'))map.setLayoutProperty('focC','visibility',on&&!f?'visible':'none');
  if(map.getLayer('focF'))map.setLayoutProperty('focF','visibility',on&&f?'visible':'none');}

// crest layers: one per swell; the visible phase steps on a timer so the lines roll toward shore
var t0=performance.now(),Ext=new deck.DataFilterExtension({filterSize:2});
// zoomed out, show every 2nd / 4th / 8th crest so lines stay >= ~14 px apart (offshore wavelength = 1.56 x period^2 m)
function rankMin(tp){var z=map.getZoom(),mpp=EARTH_C/(512*Math.pow(2,z)),L=1.56*tp*tp;return Math.max(0,Math.min(3,Math.ceil(Math.log2(14*mpp/L))));}
var EARTH_C=40075016.686*Math.cos(32.9*Math.PI/180);
window.swellDeckLayers=function(){if(!S.lay.crest)return [];var out=[],z=map.getZoom(),now=performance.now()-t0;
  for(var i=0;i<3;i++){var h=have[i],w=want[i];if(!h||!w||h.dir!==w.dir||h.tp!==w.tp)continue;
    var fine=h.fine&&w.fc&&h.fc&&h.fc[0]===w.fc[0]&&h.fc[1]===w.fc[1]&&z>=12,d=fine?h.fine.crests:h.coarse&&h.coarse.crests;if(!d)continue;
    if(fine&&h.coarse){if(!h.fine.outside)h.fine.outside=clipOut(h.coarse.crests,h.fine.bounds);
      out.push(crestLayer('crest'+i+'o',h.fine.outside,i,h.tp,now,false,z));}
    out.push(crestLayer('crest'+i+(fine?'f':'c'),d,i,h.tp,now,fine,z));}
  return out;};
function crestLayer(id,d,i,tp,now,fine,z){var cyc=tp*0.13*1000,ph=Math.floor(now/cyc*PH)%PH,col=COLORS[i],a=i===0?215:150;
  return new deck.PathLayer({id:id,data:d,getPath:function(o){return o.p;},positionFormat:'XY',
      getColor:[col[0],col[1],col[2],a],getWidth:(fine?(z>=15?2:1.5):1.2)*(i?0.75:1),widthUnits:'pixels',widthMinPixels:1,billboard:true,capRounded:true,jointRounded:true,
      getFilterValue:function(o){return [o.ph,o.rk];},filterRange:[[ph,ph],[rankMin(tp),3]],extensions:[Ext],
      parameters:{depthCompare:'less-equal'},updateTriggers:{getColor:[i]},dataComparator:function(a,b){return a===b;}});}
// the parts of the coarse crest lines that lie outside the fine window (so zoomed-out views have lines all over)
function clipOut(cr,b){var w=b[0][0],e=b[1][0],n=b[0][1],s=b[2][1],out=[];
  cr.forEach(function(c){var p=c.p,run=[];function flush(){if(run.length>=4)out.push({p:new Float32Array(run),ph:c.ph,rk:c.rk});run=[];}
    for(var k=0;k<p.length;k+=2){var x=p[k],y=p[k+1];if(x>w&&x<e&&y<n&&y>s)flush();else run.push(x,y);}flush();});
  return out;}
// animate: ~12 steps a second while lines are on; stop when the tab is hidden
var lastPh='';setInterval(function(){if(document.hidden||!S.lay.crest||!have[0])return;var now=performance.now()-t0,k='';
  for(var i=0;i<3;i++)if(have[i])k+=Math.floor(now/(have[i].tp*0.13*1000)*PH)%PH;if(k!==lastPh){lastPh=k;pushDeck();}},40);

// ---------- tap: add the waves at that spot to the depth readout
function cellAt(lat,lng){var gi=Math.round((lat-G0.lat)/G0.d),gj=Math.round((lng-G0.lon)/G0.d);
  return {r:Math.round((gi-I0)/SH),c:Math.round((gj-J0)/SH),r4:Math.round((gi-I0)/SD),c4:Math.round((gj-J0)/SD)};}
function focusAt(lng,lat){var h=have[0];if(!h)return null;var f=useFine()?h.fine:h.coarse;if(!f||!f.F)return null;var b=f.bounds,
  x=(lon2x(lng)-lon2x(b[0][0]))/(lon2x(b[1][0])-lon2x(b[0][0])),y=(mercY(lat)-mercY(b[0][1]))/(mercY(b[2][1])-mercY(b[0][1]));
  if(x<0||y<0||x>=1||y>=1)return null;var v=f.F[Math.floor(y*f.ny)*f.nx+Math.floor(x*f.nx)];return v===v?v:null;}
map.on('click',function(e){if(typeof measuring!=='undefined'&&measuring)return;var la=e.lngLat.lat,lo=e.lngLat.lng,el=$('rw');
  elevAt(lo,la).then(function(hgt){if(hgt===null||hgt>0.3){el.hidden=true;return;}var parts=[];
    if(curFrame&&!S.wi){var c=cellAt(la,lo),v=c.r>=0&&c.r<NR&&c.c>=0&&c.c<NC?curFrame.hs[c.r*NC+c.c]:-1;
      if(v>=0){var tp=c.r4>=0&&c.r4<NR4&&c.c4>=0&&c.c4<NC4?curFrame.tp[c.r4*NC4+c.c4]:-1,dp=tp>0?curFrame.dp[c.r4*NC4+c.c4]:-1;
        parts.push('Waves ≈ '+ft(v)+' ft'+(tp>0?' · '+Math.round(tp)+' s':'')+(dp>=0?' from '+dirName(dp):''));}}
    var f=focusAt(lo,la);if(f!==null&&have[0]){var p=Math.round((f-1)*100);parts.push(Math.abs(p)<12?'no focusing':p>0?'swell focused +'+p+'%':'sheltered '+p+'%');}
    el.textContent=parts.join(' · ');el.hidden=!parts.length;});});

// attribution + go
map.once('load',function(){var a=map._controls.filter(function(c){return c._updateAttributions;})[0];
  map.getSource('dem').attribution+=' · Waves: <a href="https://cdip.ucsd.edu" target="_blank" rel="noopener">CDIP</a> (Scripps)';if(a)a._updateAttributions();});
render();start();
})();
