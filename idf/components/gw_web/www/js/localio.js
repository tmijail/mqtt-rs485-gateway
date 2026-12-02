// Issue #311: the card Local I/O (#210 #211 #217 #218 #221).
import { $, cfg } from "./core.js";
import { esc, field, inv191, invOpt } from "./fields.js";
import { qi } from "./help.js";

/* #210 #211 #217 #218 #221: the card Local I/O. Its tables write local_io.di, do_failsafe,
   do_pulse_ms, rules (two columns of the DO table: one rule for each DO), fast_counters,
   run_hours and buzzer.alarms. readLio() changes a key only where a control differs from the
   document, so the form alone gives no change; it also sets data-perr of each control to the
   path of its error (#191), from the arrays that it writes. */
const LIO_SAFE=["off","on","hold"],LIO_MODE=["follow","invert","toggle"],LIO_AL=[["config_error","Configuration rejected"],["mqtt_down","No MQTT session"],["device_offline","Device offline"]];
const lioArr=(o,k)=>o&&Array.isArray(o[k])?o[k]:[];
/* the defaults of gw_config.c for an absent key of Local I/O */
const LIO_DEF={deb:20,pulse:0,glitch:1000};
const lioDoc=()=>cfg&&cfg.local_io&&typeof cfg.local_io==="object"?cfg.local_io:{};
function lioEff(){const l=lioDoc(),di=lioArr(l,"di"),fs=lioArr(l,"do_failsafe"),pu=lioArr(l,"do_pulse_ms"),fc=lioArr(l,"fast_counters"),rh=lioArr(l,"run_hours"),ru=lioArr(l,"rules"),m={di:[],dout:[]};
 for(let i=0;i<8;i++){const d=di[i]&&typeof di[i]==="object"?di[i]:{},f=fc.find(x=>x&&x.di===i+1),r=ru.find(x=>x&&x.do===i+1);
  m.di.push({invert:d.invert??false,deb:d.debounce_ms??LIO_DEF.deb,fast:!!f,glitch:f?(f.glitch_ns??LIO_DEF.glitch):LIO_DEF.glitch,rh:rh.includes(`DI/${i+1}`)});
  m.dout.push({safe:fs[i]??"off",pulse:pu[i]??LIO_DEF.pulse,rule:r?r.di:0,mode:r?(r.mode??"follow"):"follow",rh:rh.includes(`DO/${i+1}`)})}
 const bz=l.buzzer&&typeof l.buzzer==="object"?l.buzzer:{};m.alarms=lioArr(bz,"alarms");return m}
/* a value that is not an option (ok(v) false, when given) shows as "(invalid value)" (invOpt) */
const lioOpt=(v,opts,ok)=>{const bad=ok?!ok(v):!opts.some(([x])=>String(x)===String(v));
 return (bad?invOpt(String(v)):"")+opts.map(([x,t])=>`<option value="${esc(x)}"${!bad&&String(x)===String(v)?" selected":""}>${esc(t)}</option>`).join("")};
