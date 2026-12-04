// Issue #311: the lists of the cards Modbus TCP and MQTT (the allowed clients, the backup brokers),
// the TLS files, the confirmation before the web interface goes off and store & forward. The
// cards Time and Remote syslog (#312) and the cards with fields only (#328) are components.
import { $, api, cfg } from "./core.js";
import { ctl, esc, field, get, set } from "./fields.js";
import { qi } from "./help.js";
import { ask } from "./dialog.js";
import { ccBool } from "./cards.js";
import { val } from "./umh.js";
import { base191 } from "./save.js";
import { grp } from "./status.js";
import { renderTime } from "./time.jsx";
import { renderSyslog } from "./syslog.jsx";
import { WEBOFF } from "./fieldcards.jsx";

/* #201 #221: the card Time (#312: time.jsx); the cards Wi-Fi and IPv6 are in fieldcards.jsx (#328) */
export function renderNet(){renderTime()}
/* #216 #221: the allowed clients of the card Modbus TCP (its fields: fieldcards.jsx, #328) and the
   card Remote syslog (#312: syslog.jsx) */
export function renderServices(){
 $("#f-mbc").innerHTML=lstFld("mbc","Allowed clients","mbc");
 renderSyslog();
}
/* #216 #221: a list of the document (modbus_tcp.allowed_clients, mqtt.backup_brokers): a row for
   each item, x removes it, + adds an empty row (an empty row is an error at its field, #191).
   #312: the card Time (ntp.servers) is a Preact component in time.jsx; its x and + come here too
   (def: the default of the parser, the first item when + makes the list). */
export const LISTS={ntp:{p:"ntp.servers",max:3,def:"pool.ntp.org"},
 mbc:{p:"modbus_tcp.allowed_clients",max:8,ml:18,lbl:"Allowed client",rm:"the client",add:"+ client",ph:"a.b.c.d or a.b.c.d/n",hint:"Up to 8. Empty = any client."},
 bk:{p:"mqtt.backup_brokers",max:3}};
function lstFld(k,label,help){const L=LISTS[k],a=get(cfg,L.p),rows=Array.isArray(a)?a:[],id=`l-${k}`;
 return `<div class="fld lfld" data-perr="${L.p}" tabindex="-1"><span class="lbl"><span id="${id}">${label}</span>${qi(help,label)}</span><div class="lst" role="group" aria-labelledby="${id}">`+
  rows.map((v,i)=>`<div class="lrow"><span class="num">${i+1}</span>${ctl(`${L.p}.${i}`,"str",0,0,{aria:`${L.lbl} ${i+1}`,ml:L.ml,ph:L.ph})}<button type="button" data-ldel="${k}.${i}" aria-label="Remove ${L.rm} ${i+1}">x</button></div>`).join("")+
  `</div><div class="row ladd"><button type="button" data-ladd="${k}"${rows.length>=L.max?" disabled":""}>${L.add}</button><span class="hint">${L.hint}</span></div></div>`}
function bkPort(){return val("mqtt.port")||(ccBool("mqtt.tls.enabled",false)?"8883":"1883")}
/* the port of the primary broker in its row, and as the placeholder of each backup port (a backup without a port uses it): live, at each input */
/* #250: on a phone the placeholder says where the port comes from (prototype I221MqttTlsPhone); the table cell of the desktop is too narrow for that text */
const BKPH=matchMedia("(max-width:600px)");
const bkPh=p=>BKPH.matches?`${p} (the port of the primary broker)`:p;
export function bkLive(){$("#bk-h").textContent=val("mqtt.host");const p=bkPort();$("#bk-p").textContent=p;document.querySelectorAll('[data-p^="mqtt.backup_brokers."][data-p$=".port"]').forEach(e=>e.placeholder=bkPh(p))}
export function renderBk(){const a=get(cfg,"mqtt.backup_brokers"),bk=Array.isArray(a)?a:[],port=bkPort();
 $("#f-bk").innerHTML=`<div class="tbox"><table><colgroup><col><col><col><col></colgroup><tr class="bkh"><th>Order</th><th>Host</th><th>Port</th><th></th></tr>`+
  `<tr class="bkp"><td class="mut"><span class="bko">Primary</span></td><td class="mut"><span id="bk-h">${esc(val("mqtt.host"))}</span> <span class="hint">(Broker and Port above)</span></td><td class="mut"><span id="bk-p">${esc(port)}</span></td><td></td></tr>`+
  bk.map((b,i)=>{const h=`mqtt.backup_brokers.${i}.host`,q=`mqtt.backup_brokers.${i}.port`;
   return `<tr><td class="bko">Backup ${i+1}</td><td class="bkf"><label class="bkl" for="i-${h}">Host</label>${ctl(h,"str",0,0,{aria:`Host of backup broker ${i+1}`,ml:127})}</td><td class="bkf"><label class="bkl" for="i-${q}">Port</label>${ctl(q,"int",0,0,{aria:`Port of backup broker ${i+1}`,ph:bkPh(port)})}</td><td class="bkx"><button type="button" data-ldel="bk.${i}" aria-label="Remove backup broker ${i+1}">x</button></td></tr>`}).join("")+
  `</table></div><div class="row" style="margin-top:8px"><button type="button" data-ladd="bk"${bk.length>=3?" disabled":""}>+ broker</button><span class="hint">Up to 3 backup brokers.</span></div>`}
