// Issue #311: the collapsible cards of the Configuration tab (#222), the device and type rows,
// the error count of each card (#191) and the summaries of the closed cards.
import { $, cfg } from "./core.js";
import { shownOf, textOf } from "./store.js";
import { tblUpd } from "./tags.jsx";
import { cap1 } from "./firmware.js";
import { pf, wc } from "./files.jsx";
import { dtApply } from "./types.jsx";
import { devApply, devTotals } from "./devices.jsx";
import { lioCounts } from "./localio.jsx";

/* #222: each card of the Configuration tab (.card.cc, data-cc = its key, data-t = its title)
   closes and opens with the button of its header. All the cards are open by default; a card with
   data-closed is closed by default (decision of the product owner: only Device types, #213). The
   browser keeps the state of each card and of each device row (localStorage; a private window or
   a blocked storage gives the defaults). A closed card shows a summary of its values. */
const CCKEY="gw.cfg.cards",DEVKEY="gw.cfg.devices";
function lsGet(k,d){try{const v=JSON.parse(localStorage.getItem(k));return v&&typeof v==="object"?v:d}catch(e){return d}}
function lsSet(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
export const ccSt=lsGet(CCKEY,{}),devClosed=new Set(Object.keys(lsGet(DEVKEY,{})));
/* #333: an element @p tag with the attributes @p a (class: its class) and the children @p ch */
function el(tag,a,...ch){const e=document.createElement(tag);Object.entries(a).forEach(([k,v])=>e.setAttribute(k,v));e.append(...ch);return e}
/* the header of a card: its button (the caret and the title), the summary, the error count and
   the (?) button of data-x (as Qi of ui.jsx). RowHead of ui.jsx draws the same header for a row */
function ccHead(c,h,b){h.append(el("button",{type:"button",class:"coll","data-cc":c.dataset.cc,"aria-expanded":"false","aria-controls":b.id},el("span",{class:"car","aria-hidden":"true"}),el("span",{class:"ct"},c.dataset.t)),
  el("span",{class:"tsum"}),el("span",{class:"ebadge hidden"}));
 if(c.dataset.x)h.append(el("button",{type:"button",class:"qi","data-x":c.dataset.x,"data-t":c.dataset.t,"aria-label":`About ${c.dataset.t}`,"aria-expanded":"false","aria-controls":"xpl"},"?"))}
function ccInit(){document.querySelectorAll("#tab-config .card.cc").forEach(c=>{const id=c.dataset.cc,b=document.createElement("div"),h=document.createElement("h2");
 b.className="ccb";b.id="ccb-"+id;b.append(...c.childNodes);h.className="ch";c.append(h,b);ccHead(c,h,b);ccApply(c,ccOpenOf(c))})}
function ccOpenOf(c){const v=ccSt[c.dataset.cc];return typeof v==="boolean"?v:!c.hasAttribute("data-closed")}
/* open (true) or close a card; save: keep the state in the browser. The header button stays the
   same element (a keyboard user keeps the focus): only its state and its caret change */
export function ccApply(c,open,save){const h=c.querySelector(":scope>h2.ch"),b=c.querySelector(":scope>.ccb"),btn=h.querySelector(":scope>button.coll");
 btn.setAttribute("aria-expanded",open);btn.querySelector(".car").textContent=open?"▾":"▸";h.querySelector(":scope>.tsum").classList.toggle("hidden",open);
 c.classList.toggle("open",open);b.classList.toggle("hidden",!open);
 if(save){ccSt[c.dataset.cc]=open;lsSet(CCKEY,ccSt)}
 if(open)tblUpd();ccSum()}
/* a device row: closed when its name is in devClosed (devApply() of devices.jsx) */
export const devSave=()=>lsSet(DEVKEY,Object.fromEntries([...devClosed].map(x=>[x,1])));
/* #213: a device type row: open when its name is in typeOpen (closed by default) */
export const TYPEKEY="gw.cfg.types",typeOpen=new Set(Object.keys(lsGet(TYPEKEY,{})));
export const typeSave=()=>lsSet(TYPEKEY,Object.fromEntries([...typeOpen].map(x=>[x,1])));
function ccAll(open){document.querySelectorAll("#tab-config .card.cc").forEach(c=>ccApply(c,open,true));
 document.querySelectorAll("#f-dev>[data-dev]").forEach(c=>devApply(c.dataset.dev,open,true));
 document.querySelectorAll("#f-dt>[data-dt]").forEach(c=>dtApply(c.dataset.dt,open,true))}
/* #191: a field with an error or a warning opens its card and its device row */
export function ccReveal(el){if(!el||!el.closest)return;const d=el.closest(".dbody");
 if(d&&d.classList.contains("hidden")){if(d.id.startsWith("tbody-"))dtApply(d.id.slice(6),true,true);else devApply(d.id.slice(6),true,true)}
 const c=el.closest(".card.cc");if(c&&!c.classList.contains("open"))ccApply(c,true,true)}
/* the number of errors at the fields of each card, in its header */
export function ccBadge(){document.querySelectorAll("#tab-config .card.cc").forEach(c=>{const n=c.querySelectorAll(".ferr").length,e=c.querySelector(":scope>h2.ch>.ebadge");
 if(e){e.textContent=n?`${n} error${n>1?"s":""}`:"";e.classList.toggle("hidden",!n)}})}
/* the summaries of the values, from the form (not the live status): the signals of the store */
const ccBool=(p,d)=>shownOf(p,"bool",undefined,d),val=textOf;
function ccList(p){return [...document.querySelectorAll(`[data-p^="${p}."]`)].map(e=>e.value.trim()).filter(x=>x)}
export const plur=(n,w)=>`${n} ${w}${n===1?"":"s"}`,jn=a=>a.filter(x=>x).join(" · ");
const CCSUM={
 gw:()=>jn([val("gateway.name"),val("gateway.location")])||"No name",
 net:()=>ccBool("network.dhcp",true)?jn(["DHCP",val("network.hostname")]):jn(["Static",val("network.ip")]),
 wifi:()=>ccBool("network.wifi.enabled",false)?jn([cap1(val("network.wifi.role")||"backup"),val("network.wifi.ssid")]):"Off",
 v6:()=>ccBool("network.ipv6.enabled",false)?jn(["On",ccBool("network.ipv6.slaac",true)?"SLAAC":"",val("network.ipv6.address")]):"Off",
 ntp:()=>ccList("ntp.servers").join(", ")||"pool.ntp.org",
 mqtt:()=>{const t=ccBool("mqtt.tls.enabled",false),n=document.querySelectorAll('[data-p^="mqtt.backup_brokers."][data-p$=".host"]').length;
  return jn([`${val("mqtt.host")}:${val("mqtt.port")||(t?8883:1883)}`,t?"TLS":"",val("mqtt.protocol")==="5"?"MQTT 5":"",n?plur(n,"backup broker"):""])},
 spb:()=>`Group ${val("sparkplug.group_id")} · Edge Node ${val("sparkplug.edge_node_id")} · naming ${val("sparkplug.naming")||"sparkplug"}`,
 ota:()=>jn([`Update from MQTT: ${ccBool("ota.mqtt",false)?"on":"off"}`,val("ota.ca_file")?`CA ${val("ota.ca_file")}`:""]),
 web:()=>ccBool("web.enabled",true)?jn([ccBool("web.https",true)?`HTTPS · port ${val("web.https_port")||443}`:`HTTP · port ${val("web.port")||80}`,`user ${val("web.username")||"admin"}`]):"Off",
 certs:()=>{const W=wc.value,FILES=pf.value&&pf.value.files,c=W&&W.current,w=c?`HTTPS ${c.source==="loaded"?"plant certificate":"self-signed"}${W.pending?" (new one waits for the restart)":""}`:"";if(!FILES)return w;
  const d=FILES.flatMap(f=>(f.certs||[]).map(c=>c.not_after)).filter(x=>x).sort()[0];
  return jn([w,FILES.length?plur(FILES.length,"PEM file"):"No PEM files",d?`first expiry ${d}`:""])},
 mbtcp:()=>{if(!ccBool("modbus_tcp.enabled",false))return "Off";const n=ccList("modbus_tcp.allowed_clients").length,u=+val("modbus_tcp.local_unit_id")||0;
  return jn([`port ${val("modbus_tcp.port")||502}`,n?plur(n,"allowed client"):"any client",u?`local unit ${u}`:""])},
 syslog:()=>val("syslog.host")?`${val("syslog.host")}:${val("syslog.port")||514} · ${val("syslog.level")||"info"}`:"Off",
 lio:()=>{const {rules:r,fast:f}=lioCounts();return jn(["8 DI","8 DO",r?plur(r,"rule"):"",f?plur(f,"fast counter"):""])},
 rs485:()=>`${val("rs485.baud")||9600} baud · 8${({even:"E",odd:"O"})[val("rs485.parity")]||"N"}${val("rs485.stop_bits")||1}`,
 dtypes:()=>{const n=[...document.querySelectorAll("#f-dt>[data-dt]")].map(c=>val(`device_types.${c.dataset.dt}.name`));return n.length?n.join(", "):"No device types"},
 dev:()=>{const {n,tags}=devTotals();return `${plur(n,"device")} · ${plur(tags,"tag")}`},
 mbr:()=>"Read registers of a device, to test the wiring"};
/* #332: the header of a device row and of a type row, with its summary, is a part of its component
   (RowHead of ui.jsx) */
export function ccSum(){if(!cfg)return;document.querySelectorAll("#tab-config .card.cc").forEach(c=>{const f=CCSUM[c.dataset.cc],s=c.querySelector(":scope>h2.ch>.tsum");if(f&&s)s.textContent=f()});
 /* #213: the number of types in the title of the card */
 const dts=document.querySelectorAll("#f-dt>[data-dt]"),dct=document.querySelector("#dt-card>h2.ch .ct");if(dct)dct.textContent=`Device types (${dts.length})`;ccBadge()}

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
ccInit();
$("#cc-open").onclick=()=>ccAll(true);$("#cc-close").onclick=()=>ccAll(false);
$("#tab-config").addEventListener("click",e=>{const b=e.target.closest&&e.target.closest("button.coll");
 if(b&&b.dataset.cc!==undefined)ccApply(b.closest(".card.cc"),b.getAttribute("aria-expanded")!=="true",true);
 else if(b&&b.dataset.dcc!==undefined)devApply(b.dataset.dcc,b.getAttribute("aria-expanded")!=="true",true);
 else if(b&&b.dataset.tcc!==undefined)dtApply(b.dataset.tcc,b.getAttribute("aria-expanded")!=="true",true);
 /* a link to a card (for example "Certificates") opens it */
 const a=e.target.closest&&e.target.closest('a[href^="#"]'),t=a&&a.getAttribute("href").length>1?document.getElementById(a.getAttribute("href").slice(1)):null;
 if(t&&t.classList.contains("cc")&&!t.classList.contains("open"))ccApply(t,true,true)});
}