const lioTh=(l,h,c)=>`<th${c?' class="chk"':""}><span class="lbl">${l}${qi(h,l)}</span></th>`;
export function renderLio(){
 const m=lioEff();
 $("#f-lio").innerHTML=field("local_io.failsafe_s","Safe state after (s)","int",0,0,{help:"fs"})+field("local_io.counter_save_s","Counter save interval (s)","int",0,0,{help:"csave"});
 $("#lio-di").innerHTML=`<colgroup><col style="width:64px"><col style="width:90px"><col style="width:150px"><col style="width:190px"><col style="width:170px"><col style="width:110px"><col></colgroup><tr><th>DI</th>${lioTh("Invert","inv",1)+lioTh("Debounce (ms)","deb")+lioTh("Counter","cnt")+lioTh("Glitch filter (ns)","glitch")+lioTh("Run hours","rh",1)}<th></th></tr>`+
  m.di.map((d,i)=>{const n=`DI ${i+1}`;return `<tr data-i="${i}"><td class="ch">${n}</td><td class="chk"><input type="checkbox" data-lio="inv" data-perr="local_io.di.${i}.invert" aria-label="${n} · Invert"${d.invert?" checked":""}></td>`+
   `<td><input data-lio="deb" data-perr="local_io.di.${i}.debounce_ms" aria-label="${n} · Debounce (ms)" value="${esc(d.deb)}"></td>`+
   `<td><select data-lio="cnt" aria-label="${n} · Counter">${lioOpt(d.fast?"fast":"deb",[["deb","debounced"],["fast","fast (PCNT)"]])}</select></td>`+
   `<td><span class="mut${d.fast?" hidden":""}">—</span><input data-lio="gl" class="${d.fast?"":"hidden"}" aria-label="${n} · Glitch filter (ns)" value="${esc(d.glitch)}"></td>`+
   `<td class="chk"><input type="checkbox" data-lio="rh" aria-label="${n} · Run hours"${d.rh?" checked":""}></td><td></td></tr>`}).join("");
 const rules=[["0","none"]].concat([...Array(8)].map((_,k)=>[String(k+1),`DI ${k+1}`]));
 $("#lio-do").innerHTML=`<colgroup><col style="width:64px"><col style="width:190px"><col style="width:130px"><col style="width:130px"><col style="width:130px"><col style="width:110px"><col></colgroup><tr><th>DO</th>${lioTh("Safe state","safe")+lioTh("Pulse (ms)","pulse")+lioTh("Local rule","rule")+lioTh("Mode","mode")+lioTh("Run hours","rhdo",1)}<th></th></tr>`+
  m.dout.map((d,i)=>{const n=`DO ${i+1}`;return `<tr data-i="${i}"><td class="ch">${n}</td><td style="white-space:normal"><select data-lio="safe" data-perr="local_io.do_failsafe.${i}" aria-label="${n} · Safe state">${lioOpt(d.safe,LIO_SAFE.map(x=>[x,x]))}</select></td>`+
   `<td><input data-lio="pulse" data-perr="local_io.do_pulse_ms.${i}" aria-label="${n} · Pulse (ms)" value="${esc(d.pulse)}"></td>`+
   `<td><select data-lio="rule" aria-label="${n} · Local rule">${lioOpt(d.rule,rules,v=>v===0||(Number.isInteger(v)&&v>=1&&v<=8))}</select></td>`+
   `<td><span class="mut${d.rule?" hidden":""}">—</span><select data-lio="mode" class="${d.rule?"":"hidden"}" aria-label="${n} · Mode">${lioOpt(d.mode,LIO_MODE.map(x=>[x,x]))}</select></td>`+
   `<td class="chk"><input type="checkbox" data-lio="rh" aria-label="${n} · Run hours"${d.rh?" checked":""}></td><td></td></tr>`}).join("");
 $("#f-bz").innerHTML=`<fieldset class="fld" style="grid-column:span 2" data-perr="local_io.buzzer.alarms" tabindex="-1"><legend class="lbl">Alarms ${qi("alarms","Alarms")}</legend><div class="row" style="gap:6px 18px;margin-top:6px">`+
  LIO_AL.map(([k,t])=>`<label class="cb"><input type="checkbox" data-lio-al="${k}"${m.alarms.includes(k)?" checked":""}> ${t}</label>`).join("")+`</div></fieldset>`+
  field("local_io.buzzer.alarm_after_s","Alarm after (s)","int",0,0,{help:"aafter"});
 lioUpd();
 const l=lioDoc();lioMarks(lioArr(l,"rules"),lioArr(l,"fast_counters"),lioArr(l,"run_hours"));
}
/* the cells that depend on another cell: Glitch filter (a fast counter), Mode (a rule) */
function lioUpd(){
 let n=0;document.querySelectorAll("#lio-di tr[data-i]").forEach(r=>{const f=r.querySelector('[data-lio="cnt"]').value==="fast",g=r.querySelector('[data-lio="gl"]');n+=f;g.classList.toggle("hidden",!f);g.previousElementSibling.classList.toggle("hidden",f)});
 const fn=$("#lio-fastn");if(fn)fn.textContent=`Fast counters: ${n} of 4 (PCNT units)`;
 document.querySelectorAll("#lio-do tr[data-i]").forEach(r=>{const on=r.querySelector('[data-lio="rule"]').value!=="0",s=r.querySelector('[data-lio="mode"]');s.classList.toggle("hidden",!on);s.previousElementSibling.classList.toggle("hidden",on)});
}
const okDo=x=>x&&typeof x==="object"&&Number.isInteger(x.do)&&x.do>=1&&x.do<=8,okDi=x=>x&&typeof x==="object"&&Number.isInteger(x.di)&&x.di>=1&&x.di<=8;
/* #191: the data-perr of the list items of Local I/O on the controls of their channel: a rule, a fast
   counter and an item of run_hours (q4 of #310; the last item of a channel wins). It writes nothing */
