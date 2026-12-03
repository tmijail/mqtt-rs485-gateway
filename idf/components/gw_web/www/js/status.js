// Issue #311: the Status tab: the header (#206), the DIs and DOs (#204 #217) and the poll of
// GET /api/status (one request at a time, q2 of #310).
import { $, api } from "./core.js";
import { esc } from "./fields.js";
import { xbtn, xKeep } from "./help.js";
import { ask } from "./dialog.js";
import { plur } from "./cards.js";
import { rec290, upd191, yes } from "./save.js";
import { fwRender, fwUp, setFwCfgErr, setFwMode, setFwW } from "./firmware.js";
import { ap, idShow, sd } from "./maintenance.js";
import { lgChg } from "./log.js";

/* #196: "1 write refused", "<n> writes refused" in amber, and nothing for 0. The poll writes the
   table again every 2 s: xKeep(f) moves an open explainer to the new button, and the focus when @f. */
const wref=(d,i)=>d.write_refused>0?`<br><span class="wr"><span class="warn">${plur(d.write_refused,"write")} refused</span><button type="button" class="qi" data-x="wref" data-t="Writes refused" data-k="wr-${i}" aria-label="About Writes refused" aria-expanded="false" aria-controls="xpl">?</button></span>`:"";
/* #206: the name and the location of the gateway in the header and in the title of the browser
   tab; with no name, the header and the title of before */
const TITLE0=document.title;
function hdr206(g,node){const n=g.name||"",l=g.location||"";
 $("#hname").classList.toggle("hidden",!n);$("#hprod").classList.toggle("hidden",!!n);$("#hsub").classList.toggle("hidden",!n);
 if(n){$("#hname").innerHTML=`${esc(n)}${l?` <span class="mut" style="font-weight:400">&middot; ${esc(l)}</span>`:""}`;$("#hsub").textContent=`Gateway RS485 \u2192 MQTT Sparkplug B${node?` \u00b7 ${node}`:""}`}
 document.title=n?(l?`${n} \u00b7 ${l}`:n):TITLE0}
const mins=s=>`${Math.max(1,Math.ceil(s/60))} min`;
export let st0=null,sm0={};
/* #204 #217: the tables of the DIs and the DOs. A DO without a local rule has a button (only in
   normal mode, with the expander that answers); the first change of the page session asks first
   (#193). The run hours show in hours with one decimal. */
let ioLast="",ioSt=null,doAsked=false,doMsg="";
export const grp=v=>String(v).replace(/\B(?=(\d{3})+(?!\d))/g,"\u202f");
const rhTxt=v=>v==null?'<td class="mut">—</td>':`<td class="num">${grp((v/3600).toFixed(1))} h</td>`;
function stIo(s){const io=s.io,rh=io.run_hours||{},pl=io.pulse_ms||[],ctl=s.mode==="normal"&&io.do!=null;ioSt=s;
 const st=(b,u)=>u?'<td class="bad">unknown</td>':`<td class="${b?"ok":"mut"}">${b?"on":"off"}</td>`;
 const di=[...Array(8)].map((_,i)=>`<tr><td class="ch">DI ${i+1}</td>${st(io.di>>i&1)}<td class="num">${grp(io.counters[i])}${io.fast>>i&1?' <span class="mut">fast</span>':""}</td>${rhTxt((rh.di||[])[i])}</tr>`).join("");
 const dout=[...Array(8)].map((_,i)=>{const on=io.do!=null&&(io.do>>i&1),r=(io.rules||[]).find(x=>x.do===i+1),p=pl[i]||0;
  const c=r?`<span class="mut">Local rule: DI ${r.di}, ${esc(r.mode)}</span>`:!ctl?'<span class="mut">—</span>':`<button data-do="${i+1}" data-on="${p||!on?1:0}" data-pulse="${p}">${p?`Pulse ${grp(p)} ms`:on?"Turn off":"Turn on"}</button>`;
  return `<tr><td class="ch">DO ${i+1}</td>${st(on,io.do==null)}<td class="ctl">${c}</td>${rhTxt((rh.do||[])[i])}</tr>`}).join("");
 const h=`<div class="cols"><div><h3>Digital inputs</h3><table><tr><th>DI</th><th>State</th><th>Counter</th><th>Run hours</th></tr>${di}</table></div>`+
  `<div><h3>Digital outputs</h3><table><tr><th>DO</th><th>State</th><th>Control</th><th>Run hours</th></tr>${dout}</table>`+
  (io.do==null?`<p class="bad" style="margin:8px 0 0">The expander of the DOs does not answer (${io.expander.retrying?"retrying, ":""}${io.expander.attempts} attempts): the DOs are unknown.</p>`:"")+
  (doMsg?`<p class="mut" style="margin:8px 0 0" role="status">${doMsg}</p>`:"")+`</div></div>`;
 if(h!==ioLast){$("#st-io").innerHTML=h;ioLast=h}}
