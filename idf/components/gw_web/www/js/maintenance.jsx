// Issue #311: the microSD card, the access point (#187), the
// buttons of the Status tab, Identify (#207) and the card Restart and reset (#209 #203). #334: the
// state of the card and of the access point are components mounted once that read the answer of
// the poll (stat of status.jsx), and an effect sets their buttons and the card Restart and reset.
// #387: the dialogs (ask() of dialog.jsx) take their content as nodes.
import { effect } from "@preact/signals";
import { $, api, isBusy, setBusy } from "./core.js";
import { mount } from "./ui.jsx";
import { ask, RST } from "./dialog.jsx";
import { poll, st0, stat } from "./status.jsx";
import { jn } from "./cards.js";

const CS={unsupported:"not supported in this build",unchecked:"not checked",absent:"no card",not_mounted:"cannot mount",mounted:"mounted",formatting:"formatting",formatted:"formatted"},SP={off:"off",not_started:"did not start",on:"on",failed:"FAILED",stopped:"stopped"};
/* the parts of the last answer of the poll */
const part=(k)=>(stat.value&&stat.value[k])||{},sdc=()=>(st0&&st0.card)||{},apl=()=>(st0&&st0.ap)||{};
const mb=v=>v>=10240?`${(v/1024).toFixed(1)} GB`:`${v} MB`;
/* the buttons of the cards microSD card and Access point, and the card Restart and reset (#209) */
/* #400: Format the card is busy from the click (its confirmation too, as Save and restart, #290) to the
   answer of its request: a status poll in this time does not end the busy state */
let fmtReq=false;
const fmtBusy=()=>setBusy($("#sd-fmt"),fmtReq||part("card_format").state==="running");
function stSync(){if(!stat.value)return;const f=part("card_format"),a=part("ap"),sm=part("safe_mode");
 fmtBusy();   /* #376: it keeps the focus during the format */$("#sd-rst").classList.toggle("hidden",f.state!=="done");
 $("#ap-stop").classList.toggle("hidden",!(a.available&&a.running));
 $("#rr-safe").disabled=!!sm.active||stat.value.mode==="fault";$("#rr-note").classList.toggle("hidden",!sm.active);
 $("#rr-restart").title=sm.active?"Ends safe mode. The gateway starts in normal mode.":"The gateway disconnects from MQTT, stops the polling and starts again."}
/* the state of the card @p c, of the spill of store & forward @p p and of the last format @p f */
function Sd() {
 if(!stat.value)return null;
 const c=part("card"),p=stat.value.spill,f=part("card_format");
 const t={running:`formatting… ${f.elapsed_s} s`,done:<span class="ok">{`done in ${f.duration_s} s: ${f.fat}, cluster ${f.cluster/1024} KB, ${mb(f.size_mb)}. Restart the gateway to use the card.`}</span>,failed:<span class="bad">{`failed after ${f.duration_s} s: ${f.error||""}`}</span>}[f.state];
 return <>Card: <b>{CS[c.state]||c.state||"?"}</b>{`${c.name?` · ${c.name}`:""}${c.size_mb?` · ${mb(c.size_mb)}`:""}${c.fat?` · ${c.fat}, cluster ${c.cluster/1024} KB`:""}${c.free_mb!=null?` · ${mb(c.free_mb)} free`:""}${c.detail?` · ${c.detail}`:""}`}
  {p&&<><br />{`Store & forward spill: ${SP[p.state]||p.state}${p.detail?` · ${p.detail}`:""}${p.state==="on"?` · ${p.waiting} samples on the card${p.ready?"":" (reading the card)"}, ${p.overwritten} overwritten before the send, ${p.holes} blocks lost`:""}${p.stranded?` · ${p.stranded} samples stay on the card`:""}`}</>}
  {t&&<><br />{`Format${f.simulated?" (simulated)":""}: `}{t}</>}</>;
}
function sdmsg(t,c){const m=$("#sd-msg");m.textContent=t;m.className=c||"mut"}
/* #187: the access point (NET-5): its state, and the button that closes it */
const APS={request:"closed on request",idle:"stopped: no client for the idle time",time:"stopped: end of its maximum time"};
const dur=s=>s>=60?`${Math.floor(s/60)} min ${s%60} s`:`${s} s`;
/* the state of the access point */
function Ap() {
 if(!stat.value)return null;
 const a=part("ap");
 if(!a.available)return "This build has no access point.";
 if(!a.running)return `Off${APS[a.last_stop]?` (${APS[a.last_stop]})`:""}. To start it, push the BOOT button of the gateway for 2 to 10 s.`;
 return <><b>{a.ssid}</b>{` is on${a.simulated?" (simulated: the emulator has no radio)":""}. `}
  {a.security==="open"?<span class="bad">{`It is open (no Wi-Fi password) for the claim window: ${dur(a.open_left_s)} more.`}</span>:`Wi-Fi password: ${a.key==="web_password"?"the web password":"the commissioning password (on the serial console)"}.`}
  {` Clients: ${a.clients}.`}<br />{a.left_s==null?"It stays on while a client is connected.":`It stops in ${dur(a.left_s)}${a.clients?"":" if no client connects"}.`}</>;
}
// #192 #193: one <dialog> for every confirmation, in place of the dialogs of the browser. o = {title (the
// question), html (the result), fact, action (the name of the main button), danger (a red button),
// word (the button stays disabled until the field has this word)}. True for the action; Esc and
// Cancel give false and do nothing.
/* #207: Identify. The LED and the buzzer for 10 s; the button stays disabled for the time left
   (a second push does not start the time again) */