function lioMarks(ru,fc,rl){const q=(r,k)=>r.querySelector(`[data-lio="${k}"]`),dr=[...document.querySelectorAll("#lio-di tr[data-i]")],or=[...document.querySelectorAll("#lio-do tr[data-i]")];
 or.forEach(r=>{q(r,"rule").removeAttribute("data-perr");q(r,"mode").removeAttribute("data-perr")});
 ru.forEach((x,k)=>{if(okDo(x)){const r=or[x.do-1];q(r,"rule").dataset.perr=`local_io.rules.${k}`;q(r,"mode").dataset.perr=`local_io.rules.${k}.mode`}});
 dr.forEach(r=>{q(r,"cnt").removeAttribute("data-perr");q(r,"gl").removeAttribute("data-perr")});
 fc.forEach((x,k)=>{if(okDi(x)){const r=dr[x.di-1];q(r,"cnt").dataset.perr=k===4?"local_io.fast_counters":`local_io.fast_counters.${k}`;q(r,"gl").dataset.perr=`local_io.fast_counters.${k}.glitch_ns`}});
 dr.concat(or).forEach(r=>q(r,"rh").removeAttribute("data-perr"));
 rl.forEach((c,k)=>{const m=/^D([IO])\/([1-8])$/.exec(c),r=m&&(m[1]==="I"?dr:or)[m[2]-1];if(r)q(r,"rh").dataset.perr=`local_io.run_hours.${k}`})}
