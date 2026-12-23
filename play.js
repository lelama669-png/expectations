'use strict';
(() => {
const $=id=>document.getElementById(id), cfg=window.solo, body=document.body, canvas=$('canvas');
const cover=$('cover'), choices=$('choices'), panel=$('panel'), sections=$("sections");
const portrait=matchMedia('(max-aspect-ratio:1/1) and (pointer:coarse)');
let game=null, ready=false, active=false, loading=false, failed=false, timer, source;
let previous=0;
function fail(s) {
 if(failed)return;
 failed=true; clearTimeout(timer);
 body.classList.add('failed'); cover.hidden=false; choices.hidden=panel.hidden=$('meter').hidden=$('turn').hidden=$('switch').hidden=true;

 $('loading').hidden=$('retry').hidden=false;
 $('status').textContent=s;
}
function watch(){clearTimeout(timer);timer=setTimeout(()=>fail('网络连接超时，请检查连接后再试。'),180000)}
function focus(){if(active&&!portrait.matches)canvas.focus({preventScroll:true})}
function show() {
 if(!game||!ready||failed)return;
 clearTimeout(timer); $('loading').hidden=true;
 choices.hidden=false;$('start').disabled=false;
 if(!active){cover.hidden=false;$('switch').hidden=$('turn').hidden=true;canvas.tabIndex=-1;if(document.activeElement===canvas)canvas.blur()}
}
function progress(f) {
 if(failed||ready)return;
 watch();
 const percent=previous=Math.max(previous,Math.min(99,Math.round(f*100)));
 $('meter').firstElementChild.style.width=Math.max(2,percent)+'%';
 $('status').textContent=percent<90?'载入关卡　'+percent+'%　·　'+(cfg.bytes/1e6).toFixed(1)+' MB':'正在准备音乐与画面';
}
// One verified buffer per part. Feed a streaming gzip decoder when available,
// falling back to Unity's built-in worker decoder on older WebKit.
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function getPart(entry){
 const [file,size,sha]=entry;
 for(let n=0;n<3;n++){
  const ac=new AbortController(),alarm=setTimeout(()=>ac.abort(),60000);
  try{
   const r=await fetch(file,{signal:ac.signal,cache:n?'reload':'default',credentials:'omit'});
   if(!r.ok||r.redirected)throw Error('HTTP '+r.status);
   const bytes=new Uint8Array(await r.arrayBuffer());
   if(bytes.length!==size)throw Error('Size');
   if(crypto.subtle){
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(k=>k.toString(16).padStart(2,'0')).join('');
    if(hash!==sha)throw Error('Integrity');
   }
   return bytes;
  }catch(e){if(n===2)throw e;await delay(650*(n+1))}
  finally{clearTimeout(alarm)}
 }
}
async function soloFetch(url,options) {
 const pieces=cfg.chunks,total=pieces.reduce((n,p)=>n+p[1],0);let loaded=0;
 const update=type=>{watch();options.onProgress({type,lengthComputable:true,total,loaded})};
 function read(i){return getPart(pieces[i]).then(bytes=>({bytes}),err=>({err}))}
 try {
  update('progress');
  let inflate;
  if(window.DecompressionStream&&window.ReadableStream){
   try{inflate=new DecompressionStream('gzip')}catch{}
  }
  const buffer=new Uint8Array(inflate?cfg.raw:total);
  let at=0;
  const output=chunk=>{buffer.set(chunk,at);at+=chunk.byteLength};
  async function pump(emit){
   let next=read(0);
   for(let i=0;i<pieces.length;i++){
    const {err,bytes}=await next;
    if(err)throw err;
    if(i+1<pieces.length)next=read(i+1);
    await emit(bytes);loaded+=bytes.byteLength;update('progress');
   }
  }
  if(inflate){
   const pipe=inflate.readable.getReader(),writer=inflate.writable.getWriter();
   const consume=async()=>{for(;;){const {done,value}=await pipe.read();if(done)return;output(value)}};
   const feed=async()=>{try{await pump(c=>writer.write(c));await writer.close()}catch(e){await writer.abort(e).catch(()=>{});throw e}};
   await Promise.all([feed(),consume()]);
  }else await pump(output);
  if(at!==buffer.length)throw Error('Invalid payload size');
  update('load');return {parsedBody:buffer};
 }catch(e){fail('关卡资源未完整载入，请重试。');throw e}
}
function command(action){
 if(!game||failed)return;
 try{game.SendMessage('Solo','WebPlay',action)}
 catch(e){console.error(e);fail('关卡暂时无法启动，请重试。')}
}

function choose(action){
 if(!game||failed||portrait.matches||!ready||!panel.hidden)return;
 if(!active&&$('start').disabled)return;

 if(!active&&sections&&action==='practice'){openPanel('practice',$('practice'));return}
 if(!active){
   active=true;cover.hidden=true;canvas.tabIndex=0;
   body.dataset.action=action;
 }

 focus();command(action)
}
function openPanel(section,trigger){
 source=trigger;const guide=section==='guide';$('caption').textContent=guide?'玩法与制作信息':'选择练习起点';
 $('notes').hidden=!guide;if(sections)sections.hidden=guide;
 panel.hidden=false;cover.setAttribute('inert','');$('close').focus({preventScroll:true})
}
function closePanel(){
 panel.hidden=true;cover.removeAttribute('inert');source?.focus({preventScroll:true});
}
window.songbookState=mode=>{
 if(failed)return;
 if(mode==='Error'||mode==='AudioError')return fail('音轨未能载入。请关闭其他标签页后重试。');
 if(mode==='Ready'){
  active=false;ready=true;body.dataset.mode='Home';show();return;
 }
 body.dataset.mode=mode;
 if(mode==='Home'||mode==='Title'){
  active=false;ready=true;show()
 }
 if(active&&mode==='Playing'&&(portrait.matches||document.hidden))setTimeout(hold,0);
};
window.songbookMenu=()=>command('home');
async function load(){
 if(loading||failed||portrait.matches)return;
 if(!cfg||!cfg.loader)return fail('未找到关卡文件，请重新打开网址。');
 loading=true;
 if(!(window.AudioContext||window.webkitAudioContext))return fail('浏览器没有启用网页音频。建议在 Safari 中打开。');
 const context=document.createElement('canvas').getContext('webgl2');
 if(!window.WebAssembly||!context)return fail('需要支持 WebGL 2 的浏览器，请尝试更新系统或启用硬件加速。');
 context.getExtension('WEBGL_lose_context')?.loseContext();
 watch();progress(0);
 const script=document.createElement('script');script.src=cfg.loader;
 script.onerror=()=>fail('关卡文件未能载入，请检查网络后重试。');
 script.onload=async()=>{
   const box=canvas.getBoundingClientRect(),phone=matchMedia('(pointer:coarse)').matches;
   const budget=cfg.slug==='seven'?(phone?550000:1555200):(phone?690000:1920000);
   const ratio=Math.min(devicePixelRatio||1,phone?1.55:2,Math.sqrt(budget/Math.max(1,box.width*box.height)));
   try{
    game=await createUnityInstance(canvas,{
     dataUrl:cfg.data,frameworkUrl:cfg.framework,codeUrl:cfg.code,streamingAssetsUrl:'StreamingAssets',
     companyName:'Songbook',productName:cfg.title,productVersion:'1.0',devicePixelRatio:ratio,
     soloFetch,autoSyncPersistentDataPath:true,
     showBanner(txt,kind){if(kind==='error'){console.error(txt);fail('场景启动失败，请关闭其他标签页后重试。')}else console.warn(txt)}
    },progress);
    show()
   }catch(e){console.error(e);fail('无法加载游戏。请检查连接或使用系统浏览器打开。')}
 };
 document.head.appendChild(script)
}
function hold(){
 if(active&&['Playing','CountIn','Echo','Calibration'].includes(body.dataset.mode))command('pause')
}
function layout(){
 if(failed)return;
 if(portrait.matches){if(active){hold();$('turn').hidden=false}}
 else {$('turn').hidden=true;if(active)focus();else load()}
}
const doc=document.documentElement,full=doc.requestFullscreen||doc.webkitRequestFullscreen;
if(full&&(document.fullscreenEnabled||document.webkitFullscreenEnabled)){
 $('full').hidden=false;
 $('full').onclick=async()=>{
  try{
   if(document.fullscreenElement||document.webkitFullscreenElement)await (document.exitFullscreen||document.webkitExitFullscreen).call(document);
   else {await full.call(doc);if(portrait.matches&&screen.orientation?.lock)await screen.orientation.lock('landscape').catch(()=>{})}
  }catch{$('full').hidden=true}
 };
 const changed=()=>{
   const big=document.fullscreenElement||document.webkitFullscreenElement;
   $('full').setAttribute('aria-label',big?'退出全屏':'全屏');
   $('full').querySelector('path').setAttribute('d',big?'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6':'M3 9V4h6m6 0h6v5M3 15v5h6m6 0h6v-5')
 };
 for(const n of ['fullscreenchange','webkitfullscreenchange'])document.addEventListener(n,changed);
}
$('retry').onclick=()=>location.reload();
$('guide').onclick=()=>openPanel('guide',$('guide'));$('close').onclick=closePanel;
panel.onclick=e=>{if(e.target===panel)closePanel()};
for(const el of document.querySelectorAll('[data-action]')){
 el.addEventListener('click',()=>{if(!panel.hidden)closePanel();choose(el.dataset.action)})
}
document.addEventListener('keydown',e=>{
 if(!panel.hidden){if(e.key==='Escape')closePanel();return}
 if(!active&&!e.repeat&&(e.code==='Space'||e.key==='Enter')&&e.target.tagName!=='BUTTON'){e.preventDefault();choose('play')}
});
canvas.addEventListener('contextmenu',e=>e.preventDefault());
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();fail('设备图形资源不足，请关闭其他标签页后重试。')});
document.addEventListener('gesturestart',e=>{if(panel.hidden)e.preventDefault()},{passive:false});
document.addEventListener('visibilitychange',()=>{if(document.hidden)hold()});
if(portrait.addEventListener)portrait.addEventListener('change',layout);else portrait.addListener(layout);
layout();
})();
