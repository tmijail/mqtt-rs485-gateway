// Issue #311: the collapsible cards of the Configuration tab (#222), the device and type rows,
// the error count of each card (#191) and the summaries of the closed cards.
import { $, cfg } from "./core.js";
import { get, textNow } from "./store.js";
import { cardHead } from "./ui.jsx";
import { tblUpd } from "./tags.jsx";
import { cap1 } from "./firmware.jsx";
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
function ccInit(){document.querySelectorAll("#tab-config .card.cc").forEach(c=>{const id=c.dataset.cc,b=document.createElement("div"),h=document.createElement("h2");
 b.className="ccb";b.id="ccb-"+id;b.append(...c.childNodes);h.className="ch";c.append(h,b);cardHead(c,h,b.id);ccApply(c,ccOpenOf(c))})}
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
/* the number of errors at the fields of each card, in its header. #396: also the number of the notes
   of a wrong type (tn-…, #373), so that a closed card shows them before a check */
export function ccBadge(){document.querySelectorAll("#tab-config .card.cc").forEach(c=>{let n=0,w=0;const e=c.querySelector(":scope>h2.ch>.ebadge");
 /* a note in a field that does not apply (.fld.hidden, a detail of a tag) does not show: not counted */
 /* nor a note of a static container with an error of the check: the error tells it (note191 of save.jsx) */
 c.querySelectorAll('.ferr,.fwarn[id^="tn-"]').forEach(x=>{if(x.classList.contains("ferr"))n++;else if(!x.closest('.fld.hidden,[data-perr]:has(+.ferr)'))w++});
 if(e){e.textContent=jn([n?plur(n,"error"):"",w?plur(w,"warning"):""]);e.classList.toggle("hidden",!n&&!w);e.classList.toggle("w",!n&&!!w)}})}
/* the summaries of the values, from the form (not the live status): the controls write cfg at
   each input, and a typed number shows its text (textNow() of store.js) */
/* ccBool: true, false, or null for a stored value that is not a boolean (#396: the summary shows "?",
   as the checkbox shows neither on nor off, #373); @p d: the default of a missing key. The rule of
   shownOf(…, "bool") of store.js, without a signal (ccSum() makes none) */
const val=textNow,ccBool=(p,d)=>{const v=get(cfg,p);return v==null?d:typeof v==="boolean"?v:null},arr=p=>{const a=get(cfg,p);return Array.isArray(a)?a:[]};
/* the summary of a boolean @p b: @p on, @p off, or "@p name ?" (only "?" without @p name) for a value of a wrong type */
const q=(b,on,off,name)=>b===null?(name?`${name} ?`:"?"):b?on:off;
/* #422: the summary of a card whose boolean @p b is not off: "@p name ?" for a value of a wrong type,
   or the label @p on, then the data @p rest of the value on */
const on=(b,lab,name,rest)=>jn([b===null?`${name} ?`:lab,...rest]);
const ccList=p=>arr(p).map(x=>x==null?"":String(x).trim()).filter(x=>x);
export const plur=(n,w)=>`${n} ${w}${n===1?"":"s"}`,jn=a=>a.filter(x=>x).join(" · ");
const CCSUM={
 gw:()=>jn([val("gateway.name"),val("gateway.location")])||"No name",
 net:()=>{const d=ccBool("network.dhcp",true);return d===false?jn(["Static",val("network.ip")]):on(d,"DHCP","DHCP",[val("network.hostname")])},
 wifi:()=>{const e=ccBool("network.wifi.enabled",false);return e===false?"Off":on(e,"","Wi-Fi",[cap1(val("network.wifi.role")||"backup"),val("network.wifi.ssid")])},
 v6:()=>{const e=ccBool("network.ipv6.enabled",false);return e===false?"Off":on(e,"On","IPv6",[q(ccBool("network.ipv6.slaac",true),"SLAAC","","SLAAC"),val("network.ipv6.address")])},
 ntp:()=>ccList("ntp.servers").join(", ")||"pool.ntp.org",
 mqtt:()=>{const t=ccBool("mqtt.tls.enabled",false),n=arr("mqtt.backup_brokers").length;
  return jn([`${val("mqtt.host")}:${val("mqtt.port")||(t===true?8883:1883)}`,q(t,"TLS","","TLS"),val("mqtt.protocol")==="5"?"MQTT 5":"",n?plur(n,"backup broker"):""])},
 spb:()=>`Group ${val("sparkplug.group_id")} · Edge Node ${val("sparkplug.edge_node_id")} · naming ${val("sparkplug.naming")||"sparkplug"}`,
 ota:()=>jn([`Update from MQTT: ${q(ccBool("ota.mqtt",false),"on","off")}`,val("ota.ca_file")?`CA ${val("ota.ca_file")}`:""]),
 web:()=>{const e=ccBool("web.enabled",true);return e===false?"Off":on(e,"","Enabled",[q(ccBool("web.https",true),`HTTPS · port ${val("web.https_port")||443}`,`HTTP · port ${val("web.port")||80}`,"HTTPS"),`user ${val("web.username")||"admin"}`])},
 certs:()=>{const W=wc.value,FILES=pf.value&&pf.value.files,c=W&&W.current,w=c?`HTTPS ${c.source==="loaded"?"plant certificate":"self-signed"}${W.pending?" (new one waits for the restart)":""}`:"";if(!FILES)return w;
  const d=FILES.flatMap(f=>(f.certs||[]).map(c=>c.not_after)).filter(x=>x).sort()[0];
  return jn([w,FILES.length?plur(FILES.length,"PEM file"):"No PEM files",d?`first expiry ${d}`:""])},
 mbtcp:()=>{const e=ccBool("modbus_tcp.enabled",false);if(e===false)return "Off";const n=ccList("modbus_tcp.allowed_clients").length,u=+val("modbus_tcp.local_unit_id")||0;
  return on(e,"","Enabled",[`port ${val("modbus_tcp.port")||502}`,n?plur(n,"allowed client"):"any client",u?`local unit ${u}`:""])},
 syslog:()=>val("syslog.host")?`${val("syslog.host")}:${val("syslog.port")||514} · ${val("syslog.level")||"info"}`:"Off",
 lio:()=>{const {rules:r,fast:f}=lioCounts();return jn(["8 DI","8 DO",r?plur(r,"rule"):"",f?plur(f,"fast counter"):""])},
 rs485:()=>`${val("rs485.baud")||9600} baud · 8${({even:"E",odd:"O"})[val("rs485.parity")]||"N"}${val("rs485.stop_bits")||1}`,
 dtypes:()=>{const n=arr("device_types").map((_,j)=>val(`device_types.${j}.name`));return n.length?n.join(", "):"No device types"},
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
