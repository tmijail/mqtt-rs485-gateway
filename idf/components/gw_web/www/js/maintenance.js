// Issue #311: the microSD card, the access point (#187), the Modbus test read (#182), the
// buttons of the Status tab, Identify (#207) and the card Restart and reset (#209 #203).
import { $, api, AREA, TYPE, WO } from "./core.js";
import { esc, selOpts } from "./fields.js";
import { ask, RST } from "./dialog.js";
import { poll, st0 } from "./status.js";

const CS={unsupported:"not supported in this build",unchecked:"not checked",absent:"no card",not_mounted:"cannot mount",mounted:"mounted",formatting:"formatting",formatted:"formatted"},SP={off:"off",not_started:"did not start",on:"on",failed:"FAILED",stopped:"stopped"};
let sdc={};
const mb=v=>v>=10240?`${(v/1024).toFixed(1)} GB`:`${v} MB`;
export function sd(s){const c=s.card||{},p=s.spill,f=s.card_format||{};sdc=c;
 let h=`Card: <b>${CS[c.state]||esc(c.state||"?")}</b>${c.name?` · ${esc(c.name)}`:""}${c.size_mb?` · ${mb(c.size_mb)}`:""}${c.fat?` · ${esc(c.fat)}, cluster ${c.cluster/1024} KB`:""}${c.free_mb!=null?` · ${mb(c.free_mb)} free`:""}${c.detail?` · ${esc(c.detail)}`:""}`;
 if(p)h+=`<br>Store &amp; forward spill: ${SP[p.state]||esc(p.state)}${p.detail?` · ${esc(p.detail)}`:""}${p.state==="on"?` · ${p.waiting} samples on the card${p.ready?"":" (reading the card)"}, ${p.overwritten} overwritten before the send, ${p.holes} blocks lost`:""}${p.stranded?` · ${p.stranded} samples stay on the card`:""}`;
 const t={running:`formatting… ${f.elapsed_s} s`,done:`<span class="ok">done in ${f.duration_s} s: ${esc(f.fat)}, cluster ${f.cluster/1024} KB, ${mb(f.size_mb)}. Restart the gateway to use the card.</span>`,failed:`<span class="bad">failed after ${f.duration_s} s: ${esc(f.error||"")}</span>`}[f.state];
 if(t)h+=`<br>Format${f.simulated?" (simulated)":""}: ${t}`;
 $("#st-sd").innerHTML=h;$("#sd-fmt").disabled=f.state==="running";$("#sd-rst").classList.toggle("hidden",f.state!=="done");
}
function sdmsg(t,c){const m=$("#sd-msg");m.textContent=t;m.className=c||"mut"}
/* #187: the access point (NET-5): its state, and the button that closes it */
const APS={request:"closed on request",idle:"stopped: no client for the idle time",time:"stopped: end of its maximum time"};
const dur=s=>s>=60?`${Math.floor(s/60)} min ${s%60} s`:`${s} s`;
export function ap(a){const b=$("#ap-stop"),e=$("#st-ap");apl=a||{};
 if(!a||!a.available){e.textContent="This build has no access point.";b.classList.add("hidden");return}
 if(a.running){
  e.innerHTML=`<b>${esc(a.ssid)}</b> is on${a.simulated?" (simulated: the emulator has no radio)":""}. `+
   (a.security==="open"?`<span class="bad">It is open (no Wi-Fi password) for the claim window: ${dur(a.open_left_s)} more.</span>`:`Wi-Fi password: ${a.key==="web_password"?"the web password":"the commissioning password (on the serial console)"}.`)+
   ` Clients: ${a.clients}.<br>`+(a.left_s==null?"It stays on while a client is connected.":`It stops in ${dur(a.left_s)}${a.clients?"":" if no client connects"}.`);
 }else e.textContent=`Off${APS[a.last_stop]?` (${APS[a.last_stop]})`:""}. To start it, push the BOOT button of the gateway for 2 to 10 s.`;
 b.classList.toggle("hidden",!a.running);
}
// #192 #193: one <dialog> for every confirmation, in place of the dialogs of the browser. o = {title (the
// question), html (the result), fact, action (the name of the main button), danger (a red button),
// word (the button stays disabled until the field has this word)}. True for the action; Esc and
// Cancel give false and do nothing.
let apl={};
/* #207: Identify. The LED and the buzzer for 10 s; the button stays disabled for the time left
   (a second push does not start the time again) */
