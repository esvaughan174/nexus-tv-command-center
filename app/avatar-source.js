import {SimliClient,LogLevel} from 'simli-client';
const $=id=>document.getElementById(id), dialog=$('avatarDialog'), video=$('avatarVideo'), audio=$('avatarAudio'), visual=$('coreVisual');
const code=$('avatarCode'), connect=$('avatarConnect'), speak=$('avatarSpeak'), stop=$('avatarStop'), button=$('avatarTest'), label=$('avatarStatus');
let phase='idle', serial=0, active=null, timer=null, finish=null, polling=false, api='', access='', spoken=false,sent=false;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function msg(v){label.textContent=v;}
function ui(){connect.disabled=phase!=='idle';speak.disabled=phase!=='ready';code.disabled=phase!=='idle';}
function hidden(){return document.hidden||document.webkitHidden;}
function base(){
 const raw=localStorage.getItem('nexus-gateway-url')||'', u=new URL(raw), a=u.hostname.split('.').map(Number);
 if(u.protocol!=='http:'||u.port!=='8765'||u.username||u.password||a.length!==4||!a.every(n=>Number.isInteger(n)&&n>=0&&n<=255)||!(a[0]===10||a[0]===192&&a[1]===168||a[0]===172&&a[1]>=16&&a[1]<=31))throw Error('Pair the local gateway first.');
 return 'http://'+u.hostname+':8766';
}
async function request(path,method='GET',auth=false){
 const controller=typeof AbortController==='function'?new AbortController():null;
 const t=setTimeout(()=>{if(controller)controller.abort();},35000);
 try {return await fetch(api+path,{method,headers:auth?{'x-lab-code':access}:{},cache:'no-store',signal:controller?controller.signal:undefined});}
 finally{clearTimeout(t);}
}
function hideDialog(){if(dialog.open){if(dialog.close)dialog.close();else dialog.removeAttribute('open');}}
async function close(reason='Session stopped',show=false){
 ++serial;clearTimeout(timer);clearTimeout(finish);phase='idle';const old=active;active=null;access='';code.value='';
 visual.classList.remove('avatar-live');video.srcObject=null;audio.srcObject=null;msg(reason);ui();button.textContent='Avatar Test';
 if(!show)hideDialog();else if(!dialog.open){if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');}
 if(old){try{await old.stop();}catch(e){}}
}
button.onclick=()=>{
 if(phase!=='idle'){close();return;}
 try{api=base();msg('Enter the lab access code.');ui();if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');code.focus();}catch(e){msg(e.message);if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');}
};
connect.onclick=async()=>{
 if(phase!=='idle'||hidden())return;
 if(!/^[a-f0-9]{10}$/i.test(code.value.trim())){msg('Enter the 10-character code from HA App logs.');return;}
 const seq=++serial;access=code.value.trim();phase='connecting';ui();msg('Preparing voice and connecting…');timer=setTimeout(()=>{if(seq===serial)close('Session timed out.',true);},65000);
 try{
  const r=await request('/api/token','POST',true);const d=await r.json();if(seq!==serial)return;
  if(!r.ok)throw Error(d.error||'Token failed.');
  const c=new SimliClient(d.session_token,video,audio,null,LogLevel.ERROR);active=c;
  c.on('stop',()=>{if(seq===serial)close('Session ended.');});
  c.on('error',()=>{if(seq===serial)close('Avatar error.',true);});
  c.on('speaking',()=>{if(seq===serial&&phase==='speaking')spoken=true;});
  c.on('silent',()=>{if(seq===serial&&phase==='speaking'&&spoken&&sent){clearTimeout(finish);finish=setTimeout(()=>{if(seq===serial)close('Sample complete.');},1200);}});
  await Promise.race([c.start(),sleep(18000).then(()=>{throw Error('Avatar connection timed out.');})]);
  if(seq!==serial)return;phase='ready';visual.classList.add('avatar-live');msg('Connected. Select Play sample.');ui();speak.focus();
  finish=setTimeout(()=>{if(seq===serial)close('No sample requested.');},10000);
 }catch(e){if(seq===serial)close(e.message||'Avatar unavailable.',true);}
};
speak.onclick=async()=>{
 if(phase!=='ready'||!active||hidden())return;
 const seq=serial,c=active;clearTimeout(finish);phase='speaking';spoken=false;sent=false;ui();
 try{
  audio.muted=false;await audio.play();if(seq!==serial)return;
  hideDialog();button.textContent='Stop Avatar';button.focus();document.body.classList.remove('dim');
  const r=await request('/api/sample','GET',true);if(!r.ok)throw Error('Sample unavailable.');
  const bytes=new Uint8Array(await r.arrayBuffer());if(seq!==serial)return;
  for(let i=0;i<bytes.length;i+=6000){if(seq!==serial)return;c.sendAudioData(bytes.slice(i,i+6000));await sleep(175);}
  if(seq!==serial)return;sent=true;finish=setTimeout(()=>{if(seq===serial)close('Sample complete.');},6000);
 }catch(e){if(seq===serial)close(e.message||'Playback failed.',true);}
};
stop.onclick=()=>close();
dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
dialog.addEventListener('keydown',e=>{const k=e.key||({461:'Back',27:'Escape',37:'ArrowLeft',39:'ArrowRight',38:'ArrowUp',40:'ArrowDown'}[e.keyCode]);if(k==='Back'||k==='Escape'){e.preventDefault();close();return;}if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(k)&&(document.activeElement!==code||k==='ArrowDown'||k==='ArrowUp')){const a=[code,connect,speak,stop].filter(el=>!el.disabled),i=a.indexOf(document.activeElement);e.preventDefault();a[Math.max(0,Math.min(a.length-1,i+(['ArrowDown','ArrowRight'].includes(k)?1:-1)))].focus();}});
for(const ev of ['visibilitychange','webkitvisibilitychange'])document.addEventListener(ev,()=>{if(hidden()&&phase!=='idle')close();});
window.addEventListener('pagehide',()=>{if(phase!=='idle')close();});
for(const el of [...document.querySelectorAll('.tile'),$('lgOrig'),$('setup')])el.addEventListener('click',()=>{if(phase!=='idle')close();},true);
setInterval(async()=>{if(phase==='idle'||polling)return;const seq=serial;polling=true;try{const r=await request('/api/status');const d=await r.json();if(seq===serial&&(!r.ok||!d.eligible))close('Command Center is no longer eligible.');}catch(e){if(seq===serial)close('Eligibility lost.');}finally{polling=false;}},1000);
ui();
