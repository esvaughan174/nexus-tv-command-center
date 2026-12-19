import {SimliClient,LogLevel} from 'simli-client';
const $=id=>document.getElementById(id),dlg=$('avatarDialog'),vid=$('avatarVideo'),aud=$('avatarAudio'),visual=$('coreVisual'),keybox=$('avatarCode'),link=$('avatarTest'),msg=$('avatarStatus');
const enc=new TextEncoder(),dec=new TextDecoder(),sleep=ms=>new Promise(r=>setTimeout(r,ms));
let key='',session=null,client=null,job='',busy=false,gen=0,phase='idle',heard=false,sent=false,hard=null,finish=null,openRetry=0,lastDiagnostic='Waiting for avatar request';
try{key=localStorage.getItem('nexus-avatar-pair')||'';}catch(e){}
const hidden=()=>document.hidden||document.webkitHidden;
function b64(b){let s='';for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode.apply(null,b.subarray(i,i+8192));return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function unb64(s){if(!/^[A-Za-z0-9_-]+$/.test(s))throw Error('Invalid encoding');return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));}
function base(){const u=new URL(localStorage.getItem('nexus-gateway-url')||''),a=u.hostname.split('.').map(Number);if(u.protocol!=='http:'||u.port!=='8765'||u.username||u.password||a.length!==4||!a.every(n=>Number.isInteger(n)&&n>=0&&n<=255)||!(a[0]===10||a[0]===192&&a[1]===168||a[0]===172&&a[1]>=16&&a[1]<=31))throw Error('Pair gateway first.');return 'http://'+u.hostname+':8766';}
async function request(url,body){const c=new AbortController(),t=setTimeout(()=>c.abort(),5000);try{const r=await fetch(url,{method:body?'POST':'GET',headers:body?{'Content-Type':'text/plain'}:{},body,cache:'no-store',signal:c.signal});if(!r.ok)throw Error('Avatar link unavailable');return await r.json();}finally{clearTimeout(t);}}
async function handshake(){
 const url=base(),raw=unb64(key);if(raw.length!==16)throw Error('Invalid pairing code');
 const source=await crypto.subtle.importKey('raw',raw,'HKDF',false,['deriveKey']);
 const derive=(kind,usage)=>crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:enc.encode('nexus-avatar-v1'),info:enc.encode(kind)},source,{name:'AES-GCM',length:256},false,[usage]);
 const req=await derive('request','encrypt'),res=await derive('response','decrypt'),challenge=await request(url+'/auto/challenge');return {url,req,res,epoch:challenge.epoch};
}
async function rpc(op,id){
 if(!session)session=await handshake();
 const s=session,iv=crypto.getRandomValues(new Uint8Array(12)),q={epoch:s.epoch,ts:Date.now()/1000,op,id};
 const raw=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode('avatar-request')},s.req,enc.encode(JSON.stringify(q)));
 const p=await request(s.url+'/auto/rpc',JSON.stringify({iv:b64(iv),data:b64(new Uint8Array(raw))}));
 const r=JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(p.iv),additionalData:enc.encode('avatar-response')},s.res,unb64(p.data))));
 if(r.request!==b64(iv)||!r.ok)throw Error('Avatar request rejected');return r;
}
function label(t){link.textContent=t;if(!dlg.open)msg.textContent=t;}
function diagnostic(t){lastDiagnostic=t;console.info('[NEXUS avatar] '+t);if(dlg.open)msg.textContent=t;}
function fastVoice(value){const accepted=['standby','idle','listening','processing','responding'];window.nexusFastVoice=accepted.includes(value)?{state:value,expires:Date.now()+3000}:null;document.dispatchEvent(new Event('nexus-fast-voice'));}
function stage(value){window.nexusAvatarStage=value;document.body.classList.toggle('avatar-active',!!value);visual.classList.toggle('avatar-connecting',value==='CONNECTING');document.dispatchEvent(new Event('nexus-avatar-stage'));}
function clear(){
 ++gen;clearTimeout(hard);clearTimeout(finish);hard=null;finish=null;heard=false;sent=false;const old=client;client=null;job='';phase='idle';visual.classList.add('avatar-cut');visual.classList.remove('avatar-live');vid.srcObject=null;aud.srcObject=null;stage('');
 if(old)try{Promise.resolve(old.stop()).catch(()=>{});}catch(e){}
}
async function end(ok,reason){const id=job,seq=gen;if(!id)return;if(ok){if(phase!=='speaking')return;phase='finishing';clearTimeout(finish);diagnostic('Speech finished; returning to standby');visual.classList.remove('avatar-live');await sleep(350);if(seq!==gen)return;}else diagnostic(reason||'Avatar stopped before completion');clear();if(id&&session&&!hidden())try{await rpc(ok?'done':'fail',id);}catch(e){}}
async function connect(id){
 const seq=++gen;clearTimeout(finish);finish=null;heard=false;sent=false;job=id;phase='connecting';stage('CONNECTING');visual.classList.remove('avatar-cut');document.body.classList.remove('dim');diagnostic('Connecting to avatar');hard=setTimeout(()=>{if(seq===gen)end(false,'Session timeout');},60000);
 try{
  const r=await rpc('claim',id);if(seq!==gen)return;const c=new SimliClient(r.token,vid,aud,null,LogLevel.ERROR);client=c;
  c.on('error',()=>{if(seq===gen)end(false,'Simli connection error');});c.on('stop',()=>{if(seq===gen)end(false,'Simli stopped');});
  c.on('speaking',()=>{if(seq===gen&&phase==='speaking')heard=true;});c.on('silent',()=>{if(seq===gen&&phase==='speaking'&&heard&&sent){clearTimeout(finish);finish=setTimeout(()=>{if(seq===gen&&phase==='speaking')end(true);},800);}});
  await Promise.race([c.start(),sleep(13000).then(()=>{throw Error('connect timeout');})]);
  if(seq!==gen||hidden())return;
  // Simli start() resolves on its first video-frame callback. Keep the video laid out while transparent, then verify a decoded frame and autoplay before exposing it.
  aud.muted=false;vid.muted=true;
  await Promise.race([Promise.all([aud.play(),vid.play(),(async()=>{while(seq===gen&&(!vid.videoWidth||vid.readyState<2))await sleep(50);if(seq!==gen)throw Error('session cancelled');})()]),sleep(2200).then(()=>{throw Error('media not ready');})]);if(seq!==gen||hidden())return;
  visual.classList.add('avatar-live');diagnostic('Video ready; fading in before speech');await sleep(350);if(seq!==gen||hidden())return;
  phase='ready';diagnostic('Video visible and audio ready; waiting for HA commit');await rpc('ready',id);
 }catch(e){if(seq===gen)await end(false,'Avatar connection or readiness failed');}
}
async function speak(id){
 const seq=gen,c=client;clearTimeout(finish);finish=null;phase='speaking';heard=false;sent=false;stage('RESPONDING');diagnostic('HA committed; requesting speech audio');
 try{
  const r=await rpc('take',id);if(seq!==gen||hidden())return;
  const pcm=unb64(r.pcm);diagnostic('Speech audio received');document.body.classList.remove('dim');
  for(let i=0;i<pcm.length;i+=6000){if(seq!==gen)return;c.sendAudioData(pcm.slice(i,i+6000));await sleep(175);}
  if(seq===gen){sent=true;finish=setTimeout(()=>{if(seq===gen&&phase==='speaking')end(true);},6500);}
 }catch(e){if(seq===gen)await end(false,'Speech audio handoff failed');}
}
async function poll(){
 if(hidden()||!key||busy||Date.now()<openRetry)return;
 busy=true;const g=gen;try{
  const r=await rpc('poll');if(g!==gen)return;fastVoice(r.voice_status);label('Avatar Linked');
  if(r.phase==='preparing'&&phase==='idle'){stage('CONNECTING');document.body.classList.remove('dim');}
  else if(r.phase==='prepared'&&phase==='idle'){// connect asynchronously so heartbeat continues during WebRTC handshake
    connect(r.id);
  }else if(r.phase==='committed'&&phase==='ready'&&job===r.id){speak(r.id);}
  else if(r.phase==='idle'&&(phase!=='idle'||window.nexusAvatarStage)){diagnostic('Server ended avatar session');clear();}
 }catch(e){diagnostic('Avatar link interrupted');session=null;fastVoice(null);clear();label('Avatar Offline');openRetry=Date.now()+3500;}finally{busy=false;}
}
function closeDialog(){keybox.value='';if(dlg.close)dlg.close();else dlg.removeAttribute('open');link.focus();}
link.onclick=()=>{if(dlg.showModal)dlg.showModal();else dlg.setAttribute('open','');msg.textContent=key?lastDiagnostic:'Enter pairing code from HA logs.';keybox.focus();};
$('avatarConnect').onclick=async()=>{try{const v=keybox.value.trim();if(unb64(v).length!==16)throw Error('Enter the 22-character code.');clear();session=null;key=v;openRetry=0;await rpc('poll');localStorage.setItem('nexus-avatar-pair',key);label('Avatar Linked');closeDialog();}catch(e){key='';session=null;msg.textContent=e.message;label('Avatar Link');}};
$('avatarSpeak').onclick=()=>{fastVoice(null);clear();key='';session=null;localStorage.removeItem('nexus-avatar-pair');label('Avatar Link');closeDialog();};
$('avatarStop').onclick=closeDialog;dlg.addEventListener('cancel',e=>{e.preventDefault();closeDialog();});
dlg.addEventListener('keydown',e=>{let k=e.key||({38:'ArrowUp',40:'ArrowDown',461:'Back'}[e.keyCode]);if(k==='Back'||k==='Escape'){e.preventDefault();closeDialog();}else if(['ArrowUp','ArrowDown'].includes(k)){const a=[keybox,$('avatarConnect'),$('avatarSpeak'),$('avatarStop')];e.preventDefault();a[Math.max(0,Math.min(3,a.indexOf(document.activeElement)+(k==='ArrowDown'?1:-1)))].focus();}});
for(const ev of ['visibilitychange','webkitvisibilitychange'])document.addEventListener(ev,()=>{if(hidden()){fastVoice(null);clear();session=null;}else poll();});
window.addEventListener('pagehide',()=>{fastVoice(null);clear();session=null;});
for(const el of [...document.querySelectorAll('.tile'),$('lgOrig'),$('setup')])el.addEventListener('click',()=>{if(phase!=='idle')end(false);},true);
setInterval(poll,1000);poll();
