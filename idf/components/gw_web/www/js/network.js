// Issue #311: the TLS files, the confirmation before the web interface goes off and LISTS of the
// list handler. The cards Time and Remote syslog (#312), the cards with fields only (#328) and
// the lists and groups (#329) are components.
import { $, api, cfg, WEBOFF } from "./core.js";
import { esc, field, get } from "./fields.js";
import { qi } from "./help.js";
import { ask } from "./dialog.js";
import { base191 } from "./save.js";

/* #216 #221: the lists of the document (lists.jsx, #329): + and x go to the list handler of
   actions.js; def: the default of the parser, the first item when + makes the list */
export const LISTS={ntp:{p:"ntp.servers",max:3,def:"pool.ntp.org"},mbc:{p:"modbus_tcp.allowed_clients",max:8},bk:{p:"mqtt.backup_brokers",max:3}};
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