export function readLio(){
 if(!cfg||!$("#lio-di tr[data-i]"))return;
 const e=lioEff(),q=(r,k)=>r.querySelector(`[data-lio="${k}"]`),num=v=>v.trim()===""?undefined:Number(v);
 const lio=()=>{if(!cfg.local_io||typeof cfg.local_io!=="object")cfg.local_io={};return cfg.local_io};
 const at=(k,i,fill)=>{const l=lio();if(!Array.isArray(l[k]))l[k]=[];while(l[k].length<=i)l[k].push(fill());return l[k]};
 const dr=[...document.querySelectorAll("#lio-di tr[data-i]")],or=[...document.querySelectorAll("#lio-do tr[data-i]")];
 /* q9 of the decisions of #310: an empty field is the default of the parser (debounce 20 ms, pulse
   0, glitch filter 1000 ns). It adds no entry. On a key that the document has, it removes the key;
   a pulse is an item of a list by position, so it becomes 0.
   The form never changes a value alone: a field that still shows the stored value gives that value
   ("20" as a text, a number that is not valid, "yes" for invert) */
 const l0=lioDoc(),di0=lioArr(l0,"di"),pu0=lioArr(l0,"do_pulse_ms"),hasDeb=i=>!!di0[i]&&typeof di0[i]==="object"&&"debounce_ms" in di0[i];
 const nv=(el,stored,empty)=>el.value===String(stored)?stored:num(el.value)??empty;
 const u={di:dr.map((r,i)=>{const x=e.di[i],c=q(r,"inv").checked;
   return {invert:c===!!x.invert?x.invert:c,deb:nv(q(r,"deb"),x.deb,hasDeb(i)?undefined:LIO_DEF.deb),fast:q(r,"cnt").value==="fast",glitch:nv(q(r,"gl"),x.glitch,undefined),rh:q(r,"rh").checked}}),
  dout:or.map((r,i)=>{const x=e.dout[i],sv=(k,f=v=>v)=>inv191(q(r,k))?x[k]:f(q(r,k).value);
   return {safe:sv("safe"),pulse:nv(q(r,"pulse"),x.pulse,pu0[i]===undefined?LIO_DEF.pulse:undefined),rule:sv("rule",Number),mode:sv("mode"),rh:q(r,"rh").checked}})};
 u.di.forEach((d,i)=>{const x=e.di[i];if(d.invert===x.invert&&d.deb===x.deb)return;const a=at("di",i,()=>({}));if(!a[i]||typeof a[i]!=="object")a[i]={};
  if(d.invert!==x.invert)a[i].invert=d.invert;if(d.deb!==x.deb){if(d.deb===undefined)delete a[i].debounce_ms;else a[i].debounce_ms=d.deb}});
 u.dout.forEach((d,i)=>{const x=e.dout[i];if(d.safe!==x.safe)at("do_failsafe",i,()=>"off")[i]=d.safe;if(d.pulse!==x.pulse)at("do_pulse_ms",i,()=>0)[i]=d.pulse===undefined?0:d.pulse});
 /* a list of objects (rules, fast_counters) or of strings: the entries that stay keep their place */
 const list=(k,keep,add)=>{const l=lioDoc(),o=lioArr(l,k),r=[];o.forEach(x=>{const y=keep(x);if(y!==null)r.push(y)});add(r);
  if(JSON.stringify(r)!==JSON.stringify(o)){if(r.length||o.length)lio()[k]=r;if(!r.length)delete lio()[k]}return JSON.stringify(r)===JSON.stringify(o)?o:r};
 /* the controls of a channel show its first rule or fast counter (lioEff): a second one stays as it is */
 const first=k=>{const s=new Set();return x=>!s.has(x[k])&&!!s.add(x[k])},fDo=first("do"),fDi=first("di");
 const ru=list("rules",x=>{if(!okDo(x)||!fDo(x))return x;const d=u.dout[x.do-1];if(!d.rule)return null;return d.rule===x.di&&d.mode===(x.mode??"follow")?x:Object.assign({},x,{di:d.rule,mode:d.mode})},
  r=>u.dout.forEach((d,i)=>{if(d.rule&&!r.some(x=>okDo(x)&&x.do===i+1))r.push({di:d.rule,do:i+1,mode:d.mode})}));
 /* an empty glitch filter removes the key (q9) */
 const fc=list("fast_counters",x=>{if(!okDi(x)||!fDi(x))return x;const d=u.di[x.di-1];if(!d.fast)return null;
  if(d.glitch===undefined){if(!("glitch_ns" in x))return x;const y=Object.assign({},x);delete y.glitch_ns;return y}
  return d.glitch===(x.glitch_ns??LIO_DEF.glitch)?x:Object.assign({},x,{glitch_ns:d.glitch})},
  r=>u.di.forEach((d,i)=>{if(d.fast&&!r.some(x=>okDi(x)&&x.di===i+1))r.push(d.glitch===undefined||d.glitch===LIO_DEF.glitch?{di:i+1}:{di:i+1,glitch_ns:d.glitch})}));
 const ch=["DI","DO"].flatMap(g=>[...Array(8)].map((_,i)=>`${g}/${i+1}`)),on=c=>(c.startsWith("DI")?u.di:u.dout)[+c.slice(3)-1].rh;
 const rl=list("run_hours",x=>typeof x==="string"&&ch.includes(x)&&!on(x)?null:x,r=>ch.forEach(c=>{if(on(c)&&!r.includes(c))r.push(c)}));
 lioMarks(ru,fc,rl);
 const al=[...document.querySelectorAll("[data-lio-al]")].filter(c=>c.checked).map(c=>c.dataset.lioAl),ao=e.alarms,ar=ao.filter(x=>typeof x!=="string"||al.includes(x)||!LIO_AL.some(([k])=>k===x)).concat(al.filter(x=>!ao.includes(x)));
 if(JSON.stringify(ar)!==JSON.stringify(ao)){const l=lio();if(!l.buzzer||typeof l.buzzer!=="object")l.buzzer={};if(ar.length)l.buzzer.alarms=ar;else delete l.buzzer.alarms}
}

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
$("#lio-card").addEventListener("change",e=>{if(e.target.dataset.lio==="cnt"||e.target.dataset.lio==="rule")lioUpd()});
}