let idEnd=0,idT=0;
export function idShow(left){const b=$("#ident"),m=$("#id-msg");clearTimeout(idT);
 if(left>0){idEnd=Date.now()+left*1000;setBusy(b,true);m.className="ok";m.setAttribute("role","status");m.textContent=`The LED blinks and the buzzer beeps on the gateway: ${left} s left.`;idT=setTimeout(()=>idShow(Math.ceil((idEnd-Date.now())/1000)),1000)}
 else{setBusy(b,false);m.className="mut";m.removeAttribute("role");m.textContent="For 10 s, the status LED blinks and the buzzer beeps."}}
/* #209 #203: the card Restart and reset. The first line of a dialog tells which gateway it is. */
function rrmsg(t,c){const m=$("#rr-msg");m.textContent=t;m.className=c||"mut"}
export function who(){const s=st0||{},g=s.gateway||{},sp=s.sparkplug,i=((s.network||{}).interfaces||[]).find(x=>x.active);
 return jn([g.name,sp&&`${sp.group_id} / ${sp.edge_node_id}`,(i&&i.ipv4)||location.hostname,s.firmware&&`firmware ${s.firmware}`])}
const apOf=()=>{const a=(st0||{}).ap||{};return a.available&&a.ssid?a.ssid:""};

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
mount($("#st-sd"),<Sd />);mount($("#st-ap"),<Ap />);
effect(stSync);
$("#ap-stop").onclick=async()=>{const a=apl(),n=a.clients||0;if(!await ask({title:"Close the access point?",action:"Close the access point",danger:true,
  body:<><p>{`${a.ssid||"The access point"} stops in a few seconds. ${n?`Its ${n} client${n>1?"s lose":" loses"} the connection.`:"It has no client now."}`}</p>{!!a.request_via_ap&&<p class="warnline">This browser uses the access point: this page then stops.</p>}<p class="mut">To start it again, push the BOOT button for 2 to 10 s.</p></>}))return;
 const r=await api("POST","/api/ap/stop"),m=$("#ap-msg");m.textContent=r.status===202?"The access point stops in a few seconds.":`Not closed (${r.status}): ${(r.json||{}).error||""}`;m.className=r.status===202?"ok":"bad"};
$("#sd-fmt").onclick=async()=>{if(isBusy($("#sd-fmt")))return;fmtReq=true;fmtBusy();try{const c=sdc(),n=c.other_entries||0;
 if(!await ask({title:"Format the microSD card?",action:"Format the card",danger:true,word:"FORMAT",fact:jn([c.name,c.size_mb&&mb(c.size_mb),CS[c.state]||c.state||""]),
  body:<ul><li>The format erases <b>all</b> the contents of the card, also the samples that wait for the send.</li>{n>0&&<li>The card has <b>{`${n} ${n>1?"files or folders":"file or folder"}`}</b>{` that ${n>1?"are":"is"} not from the gateway. The format also erases ${n>1?"them":"it"}.`}</li>}<li>The card is only for the gateway. Restart the gateway after the format.</li></ul>}))return;
 const r=await api("POST","/api/card/format?confirm=1",undefined,true);sdmsg(r.status===202?"Format started: the card state above shows the progress.":`Not formatted (${r.status}): ${(r.json||{}).error||""}`,r.status===202?"ok":"bad");
 /* a started format: busy until a poll gives its state (no idle state before the next poll) */
 if(r.status===202)await poll(true)}
 finally{fmtReq=false;fmtBusy()}};