/* #221: the TLS keys of mqtt; the files come from GET /api/files (FILES; null: not known) */
export let FILES=null,FINFO=null;
export async function loadFiles(){const r=await api("GET","/api/files");FINFO=r.status===200&&r.json?r.json:null;FILES=FINFO?FINFO.files:null}
function fileFld(path,lbl,help,kind,none){const v=get(cfg,path),names=(FILES||[]).filter(f=>f.kind===kind).map(f=>f.name);
 const o=[["",none]].concat(names.map(n=>[n,n]));if(v&&!names.includes(v))o.push([v,FILES?`${v} (not in the gateway)`:v]);
 return `<div class="fld"><span class="lbl"><label for="i-${path}">${lbl}</label>${qi(help,lbl)}</span><select id="i-${path}" data-p="${path}" data-k="sel">${o.map(([x,t])=>`<option value="${esc(x)}"${x===(v||"")?" selected":""}>${esc(t)}</option>`).join("")}</select><span class="info" id="fi-${path}"></span><button type="button" class="fload" data-load="${path}" data-kind="${kind}" data-lbl="${esc(lbl)}" aria-label="Load a file for ${esc(lbl)}">Load a file…</button></div>`}
function otaNone(){const t=document.getElementById("i-mqtt.tls.enabled"),c=document.getElementById("i-mqtt.tls.ca_file");
 const on=t?t.checked:!!get(cfg,"mqtt.tls.enabled"),ca=c?c.value:get(cfg,"mqtt.tls.ca_file")||"";
 return on&&ca?`(empty: the MQTT CA file, ${ca})`:"(empty: the public root CAs)"}
export const otaCaFld=()=>fileFld("ota.ca_file","CA file of the image server","otaca","certificates",otaNone());
export function renderTls(){
 const oc=document.getElementById("i-ota.ca_file");
 $("#f-tls").innerHTML=field("mqtt.tls.enabled","Encrypt (TLS)","bool",false,0,{help:"tlsen"})+fileFld("mqtt.tls.ca_file","CA file","ca","certificates","(none: public root CAs)")+field("mqtt.tls.server_name","Server name","str",0,0,{ml:127,ph:"the host of each broker",help:"sn"})+fileFld("mqtt.tls.cert_file","Client certificate","crt","certificates","(none)")+fileFld("mqtt.tls.key_file","Client key","key","key","(none)");
 if(oc)oc.closest(".fld").outerHTML=otaCaFld();
 tlsInfo()}
/* below each file: the subject and the expiry of its (first) certificate, or the type of the key */
function until(d){const n=Math.floor((Date.parse(d+"T00:00:00Z")-Date.now())/864e5);return `until ${esc(d)}`+(n<0?' <span class="bad">(expired)</span>':n<=90?` <span class="warn">(in ${n} days)</span>`:"")}
export function tlsInfo(){const sel=p=>{const e=document.getElementById("i-"+p);return e?e.value:""},file=n=>(FILES||[]).find(f=>f.name===n),
  put=(p,h)=>{const e=document.getElementById("fi-"+p);if(e)e.innerHTML=h};
 ["mqtt.tls.ca_file","mqtt.tls.cert_file","ota.ca_file"].forEach(p=>{const f=file(sel(p)),c=f&&f.certs&&f.certs[0];put(p,c?`${esc(c.subject)} · ${until(c.not_after)}`:"")});
 const k=file(sel("mqtt.tls.key_file")),c=sel("mqtt.tls.cert_file");
 put("mqtt.tls.key_file",k&&k.kind==="key"?`Private key, ${esc(k.key_type)}`+(c&&(k.agrees_with||[]).includes(c)?` · agrees with ${esc(c)}`:""):"");
 const o=document.getElementById("i-ota.ca_file");if(o&&o.options[0]&&o.options[0].value==="")o.options[0].textContent=otaNone()}
/* #221: the confirmation before a save that turns off the web interface (#193; on a phone a
   sheet). The warnings at the fields are in fieldcards.jsx (#328) */