let idEnd=0,idT=0;
export function idShow(left){const b=$("#ident"),m=$("#id-msg");clearTimeout(idT);
 if(left>0){idEnd=Date.now()+left*1000;b.disabled=true;m.className="ok";m.setAttribute("role","status");m.textContent=`The LED blinks and the buzzer beeps on the gateway: ${left} s left.`;idT=setTimeout(()=>idShow(Math.ceil((idEnd-Date.now())/1000)),1000)}
 else{b.disabled=false;m.className="mut";m.removeAttribute("role");m.textContent="For 10 s, the status LED blinks and the buzzer beeps."}}
/* #209 #203: the card Restart and reset. The first line of a dialog tells which gateway it is. */
function rrmsg(t,c){const m=$("#rr-msg");m.textContent=t;m.className=c||"mut"}
export function who(){const s=st0||{},g=s.gateway||{},sp=s.sparkplug,i=((s.network||{}).interfaces||[]).find(x=>x.active);
 return [g.name&&esc(g.name),sp&&esc(`${sp.group_id} / ${sp.edge_node_id}`),esc((i&&i.ipv4)||location.hostname),s.firmware&&`firmware ${esc(s.firmware)}`].filter(x=>x).join(" &middot; ")}
const apOf=()=>{const a=(st0||{}).ap||{};return a.available&&a.ssid?a.ssid:""};

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
$("#ap-stop").onclick=async()=>{const a=apl,n=a.clients||0;if(!await ask({title:"Close the access point?",action:"Close the access point",danger:true,
  html:`<p>${esc(a.ssid||"The access point")} stops in a few seconds. ${n?`Its ${n} client${n>1?"s lose":" loses"} the connection.`:"It has no client now."}</p>${a.request_via_ap?'<p class="warnline">This browser uses the access point: this page then stops.</p>':""}<p class="mut">To start it again, push the BOOT button for 2 to 10 s.</p>`}))return;
 const r=await api("POST","/api/ap/stop"),m=$("#ap-msg");m.textContent=r.status===202?"The access point stops in a few seconds.":`Not closed (${r.status}): ${(r.json||{}).error||""}`;m.className=r.status===202?"ok":"bad"};
$("#sd-fmt").onclick=async()=>{const c=sdc,n=c.other_entries||0;
 if(!await ask({title:"Format the microSD card?",action:"Format the card",danger:true,word:"FORMAT",fact:[c.name&&esc(c.name),c.size_mb&&mb(c.size_mb),esc(CS[c.state]||c.state||"")].filter(x=>x).join(" · "),
  html:`<ul><li>The format erases <b>all</b> the contents of the card, also the samples that wait for the send.</li>${n>0?`<li>The card has <b>${n} ${n>1?"files or folders":"file or folder"}</b> that ${n>1?"are":"is"} not from the gateway. The format also erases ${n>1?"them":"it"}.</li>`:""}<li>The card is only for the gateway. Restart the gateway after the format.</li></ul>`}))return;
 const r=await api("POST","/api/card/format?confirm=1");sdmsg(r.status===202?"Format started: the card state above shows the progress.":`Not formatted (${r.status}): ${(r.json||{}).error||""}`,r.status===202?"ok":"bad")};
/* #182: a Modbus test read through the bus owner (POST /api/modbus/read) */
$("#mb-area").innerHTML=AREA.map(a=>`<option ${a==="holding"?"selected":""}>${a}</option>`).join("");
$("#mb-type").innerHTML=`<option value="">(none: raw values only)</option>`+TYPE.map(t=>`<option>${t}</option>`).join("");
/* #250: no separate "(default)" option: big is selected and has the text "(default)" */
$("#mb-wo").innerHTML=selOpts(null,WO,"big");
$("#mb-read").onclick=async()=>{const q={unit:Number($("#mb-unit").value),area:$("#mb-area").value,address:Number($("#mb-addr").value)},c=$("#mb-count").value.trim(),m=$("#mb-msg");
 if(c!=="")q.count=Number(c);if($("#mb-type").value){q.type=$("#mb-type").value;q.word_order=$("#mb-wo").value}
 m.textContent="Reading…";m.className="mut";$("#mb-read").disabled=true;
 const r=await api("POST","/api/modbus/read",JSON.stringify(q)),j=r.json||{};$("#mb-read").disabled=false;
 if(r.status===200&&j.ok){m.textContent=`Unit ${j.unit}, ${j.area} ${j.address}: ${j.values.join(" ")}`+("value" in j?` = ${"value_text" in j?j.value_text:JSON.stringify(j.value)} (${j.type}, ${j.word_order})`:"");m.className="ok"}
 else{m.textContent=`Error ${r.status}: ${j.error||"no answer"}`;m.className="bad"}};
