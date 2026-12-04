// Issue #311: the Configuration form: renderForms, the device prefix (#172), readForms, the
// agreement of the form and the JSON tab (sync), and the tabs (show).
import { $, cfg, msg, setCfg, setPfx, setTab, tab } from "./core.js";
import { field, get, inv191, set } from "./fields.js";
import { ccHead, ccSum, devClosed } from "./cards.js";
import { devMore, tagsInit, tagTable } from "./tags.js";
import { updTopics } from "./umh.js";
import { readLio, renderLio } from "./localio.js";
import { devParams, devTinfo, dtSel, readParams, renderTypes } from "./types.js";
import { loadFiles, otaCaFld, renderTls, tlsInfo } from "./network.js";
import { upd191 } from "./save.js";
import { renderFieldCards } from "./fieldcards.jsx";
import { renderLists } from "./lists.jsx";
import { renderSyslog } from "./syslog.jsx";
import { loadCert, renderCerts, renderFiles } from "./certs.js";
import { drawn, INV, rule } from "./store.js";

export function renderForms(){
 /* #312: the reference of the rules of the components (store.js), and no note stays at a component */
 drawn();
 /* #328: the cards with fields only (fieldcards.jsx) */
 renderFieldCards();
 renderLists();
 renderTls();
 /* #221: ota.ca_file, a file field as the TLS files of the MQTT card, after the component of ota.mqtt */
 $("#f-otaca").innerHTML=otaCaFld();tlsInfo();
 renderLio();
 renderSyslog();
 renderTypes();
 const devs=cfg.devices||[];
 $("#f-dev").innerHTML=devs.map((d,i)=>{const typed=d.type!=null&&d.type!=="";return `<div class="card${d.enabled===false?" dis":""}" data-dev="${i}"><div class="dhd">${ccHead(i,`dbody-${i}`,d.name||`Device ${i+1}`,!devClosed.has(d.name),"data-dcc")}</div><div class="dbody${devClosed.has(d.name)?" hidden":""}" id="dbody-${i}"><div class="grid">${field(`devices.${i}.enabled`,"Enabled","bool",true,0,{help:"en",ck:1})+field(`devices.${i}.name`,"Name","str",0,0,{ml:39,help:"name"})+field(`devices.${i}.unit_id`,"Unit ID","int",0,0,{help:"unit"})+field(`devices.${i}.poll_ms`,"Poll interval (ms)","int",0,0,{help:"poll"})+field(`devices.${i}.offline_after`,"Offline after (cycles)","int",0,0,{help:"off"})+dtSel(i,d)}</div>
 <p class="offnote${d.enabled===false?"":" hidden"}" id="off-${i}">Disabled. The gateway does not poll this device and sends no DBIRTH. The validation still examines it.</p>
 ${devMore(i)}
 <div class="topic" data-topic="${i}"></div>
 ${typed?devParams(d,i)+devTinfo(d,i):tagTable(d,`devices.${i}`)}
 <div class="row" style="margin-top:10px">${typed?"":`<button data-add-tag="devices.${i}">+ tag</button><button data-mk-type="${i}">Make a type from these tags</button>`}<button data-del-dev="${i}">Remove device</button></div></div></div>`}).join("");
 tagsInit();updTopics();ccSum();
}
export function readForms(){
 readLio();readParams();
 /* #312: a control of a component (data-c) writes its key into cfg at each input; the rules of
    each kind are rule() of store.js, also for the components */
 document.querySelectorAll("[data-p]:not([data-c] [data-p])").forEach(e=>{
  const p=e.dataset.p.replace(/\.(\d+)(?=\.|$)/g,".$1"),k=e.dataset.k;
  const [op,v]=rule(k,k==="bool"?e.checked:k==="sel"&&inv191(e)?INV:e.value,get(cfg,p),k==="bool"?e.dataset.def==="1":e.dataset.def);
  if(op==="drop")unset(p);else if(op==="put")set(cfg,p,v);
 });
}
export function unset(p){const ks=p.split(".");const o=get(cfg,ks.slice(0,-1).join("."));if(o)delete o[ks[ks.length-1]]}
export function sync(from){
 try{
  if(from==="json"&&tab==="json")setCfg(JSON.parse($("#raw").value));
  else if(from==="forms"&&tab==="config")readForms();
 }catch(e){msg("JSON not valid: "+e.message,"bad");return false}
 return true;
}
export function show(t){
 if(!sync(tab==="json"?"json":"forms"))return;
 setTab(t);
 document.querySelectorAll("nav button").forEach(b=>b.classList.toggle("sel",b.dataset.tab===t));
 ["status","config","json"].forEach(n=>$("#tab-"+n).classList.toggle("hidden",n!==t));
 $("#actions").classList.toggle("hidden",t==="status");
 if(cfg&&t==="config"){setPfx(null);renderForms();loadFiles().then(()=>{if(tab==="config"){readForms();renderTls();renderFiles();ccSum()}});loadCert().then(()=>{if(tab==="config"){renderCerts();ccSum()}})}
 if(cfg&&t==="json")$("#raw").value=JSON.stringify(cfg,null,2);
 upd191();
}