export function webOff(b){const w=JSON.parse(b).web||{};if(w.enabled!==false||(base191&&base191.web&&base191.web.enabled===false))return Promise.resolve(true);
 return ask({title:"Turn off the web interface?",action:"Save and restart",danger:true,fact:"Web interface · Enabled: off",
  html:`<ul><li>After the restart, this page and the REST API do not answer.</li><li>MQTT, Modbus and the other services continue.</li></ul><p style="margin:0 0 4px"><b>To turn on the web interface again:</b></p><ol style="margin:0 0 10px;padding-left:20px"><li>Push the BOOT button of the gateway for 2 to 10 s, until you hear 1 beep. The web server and the access point start.</li><li>Open the web UI, on the network or on the access point.</li><li>In the card Web interface, turn on Enabled. Then select Save and restart.</li></ol><p style="font-size:13px"><a href="${WEBOFF}" target="_blank" rel="noopener">How to turn on the web interface again</a> <span class="mut">(the documentation site, needs internet)</span></p>`})}
/* #221: sparkplug.store_forward is true, false or {enabled, sd: {enabled, max_kb}} (gw_config.c
   parse_store_forward). Decision of the product owner: the UI writes true or false when the spill
   keys have their defaults, and an object in the other cases. readSf() changes the key only when a
   control differs from the document, so the form alone gives no change. */
const SFKB=131072,SFWARN='The board has a pull-up on D0 (GPIO45), a strapping pin. The spill does not change its level at reset: an eFuse of the module sets the voltage of the flash. <a href="https://mijail.ar/mqtt-rs485-gateway/reference/store-and-forward/#the-microsd-card-and-gpio45" target="_blank" rel="noopener">Read more</a>';
function sfEff(){const v=get(cfg,"sparkplug.store_forward");
 if(!v||typeof v!=="object"||Array.isArray(v))return {en:v===true,sd:false,kb:SFKB};
 const sd=v.sd&&typeof v.sd==="object"?v.sd:{};return {en:v.enabled===undefined?true:!!v.enabled,sd:!!sd.enabled,kb:sd.max_kb===undefined?SFKB:sd.max_kb}}
export function renderSf(){const s=sfEff();
 $("#f-sf").innerHTML=`<div class="fld"><span class="lbl"><label for="sf-en">Keep the changes without a session</label></span><input type="checkbox" id="sf-en" data-perr="sparkplug.store_forward.enabled"${s.en?" checked":""}></div>`+
  `<div class="fld"><span class="lbl"><label for="sf-sd">Spill to the microSD card</label>${qi("sfsd","Spill to the microSD card")}</span><input type="checkbox" id="sf-sd" data-perr="sparkplug.store_forward.sd.enabled" aria-describedby="sf-sd-h"${s.sd?" checked":""}><span id="sf-sd-h"></span></div>`+
  `<div class="fld"><span class="lbl"><label for="sf-kb">Space on the card (KB)</label>${qi("sfkb","Space on the card (KB)")}</span><input id="sf-kb" data-perr="sparkplug.store_forward.sd.max_kb" inputmode="numeric" placeholder="${SFKB}" value="${esc(s.kb)}" aria-describedby="sf-kb-h"><span class="hint" id="sf-kb-h"></span></div>`;
 sfUpd()}
/* without store & forward the two spill controls are disabled; the GPIO45 caution while the spill
   is on; the size in MB below the field */
export function sfUpd(){const en=$("#sf-en"),sd=$("#sf-sd"),kb=$("#sf-kb");if(!en)return;
 sd.disabled=kb.disabled=!en.checked;const h=$("#sf-sd-h");
 h.className=!en.checked?"hint":sd.checked?"lwarn":"hidden";h.innerHTML=!en.checked?"Turn on store &amp; forward first.":sd.checked?SFWARN:"";
 const t=kb.value.trim(),n=t===""?SFKB:Number(t);
 $("#sf-kb-h").textContent=`${Number.isInteger(n)&&n>0?`= ${grp(Math.round(n/102.4)/10)} MB. `:""}64 to 4 194 304 KB.`}
export function readSf(){const en=$("#sf-en");if(!cfg||!en)return;
 const c=sfEff(),sd=$("#sf-sd").checked,t=$("#sf-kb").value.trim();
 if(en.checked===c.en&&sd===c.sd&&(t===String(c.kb)||t===""&&c.kb===SFKB))return;
 const kb=t===""?SFKB:Number(t);
 set(cfg,"sparkplug.store_forward",!sd&&kb===SFKB?en.checked:{enabled:en.checked,sd:{enabled:sd,max_kb:kb}})}

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
BKPH.addEventListener("change",()=>{if($("#bk-h"))bkLive()});
}
