(function(){'use strict';
var $=function(id){return document.getElementById(id);};
var keys=['tv','voice','inside','weather','washerPower','dryerPower','washerStatus','dryerStatus','washerActive','dryerActive','frontCamera','backCamera'];
var mapping={},ids=keys.slice(),tv='tv',voice='voice',inside='inside';keys.forEach(function(k){mapping[k]=k;});
var savedUrl='', savedKey='';try{savedUrl=localStorage.getItem('nexus-gateway-url')||'';savedKey=localStorage.getItem('nexus-gateway-key')||'';}catch(e){}
var tiles=[['▣','LiveTV','Live TV','#9ce6ff'],['peacock','Peacock','Peacock','#f5d55b'],['P+','Paramount+','Paramount+','#70aaff'],['N','Netflix','Netflix','#ff4355'],['prime','Prime','Prime Video','#70d8ff'],['pluto','PlutoTV','Pluto TV','#f8df55'],['hulu','Hulu','Hulu','#40e39a'],['▱','Chromecast','Chromecast','#a4d9ff']];
var states={},ready=false,idle=null,lastFocus=null,timer=null,generation=0,current=null,inFlight=false,pairing=false,lastSuccess=0,startedAt=0,resumeTimer=null;
function set(id,v){$(id).textContent=v;} function valid(e){return e&&e.state!=='unavailable'&&e.state!=='unknown';} function state(id){return states[id];} function number(id){var e=state(id);return valid(e)&&e.state.trim()!==''&&isFinite(Number(e.state))?Number(e.state):null;}
function render(){var w=state(mapping.weather), t=state(inside), a=number(mapping.washerPower), b=number(mapping.dryerPower), v=state(voice), wa=state(mapping.washerActive), dr=state(mapping.dryerActive);set('inside',valid(t)?t.state+' '+(t.attributes.unit_of_measurement||''):'UNAVAILABLE');set('outside',valid(w)&&w.attributes.temperature!=null?w.attributes.temperature+' '+(w.attributes.temperature_unit||''):'—');set('weather',valid(w)?w.state.replace(/_/g,' '):'Weather unavailable');set('energy',a!==null&&b!==null?(a+b).toFixed(2)+' W':'—');set('laundry',valid(wa)&&valid(dr)?(wa.state==='on'||dr.state==='on'?'ACTIVE':'IDLE'):'UNKNOWN');set('laundrysub',['washer','dryer'].map(function(n){var e=state(mapping[n+'Status']);return n+': '+(valid(e)?e.state:'unknown');}).join(' / '));var count=ids.slice(-2).filter(function(id){return valid(state(id));}).length;set('security',count+' / 2');set('securitysub','Camera entities available · detection unverified');renderSafety();renderVehicle();renderVoice();document.dispatchEvent(new Event('nexus-status-rendered'));}
function renderSafety(){var e=state('safety'),a=e&&e.attributes||{},labels={clear:'NO ALERTS',attention:'ATTENTION',alert:'SAFETY ALERT',offline:'OFFLINE'},mode=e&&Object.prototype.hasOwnProperty.call(labels,e.state)?e.state:'offline';$('safetyPanel').setAttribute('data-safety',mode);set('safety',labels[mode]);['smoke','co','leak'].forEach(function(k){var row=a[k],n=k==='smoke'?4:k==='co'?3:2;var validRow=row&&Number.isInteger(row.clear)&&Number.isInteger(row.active)&&Number.isInteger(row.unknown)&&row.clear>=0&&row.active>=0&&row.unknown>=0&&row.clear+row.active+row.unknown===n;set('safety-'+k,mode==='offline'||!validRow?'—':row.aux_alert===true?'ALERT':row.active>0?row.active+' ALERT':row.unknown>0?row.unknown+' UNKNOWN':row.clear+'/'+n+' CLEAR');});set('safety-detail',mode==='offline'?'Status unavailable':typeof a.detail==='string'?a.detail:'');}
function renderVehicle(){
  var fuel=number('bmwFuel'),mileage=number('bmwMileage'),check=state('bmwCheck');
  if(fuel===null||fuel<0||fuel>100)fuel=null;
  var checkState=check&&(check.state==='on'||check.state==='off')?check.state:'unknown';
  $('vehiclePanel').setAttribute('data-vehicle',checkState==='on'||fuel!==null&&fuel<15?'attention':fuel===null&&checkState==='unknown'?'unknown':'normal');
  set('vehicle-fuel',fuel===null?'—':Math.round(fuel)+'%');
  $('vehicle-meter').style.width=(fuel===null?0:fuel)+'%';
  var line=checkState==='on'?'CHECK ENGINE LIGHT ON':checkState==='off'?'Engine light clear':'Engine light unknown';
  if(mileage!==null&&mileage>=0){var unit=state('bmwMileage').attributes&&state('bmwMileage').attributes.unit_of_measurement; if(unit==='mi'||unit==='km')line+=' · '+Math.round(mileage).toLocaleString('en-US')+' '+unit;}
  set('vehicle-status',line);
  function stamp(alias){var e=state(alias);if(!valid(e))return '';var d=new Date(e.state);if(!isFinite(d.getTime())||d.getTime()>Date.now()+300000)return '';var today=new Date();return d.toDateString()===today.toDateString()?d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):d.toLocaleDateString([],{month:'short',day:'numeric',year:d.getFullYear()===today.getFullYear()?undefined:'numeric'});}
  var f=stamp('bmwFuelTime'),c=stamp('bmwCheckTime');
  set('vehicle-sample',f&&c&&f===c?'Read '+f:(f?'Fuel '+f:'Fuel time unknown')+' · '+(c?'Engine '+c:'Engine time unknown'));
}
function renderVoice(){var v=state(voice),fast=window.nexusFastVoice||null;var voiceState=fast&&fast.expires>Date.now()?fast.state:(valid(v)?v.state:'');var avatarStage=window.nexusAvatarStage||'';set('corestate',avatarStage||(voiceState?(voiceState==='idle'?'AWAITING COMMAND':voiceState.toUpperCase()):'VOICE STATUS UNKNOWN'));}
function status(s){set('connection','● '+s);} function clear(){states={};ready=false;render();set('corestate','OFFLINE');} function popup(title,body){set('mt',title);set('mb',body);lastFocus=document.activeElement;openDialog($('modal'));$('close').focus();} function openDialog(d){if(d.showModal)d.showModal();else d.setAttribute('open','');} function closeDialog(d){if(d.close)d.close();else d.removeAttribute('open');if(lastFocus)lastFocus.focus();}
var encoder=typeof TextEncoder==='function'?new TextEncoder():null,decoder=typeof TextDecoder==='function'?new TextDecoder():null,salt=encoder&&encoder.encode('nexus-tv-gateway-v1');
function bytes64(bytes){var s='';for(var i=0;i<bytes.length;i++)s+=String.fromCharCode(bytes[i]);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function unbytes64(s){if(typeof s!=='string'||!/^[A-Za-z0-9_-]+$/.test(s))throw Error('Invalid pairing data');var v=atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4));return Uint8Array.from(v,function(c){return c.charCodeAt(0);});}
function parseOrigin(v){var u=new URL(v.trim()),a=u.hostname.split('.').map(Number);var priv=a.length===4&&a.every(function(n){return Number.isInteger(n)&&n>=0&&n<=255;})&&(a[0]===10||a[0]===192&&a[1]===168||a[0]===172&&a[1]>=16&&a[1]<=31);if(u.protocol!=='http:'||!priv||u.username||u.password||u.pathname!=='/'||u.search||u.hash||u.port!=='8765')throw Error('Use the local IPv4 gateway address with port 8765.');return u.origin;}
function apiRequest(url,options){return new Promise(function(resolve,reject){var xhr=new XMLHttpRequest();xhr.open(options&&options.method||'GET',url,true);xhr.timeout=options&&options.timeout||7000;xhr.onload=function(){if(xhr.status!==200){reject(Error('Gateway request rejected ('+xhr.status+')'));return;}try{resolve(JSON.parse(xhr.responseText));}catch(e){reject(Error('Invalid gateway response'));}};xhr.onerror=function(){reject(Error('Gateway not reachable'));};xhr.ontimeout=function(){reject(Error('Gateway timeout'));};if(options&&options.body)xhr.setRequestHeader('Content-Type','text/plain');xhr.send(options&&options.body||null);});}
async function createSession(url,key){if(!encoder||!decoder||!window.crypto||!crypto.subtle)throw Error('Secure cryptography is unavailable on this TV. No data sent.');var raw=unbytes64(key);if(raw.length!==16)throw Error('Enter the 22-character gateway pairing key.');var base=await crypto.subtle.importKey('raw',raw,'HKDF',false,['deriveKey']);async function derive(info,usage){return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:salt,info:encoder.encode(info)},base,{name:'AES-GCM',length:256},false,[usage]);}var reqKey=await derive('request','encrypt'),resKey=await derive('response','decrypt');var challenge=await apiRequest(url+'/challenge');if(!challenge.epoch)throw Error('Invalid gateway challenge');return {url:url,epoch:challenge.epoch,reqKey:reqKey,resKey:resKey};}
async function rpc(session,op,source){var iv=crypto.getRandomValues(new Uint8Array(12));var req={epoch:session.epoch,ts:Date.now()/1000,op:op};if(source)req.source=source;var sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv:iv,additionalData:encoder.encode('nexus-v1-request')},session.reqKey,encoder.encode(JSON.stringify(req)));var packet=await apiRequest(session.url+'/rpc',{method:'POST',timeout:op==='original_home'?15000:7000,body:JSON.stringify({iv:bytes64(iv),data:bytes64(new Uint8Array(sealed))})});var reply=JSON.parse(decoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unbytes64(packet.iv),additionalData:encoder.encode('nexus-v1-response')},session.resKey,unbytes64(packet.data))));if(reply.request!==bytes64(iv))throw Error('Gateway response mismatch');if(!reply.ok)throw Error(reply.error||'Gateway operation failed');return reply;}
function stop(){generation++;clearTimeout(timer);timer=null;current=null;inFlight=false;pairing=false;lastSuccess=0;startedAt=0;clear();status('OFFLINE');}
function hidden(){return typeof document.hidden==='boolean'?document.hidden:document.webkitHidden===true;}
function schedule(g){clearTimeout(timer);timer=null;if(g===generation&&!hidden())timer=setTimeout(function(){timer=null;poll(g);},10000);}
async function poll(g){if(g!==generation||hidden()||inFlight||pairing||!savedUrl||!savedKey)return;inFlight=true;startedAt=Date.now();try{if(!current){var sess=await createSession(savedUrl,savedKey);if(g!==generation)return;current=sess;}var reply=await rpc(current,'status');if(g!==generation)return;states=reply.states||{};ready=true;lastSuccess=Date.now();status('LOCAL CONNECTED');render();}catch(e){if(g!==generation)return;current=null;clear();status('LOCAL RECONNECTING');}finally{if(g===generation){inFlight=false;schedule(g);}}}
async function pair(url,key){stop();pairing=true;var g=generation;status('PAIRING');try{var session=await createSession(url,key);var reply=await rpc(session,'status');if(g!==generation)return;current=session;savedUrl=url;savedKey=key;try{localStorage.setItem('nexus-gateway-url',url);localStorage.setItem('nexus-gateway-key',key);}catch(e){}states=reply.states||{};ready=true;lastSuccess=Date.now();status('LOCAL CONNECTED');render();exitSetup();schedule(g);}catch(e){if(g!==generation)return;status('PAIR FAILED');set('setupError',e.message||'Pairing failed. Check gateway and key.');}finally{if(g===generation)pairing=false;}}
async function launch(t){if(!ready||!current||inFlight){popup(t[1],'Local gateway not ready. No command sent.');return;}var e=state(tv);if(!valid(e)||['on','playing','paused','idle','buffering'].indexOf(e.state)<0||!e.attributes.source_list||e.attributes.source_list.indexOf(t[2])<0){popup(t[1],'TV or source unavailable. No command sent.');return;}var g=generation;inFlight=true;startedAt=Date.now();clearTimeout(timer);timer=null;try{await rpc(current,'launch',t[2]);}catch(e){if(g===generation)popup(t[1],e.message||'Launch not confirmed');}finally{if(g===generation){inFlight=false;schedule(g);}}}
tiles.forEach(function(t){var b=document.createElement('button'), x=document.createElement('b');b.className='tile';x.textContent=t[0];x.style.color=t[3];if(t[0].length>3)x.style.fontSize='clamp(15px,1.8vw,34px)';b.appendChild(x);b.appendChild(document.createTextNode(t[1]));b.onclick=function(){launch(t);};$('dock').appendChild(b);});
var settingIds=['editUrl','editToken','connect','save','cancel'],editFields={editUrl:'url',editToken:'token'},fieldRows={url:'editUrl',token:'editToken'};
function urlValue(){return parseOrigin($('url').value);}
function persistUrl(){try{var u=urlValue();localStorage.setItem('nexus-gateway-url',u);}catch(e){}}
function exitSetup(){$('token').value='';closeDialog($('settings'));}
Object.keys(editFields).forEach(function(id){$(id).onclick=function(){$(editFields[id]).focus();$(editFields[id]).click();};});
['input','change','blur'].forEach(function(ev){$('url').addEventListener(ev,persistUrl);});
$('setup').onclick=function(){lastFocus=document.activeElement;try{$('url').value=localStorage.getItem('nexus-gateway-url')||savedUrl;}catch(e){$('url').value=savedUrl;}$('token').value='';set('setupError','');openDialog($('settings'));$('editUrl').focus();};
$('settings').addEventListener('cancel',function(e){e.preventDefault();exitSetup();});$('cancel').onclick=exitSetup;
$('save').onclick=function(){try{urlValue();persistUrl();exitSetup();}catch(e){set('setupError',e.message);}};
$('connect').onclick=function(){var u,k;try{u=urlValue();k=$('token').value.trim()||savedKey;if(!k||unbytes64(k).length!==16)throw Error('Enter the gateway pairing key from your HA app.');}catch(e){set('setupError',e.message);return;}set('setupError','Pairing…');pair(u,k);};
var homePending=false;
$('lgOrig').onclick=async function(){
  if(homePending)return;
  homePending=true;var g=generation,button=$('lgOrig');
  button.textContent='LG ORIG …';
  try{
    // Wait for a foreground status request rather than rejecting a normal button press.
    for(var i=0;i<85&&inFlight&&g===generation;i++)await new Promise(function(resolve){setTimeout(resolve,100);});
    if(g!==generation||hidden())return;
    if(!ready||!current||inFlight)throw Error('Local gateway not ready. Reconnect and try again.');
    inFlight=true;startedAt=Date.now();clearTimeout(timer);timer=null;
    try{await rpc(current,'original_home');}finally{if(g===generation){inFlight=false;schedule(g);}}
  }catch(e){if(g===generation)popup('LG Original Home',e.message||'Home launch not confirmed');}
  finally{homePending=false;button.textContent='LG ORIG';}
};
$('close').onclick=function(){closeDialog($('modal'));};$('theme').onclick=function(){document.body.classList.toggle('collective');};$('motion').onclick=function(){document.body.classList.toggle('reduced');};$('ambient').onclick=function(){document.body.classList.toggle('ambient');$('ambient').textContent=document.body.classList.contains('ambient')?'Exit ambient':'Ambient';};function tick(){var d=new Date();set('clock',d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}));set('date',d.toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'}).toUpperCase());}tick();setInterval(tick,1000);
// Standby is app-local; never inhibit or reset the native LG screensaver.
var standbyTest=false,standbyActive=false,standbyFocus=null,standbyDeadline=0,blockedKey=null;
function voiceBusy(){var v=state(voice),fast=window.nexusFastVoice,vs=fast&&fast.expires>Date.now()?fast.state:(valid(v)?v.state:'');return ['listening','processing','responding'].indexOf(vs)>=0||!!window.nexusAvatarStage;}
function standbyAllowed(){return !hidden()&&!voiceBusy()&&!$('settings').open&&!$('modal').open&&!$('avatarDialog').open&&$('safetyPanel').getAttribute('data-safety')!=='alert';}
function standbyClock(){var d=new Date();set('standbyClock',d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}));set('standbyDate',d.toLocaleDateString([],{weekday:'long',month:'long',day:'numeric'}));}
function enterStandby(){if(!standbyAllowed()){wake();return;}standbyFocus=document.activeElement;standbyActive=true;standbyClock();document.body.classList.add('nexus-standby');$('standby').setAttribute('aria-hidden','false');}
function wake(){var was=standbyActive;standbyActive=false;document.body.classList.remove('nexus-standby','dim');$('standby').setAttribute('aria-hidden','true');if(was&&standbyFocus&&standbyFocus.focus){try{standbyFocus.focus();}catch(e){}}standbyFocus=null;clearTimeout(idle);standbyDeadline=Date.now()+(standbyTest?30000:900000);idle=setTimeout(function elapsed(){var remaining=standbyDeadline-Date.now();if(remaining>0){idle=setTimeout(elapsed,remaining);return;}enterStandby();},standbyTest?30000:900000);}
function standbyVoiceActivity(){if(voiceBusy()||$('safetyPanel').getAttribute('data-safety')==='alert')wake();}
$('standbyTest').onclick=function(){standbyTest=!standbyTest;set('standbyTest',standbyTest?'Standby: 30s test':'Standby: 15m');wake();};
document.addEventListener('nexus-fast-voice',standbyVoiceActivity);
document.addEventListener('nexus-avatar-stage',standbyVoiceActivity);
document.addEventListener('nexus-status-rendered',standbyVoiceActivity);
setInterval(function(){if(standbyActive){standbyClock();if(!standbyAllowed())wake();}},1000);
document.addEventListener('mousemove',wake);
document.addEventListener('click',function(e){if(standbyActive){e.preventDefault();e.stopImmediatePropagation();wake();}},true);
document.addEventListener('click',wake);
document.addEventListener('keydown',function(e){var code=e.code||e.keyCode||e.key;if(standbyActive||blockedKey!==null){blockedKey=code;e.preventDefault();e.stopImmediatePropagation();wake();}},true);
document.addEventListener('keyup',function(e){if(blockedKey!==null){blockedKey=null;e.preventDefault();e.stopImmediatePropagation();}},true);
document.addEventListener('keydown',function(e){wake();var key=(e.key&&e.key!=='Unidentified'?e.key:'')||({37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown',13:'Enter',27:'Escape',461:'Back'}[e.keyCode]||'');var back=key==='Escape'||key==='Back'||key==='Backspace'&&!fieldRows[document.activeElement.id]||e.keyCode===461;var dlg=$('settings').open?$('settings'):$('modal').open?$('modal'):null;
if($('avatarDialog').open)return;
if(dlg===$('settings')){var active=document.activeElement.id,row=fieldRows[active],i=settingIds.indexOf(row||active),n=i;
if(back){e.preventDefault();if(row){$(row).focus();}else{exitSetup();}return;}
if(key==='ArrowUp'||key==='ArrowDown'){e.preventDefault();n=Math.max(0,Math.min(settingIds.length-1,i+(key==='ArrowUp'?-1:1)));$(settingIds[n]).focus();return;}
if(!row&&(key==='ArrowLeft'||key==='ArrowRight')){e.preventDefault();n=Math.max(0,Math.min(settingIds.length-1,i+(key==='ArrowLeft'?-1:1)));$(settingIds[n]).focus();return;}
if(!row&&key==='Enter'&&i>=0){e.preventDefault();$(active).click();return;}
if(row&&key==='Enter'&&active!=='mapping'){e.preventDefault();$(row).focus();return;}
return;}
if(back){if(dlg){e.preventDefault();closeDialog(dlg);}else if(document.body.classList.contains('ambient'))$('ambient').click();return;}if(dlg)return;
var bs=Array.prototype.slice.call(document.querySelectorAll('.tile,.tools button')), i=bs.indexOf(document.activeElement), n=i;if(key==='ArrowLeft')n=Math.max(0,i-1);else if(key==='ArrowRight')n=Math.min(bs.length-1,i+1);else if(key==='ArrowDown')n=i<8?8+Math.min(Math.max(i,0),bs.length-9):i;else if(key==='ArrowUp')n=i>=8?i-8:i;else return;e.preventDefault();bs[Math.max(0,n)].focus();});function ensureConnection(){
  if(hidden()||pairing||!savedUrl||!savedKey)return;
  // Frozen webOS timers or an interrupted XHR must not hold the client offline forever.
  if((inFlight&&Date.now()-startedAt>20000)||(ready&&Date.now()-lastSuccess>25000)){stop();}
  if(!inFlight&&timer===null)poll(generation);
}
function resume(){
  blockedKey=null;wake();
  if(!hidden())ensureConnection();
  clearTimeout(resumeTimer);
  // webOSRelaunch can precede actual visibility; check again after foreground transition.
  resumeTimer=setTimeout(function(){resumeTimer=null;ensureConnection();},1200);
}
function visibility(){if(hidden()){blockedKey=null;clearTimeout(idle);clearTimeout(resumeTimer);resumeTimer=null;stop();}else resume();}
document.addEventListener('visibilitychange',visibility);
document.addEventListener('webkitvisibilitychange',visibility);
document.addEventListener('webOSLaunch',resume);
document.addEventListener('webOSRelaunch',resume);
window.addEventListener('pageshow',resume);
window.addEventListener('focus',resume);
window.addEventListener('pagehide',function(){clearTimeout(resumeTimer);resumeTimer=null;stop();});
// The watchdog does not poll HA directly and does nothing when hidden or unpaired.
document.addEventListener('nexus-avatar-stage',renderVoice);
document.addEventListener('nexus-fast-voice',renderVoice);
setInterval(ensureConnection,3000);
wake();clear();document.querySelector('.tile').focus();
if(savedUrl&&savedKey)resume();else status('PAIR REQUIRED');
})();