/* q2 of the decisions of #310: a poll starts only when the one before it has its answer (a slow
   gateway gets no queue of requests). The poll of an action (@again) then runs after it: the answer
   in progress can be from before the action */
let pollBusy=false,pollAgain=false;
export async function poll(again){
 if(fwUp)return;   /* #215: during an upload the gateway does not answer the other requests */
 if(pollBusy){pollAgain=pollAgain||again===true;return}
 pollBusy=true;try{await poll1()}finally{pollBusy=false}
 if(pollAgain){pollAgain=false;poll()}
}
async function poll1(){
 const r=await api("GET","/api/status");if(r.status!==200||!r.json)return;
 const s=r.json,ban=$("#banner");const rec0=rec290();st0=s;const sm=sm0=s.safe_mode||{};if(rec0!==rec290())upd191();
 $("#node").textContent=s.sparkplug?`${s.sparkplug.group_id} / ${s.sparkplug.edge_node_id}`:"";
 hdr206(s.gateway||{},$("#node").textContent);
 const tm=s.time||{rtc:{}},bat=tm.rtc&&tm.rtc.lost?" The RTC lost the time while the power was off. Examine the RTC battery: use a rechargeable 3 V cell (for example ML1220). Do not use a CR1220.":"";
 if(s.mode!=="normal"){ban.classList.remove("hidden");ban.textContent=(s.mode==="fault"?`Hardware fault: ${s.fault}. The gateway does not start: no polling and no MQTT. Only the network, this page and the console operate.`:s.mode==="commissioning"?"Commissioning: there is no configuration. Load a configuration and save it to start the gateway.":sm.active?`Safe mode ${sm.cause==="request"?"on request":"after repeated crashes"}: no polling and no MQTT. It ends in ${mins(sm.left_s)}, or with a restart.`:`Configuration rejected (${s.config.source}): ${s.config.error}. No polling and no MQTT. Correct the configuration and save it.`)+bat}
 else{const w=tm.waiting?"Waiting for a valid clock. The gateway does not connect to the MQTT broker and sends no NBIRTH until the clock is valid. Make sure that the gateway can reach the SNTP server, or push \"Set the time from the browser\" (card \"Local I/O\").":"";ban.classList.toggle("hidden",!(w||bat));ban.textContent=(w+bat).trim()}
 $("#st-dev").innerHTML=[["Firmware",s.firmware],["Reset reason",s.reset_reason],["Uptime",`${s.uptime_s} s`],["Mode",sm.active?`${s.mode} (safe mode)`:s.mode],["Configuration",s.config.source],["Free internal heap",`${s.heap.internal_free} B (min. ${s.heap.internal_min})`],["Largest free internal block",`${s.heap.internal_largest} B`],["Free PSRAM",`${s.heap.psram_free} B`],["Chip temperature",s.temperature_c==null?"not available":`${s.temperature_c.toFixed(1)} \u00b0C`]].map(([k,v])=>`<div><div class="mut">${k}</div>${esc(v)}</div>`).join("");
 if(s.identify_left_s>0&&!$("#ident").disabled)idShow(s.identify_left_s);
 $("#rr-safe").disabled=!!sm.active||s.mode==="fault";$("#rr-note").classList.toggle("hidden",!sm.active);
 $("#rr-restart").title=sm.active?"Ends safe mode. The gateway starts in normal mode.":"The gateway disconnects from MQTT, stops the polling and starts again.";
 lgChg(s.log_levels);
 $("#st-net").innerHTML=`<p>Network ${yes(s.network.up,"up","no IP")} · MQTT ${yes(s.mqtt.connected,"connected",tm.waiting?"waiting for a valid clock":"disconnected")}${s.syslog?` · syslog ${esc(s.syslog)}`:""}</p><table><tr><th>Interface</th><th>State</th><th>IPv4</th><th>IPv6</th></tr>${s.network.interfaces.map(i=>`<tr><td>${esc(i.name)}${i.active?" (active)":""}</td><td>${!i.configured?"not configured":!i.link?"no link":i.usable?"up":"no address"}</td><td>${esc(i.ipv4||"")}</td><td>${(i.ipv6||[]).map(esc).join("<br>")}</td></tr>`).join("")}</table>`;
 const xf=!!xbtn()&&document.activeElement===xbtn();
 $("#st-mb").innerHTML=s.devices.length?`<table><tr><th>Device</th><th>Unit</th><th>State</th><th>Cycles / failed</th><th>OK / timeout / CRC / frame / exception</th><th>Values</th></tr>${s.devices.map((d,i)=>d.enabled===false?`<tr><td>${esc(d.name)}</td><td>${d.unit_id}</td><td><span class="mut">disabled</span></td><td>—</td><td>—</td><td class="mut">not polled</td></tr>`:`<tr><td>${esc(d.name)}</td><td>${d.unit_id}</td><td>${yes(d.online,"online","offline")}${wref(d,i)}</td><td>${d.cycles} / ${d.failed}</td><td>${d.ok} / ${d.timeout} / ${d.crc} / ${d.frame} / ${d.exception}</td><td>${d.tags.map(t=>`${esc(t.name)}=${t.valid?esc(t.value_text??t.value):"—"}`).join(", ")}</td></tr>`).join("")}</table>`:"no devices";
 xKeep(xf);
 const AL={none:"silent",device_offline:"device offline",mqtt_down:"no MQTT session",config_error:"configuration rejected"};
 const io=s.io;stIo(s);
 $("#st-io2").innerHTML=`Safe state (failsafe): ${io.failsafe?`<span class="bad">applied (no Sparkplug session)</span>`:"no"}`+
  `<br>Buzzer: ${s.buzzer.alarm==="none"?"silent":`<span class="bad">${AL[s.buzzer.alarm]}</span>`} (alarms: ${s.buzzer.enabled.map(a=>AL[a]).join(", ")||"none"})`+
  `<br>Time: ${new Date(s.time.utc_s*1000).toISOString()} · ${s.time.synced?yes(true,"synchronized by SNTP",""):s.time.source==="rtc"?"from the RTC (not synchronized)":s.time.source==="browser"?"set from the browser (not synchronized)":`<span class="bad">no valid time: no MQTT session until the time is valid</span>`} · RTC ${esc(s.time.rtc.status)}${s.time.rtc.lost?` · <span class="bad">the RTC lost the time: examine its battery</span>`:""}`;
 const cd=s.core_dump||{};$("#st-cd").classList.toggle("hidden",!cd.present);$("#cd-txt").textContent=cd.present?`Core dump in flash: ${cd.size} B (${cd.state}). It can contain secrets: keep the file safe, and erase the dump after the download.`:"";
 sd(s);
 ap(s.ap);
 setFwMode(s.mode);setFwCfgErr((s.config||{}).error||"");
 const f=await api("GET","/api/firmware");if(f.status!==200||!f.json||fwUp)return;setFwW(f.json);fwRender();
}

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
$("#st-io").addEventListener("click",async e=>{const b=e.target.closest?e.target.closest("button[data-do]"):null;if(!b||!ioSt)return;
 const n=+b.dataset.do,on=b.dataset.on==="1",p=+b.dataset.pulse||0,now=ioSt.io.do>>(n-1)&1;
 const act=p?`Pulse DO ${n}`:`Turn ${on?"on":"off"} DO ${n}`;
 if(!doAsked){if(!await ask({title:`${act}?`,action:act,danger:true,fact:`DO ${n} · now ${now?"on":"off"} · ${p?`pulse DO, ${grp(p)} ms`:"no local rule"}`,
  html:`<p class="warnline">${on?`Make sure that it is safe to start the machine on DO ${n}. A machine or a device on this output can start immediately.`:`Make sure that it is safe to stop the machine on DO ${n}. A machine or a device on this output can stop immediately.`}</p>`+
   `<ul>${p?`<li>The DO is on for ${grp(p)} ms, and then off.</li>`:""}<li>The new state goes to the Sparkplug host in the next NDATA, as for an NCMD.</li><li>An NCMD from a host, or the safe state (failsafe), can change the DO again.</li><li>This page does not ask again for the next changes. It asks again after you load the page again.</li></ul>`}))return;doAsked=true}
 b.disabled=true;const r=await api("POST","/api/do",JSON.stringify({do:n,on}));
 doMsg=r.status===200?(p?`DO ${n} is on for ${grp(p)} ms, then off. The host gets the two states in the next NDATA messages.`:`DO ${n} is ${on?"on":"off"}. The host gets the new state in the next NDATA.`)
  :`<span class="bad">DO ${n} did not change (${r.status}): ${esc((r.json||{}).error||"no answer")}</span>`;
 poll(true)});
}