$("#cd-del").onclick=async()=>{if(!await ask({title:"Erase the core dump?",action:"Erase the core dump",danger:true,body:<p>The gateway erases the dump from the flash. You cannot download it again. Download it first.</p>}))return;const r=await api("DELETE","/api/coredump"),m=$("#cd-msg");m.textContent=r.status===200?"Erased.":`Not erased (${r.status}): ${(r.json||{}).error||""}`;m.className=r.status===200?"ok":"bad"};
$("#settime").onclick=async()=>{const r=await api("POST","/api/time",JSON.stringify({utc_ms:Date.now()})),m=$("#tm-msg");m.textContent=r.status===200?"Time set.":`Time not set (${r.status}): ${(r.json||{}).error||""}`;m.className=r.status===200?"ok":"bad";poll(true)};
$("#rebirth").onclick=async()=>{const r=await api("POST","/api/rebirth"),m=$("#rb-msg");m.textContent=r.status===202?"NBIRTH and every DBIRTH requested.":`No rebirth (${r.status}): ${(r.json||{}).error||""}`;m.className=r.status===202?"ok":"bad"};
$("#sd-rst").onclick=async()=>{if(!await ask(RST))return;const r=await api("POST","/api/restart");sdmsg(r.status===202?"Restarting…":`Not restarted (${r.status}): ${(r.json||{}).error||""}`,r.status===202?"":"bad")};
/* #400: Identify is busy from the click to the answer; after a start, idShow() keeps it busy for the time left */
$("#ident").onclick=async()=>{const b=$("#ident");if(isBusy(b))return;setBusy(b,true);const r=await api("POST","/api/identify",undefined,true),j=r.json||{};
 /* a refused answer while the last poll gives a running identification (another client, or a lost answer): its time */
 const left=r.status===202||r.status===409?j.identify_left_s||(r.status===202?10:0):0,run=(stat.peek()||{}).identify_left_s||0;
 if(left>0||run>0)idShow(left||run);else{setBusy(b,false);const m=$("#id-msg");m.className="bad";m.textContent=`Not started (${r.status}): ${j.error||""}`}};
$("#rr-restart").onclick=async()=>{if(!await ask(RST))return;const r=await api("POST","/api/restart");rrmsg(r.status===202?"Restarting…":`Not restarted (${r.status}): ${(r.json||{}).error||""}`,r.status===202?"":"bad")};
$("#rr-safe").onclick=async()=>{const ap=apOf();if(!await ask({title:"Restart into safe mode?",action:"Restart into safe mode",danger:true,fact:who(),
  body:<><p>The gateway restarts in safe mode. It does not poll and does not connect to MQTT: the hosts get the NDEATH and show the tags as stale.</p><p>Only the network, this page, the shell and the firmware upload operate.{ap&&<> The access point <b>{ap}</b> starts.</>} The configuration stays.</p><p class="mut">Safe mode ends after 60 min, or with a restart.</p></>}))return;
 const r=await api("POST","/api/restart?safe=1");rrmsg(r.status===202?"Restarting into safe mode…":`Not restarted (${r.status}): ${(r.json||{}).error||""}`,r.status===202?"":"bad")};
$("#rr-reset").onclick=async()=>{const ap=apOf();if(!await ask({title:"Do a factory reset of the gateway?",action:"Erase and restart",danger:true,word:"ERASE",fact:who(),
  body:<><ul><li>The gateway erases the configuration, the secrets (for example the MQTT password), the certificate of the web UI, the web password and the pulse counters of the DIs. The restart also sets the Modbus counters to 0.</li><li>Then it restarts in commissioning mode: no polling and no MQTT until it gets a new configuration.</li>{ap&&<li>The access point <b>{ap}</b> starts. Its Wi-Fi password is a new commissioning password: only the serial console shows it.</li>}<li>The web UI gets a new certificate: the browser shows a warning again.</li></ul><p class="warnline">This page stops. <a href="/api/config?download=1" download="">Export the configuration</a> first if you need it again.</p></>}))return;
 const r=await api("POST","/api/factory-reset?confirm=1");rrmsg(r.status===202?"Erased: the gateway restarts in commissioning mode. This page stops: open the web UI again with the commissioning password of the serial console.":`Not erased (${r.status}): ${(r.json||{}).error||""}`,r.status===202?"ok":"bad")};
}
