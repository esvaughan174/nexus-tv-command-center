'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const input=fs.readFileSync(process.argv[2]||'app/app.js','utf8');
const start=input.indexOf('// Standby is app-local'),end=input.indexOf("document.addEventListener('keydown',function(e){wake();",start);
assert(start>=0&&end>start);
let now=0,next=0,timers=new Map(),hidden=false,voice='standby',safety='clear',classes=new Set(),events={},els={};
function element(id){return els[id]||(els[id]={open:false,focus(){},setAttribute(k,v){this[k]=v;},getAttribute(k){return id==='safetyPanel'?safety:this[k];}});}
const ctx={Date:class extends Date{static now(){return now;}},window:{},document:{activeElement:element('tile'),body:{classList:{add(...a){a.forEach(x=>classes.add(x));},remove(...a){a.forEach(x=>classes.delete(x));}}},addEventListener(n,fn,c){(events[n]||(events[n]=[])).push({fn,c});}},$:element,set:(k,v)=>element(k).textContent=v,state:()=>({state:voice}),voice:'voice',valid:e=>!!e,hidden:()=>hidden,idle:null,setTimeout:(fn,ms)=>{timers.set(++next,{fn,at:now+ms});return next;},clearTimeout:id=>timers.delete(id),setInterval:()=>0};
vm.createContext(ctx);vm.runInContext(input.slice(start,end),ctx);
function advance(ms){const until=now+ms;for(;;){const due=[...timers].filter(([,t])=>t.at<=until).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;timers.delete(due[0]);now=due[1].at;due[1].fn();}now=until;}
function fire(name,event={}){let prevented=false,stopped=false;event.preventDefault=()=>{prevented=true;};event.stopImmediatePropagation=()=>{stopped=true;};for(const {fn} of (events[name]||[]).sort((a,b)=>Number(!!b.c)-Number(!!a.c))){fn(event);if(stopped)break;}return prevented;}
const active=()=>classes.has('nexus-standby');
ctx.wake();advance(899999);assert(!active());advance(1);assert(active());
assert(fire('keydown',{key:'Enter'}));assert(!active());assert(fire('keyup',{key:'Enter'}));
element('standbyTest').onclick();advance(29999);assert(!active());advance(1);assert(active());
ctx.window.nexusFastVoice={state:'listening',expires:now+3000};fire('nexus-fast-voice');assert(!active());
ctx.window.nexusFastVoice=null;voice='responding';fire('nexus-status-rendered');advance(30000);assert(!active());
voice='standby';advance(30000);assert(active());
ctx.window.nexusAvatarStage='CONNECTING';fire('nexus-avatar-stage');assert(!active());ctx.window.nexusAvatarStage='';
element('settings').open=true;advance(30000);assert(!active());element('settings').open=false;advance(30000);assert(active());
safety='alert';fire('nexus-status-rendered');assert(!active());advance(30000);assert(!active());safety='clear';advance(30000);assert(active());
assert(fire('click'));assert(!active());hidden=true;advance(30000);assert(!active());hidden=false;
element('standbyTest').onclick();advance(30000);assert(!active());advance(870000);assert(active());
console.log('Standby tests passed: 15m/30s timers, remote wake, voice wake, avatar stage, dialog guard, alert priority, hidden guard.');