$("#cd-del").onclick=async()=>{if(!await ask({title:"Erase the core dump?",action:"Erase the core dump",danger:true,html:"<p>The gateway erases the dump from the flash. You cannot download it again. Download it first.</p>"}))return;const r=await api("DELETE","/api/coredump"),m=$("#cd-msg");m.textContent=r.status===200?"Erased.":`Not erased (${r.status}): ${(r.json||{}).error||""}`;m.className=r.status===200?"ok":"bad"};
$("#settime").onclick=async()=>{const r=await api("POST","/api/time",JSON.stringify({utc_ms:Date.now()})),m=$("#tm-msg");m.textContent=r.status===200?"Time set.":`Time not set (${r.status}): ${(r.json||{}).error||""}`;m.className=r.status===200?"ok":"bad";poll(true)};
$("#rebirth").onclick=async()=>{const r=await api("POST","/api/rebirth"),m=$("#rb-msg");m.textContent=r.status===202?"NBIRTH and every DBIRTH requested.":`No rebirth (${r.status}): ${(r.json||{}).error||""}`;m.className=r.status===202?"ok":"bad"};
$("#sd-rst").onclick=async()=>{if(!await ask(RST))return;const r=await api("POST","/api/restart");sdmsg(r.status===202?"Restarting…":`Not restarted (${r.status}): ${(r.json||{}).error||""}`,r.status===202?"":"bad")};
$("#ident").onclick=async()=>{const r=await api("POST","/api/identify"),j=r.json||{};
 if(r.status===202||(r.status===409&&j.identify_left_s))idShow(j.identify_left_s||10);else{const m=$("#id-msg");m.className="bad";m.textContent=`Not started (${r.status}): ${j.error||""}`}};
$("#rr-restart").onclick=async()=>{if(!await ask(RST))return;const r=await api("POST","/api/restart");rrmsg(r.status===202?"Restarting…":`Not restarted (${r.status}): ${(r.json||{}).error||""}`,r.status===202?"":"bad")};
$("#rr-safe").onclick=async()=>{const ap=apOf();if(!await ask({title:"Restart into safe mode?",action:"Restart into safe mode",danger:true,fact:who(),
  html:`<p>The gateway restarts in safe mode. It does not poll and does not connect to MQTT: the hosts get the NDEATH and show the tags as stale.</p><p>Only the network, this page, the shell and the firmware upload operate.${ap?` The access point <b>${esc(ap)}</b> starts.`:""} The configuration stays.</p><p class="mut">Safe mode ends after 60 min, or with a restart.</p>`}))return;
 const r=await api("POST","/api/restart?safe=1");rrmsg(r.status===202?"Restarting into safe mode…":`Not restarted (${r.status}): ${(r.json||{}).error||""}`,r.status===202?"":"bad")};
$("#rr-reset").onclick=async()=>{const ap=apOf();if(!await ask({title:"Do a factory reset of the gateway?",action:"Erase and restart",danger:true,word:"ERASE",fact:who(),
  html:`<ul><li>The gateway erases the configuration, the secrets (for example the MQTT password), the certificate of the web UI, the web password and the pulse counters of the DIs. The restart also sets the Modbus counters to 0.</li><li>Then it restarts in commissioning mode: no polling and no MQTT until it gets a new configuration.</li>${ap?`<li>The access point <b>${esc(ap)}</b> starts. Its Wi-Fi password is a new commissioning password: only the serial console shows it.</li>`:""}<li>The web UI gets a new certificate: the browser shows a warning again.</li></ul><p class="warnline">This page stops. <a href="/api/config?download=1" download>Export the configuration</a> first if you need it again.</p>`}))return;
 const r=await api("POST","/api/factory-reset?confirm=1");rrmsg(r.status===202?"Erased: the gateway restarts in commissioning mode. This page stops: open the web UI again with the commissioning password of the serial console.":`Not erased (${r.status}): ${(r.json||{}).error||""}`,r.status===202?"ok":"bad")};
}
