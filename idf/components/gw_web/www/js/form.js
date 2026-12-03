// Issue #311: the Configuration form: renderForms, the device prefix (#172), readForms, the
// agreement of the form and the JSON tab (sync), and the tabs (show).
import { $, cfg, msg, NAMING, PAR, pfx, PROTO, setCfg, setPfx, setTab, tab } from "./core.js";
import { ctl, esc, field, get, inv191, set } from "./fields.js";
import { qi } from "./help.js";
import { ccHead, ccSum, devClosed } from "./cards.js";
import { devMore, tagsInit, tagTable } from "./tags.js";
import { updTopics } from "./umh.js";
import { readLio, renderLio } from "./localio.js";
import { devParams, devTinfo, dtSel, readParams, renderTypes } from "./types.js";
import { loadFiles, otaCaFld, readSf, renderBk, renderNet, renderServices, renderSf, renderTls, tlsInfo, webWarn } from "./network.js";
import { pw194, PW2, upd191 } from "./save.js";
import { loadCert, renderCerts, renderFiles } from "./certs.js";
import { drawn, owned } from "./store.js";

export function renderForms(){
 /* #312: the reference of the rules of the components (store.js), and no note stays at a component */
 drawn();
 $("#f-gw").innerHTML=field("gateway.name","Name","str",0,0,{ml:63,help:"gname",ph:"Pump panel 2"})+field("gateway.location","Location","str",0,0,{ml:63,help:"gloc",ph:"Plant 2, hall B"})+
  field("gateway.comment","Comment","str",0,0,{ml:255,help:"gcom"}).replace('<div class="fld">','<div class="fld" style="grid-column:1/-1">');
 $("#f-net").innerHTML=field("network.dhcp","DHCP","bool",true)+field("network.ip","IP","str")+field("network.netmask","Netmask","str")+field("network.gateway","Gateway","str")+field("network.dns","DNS","str")+field("network.hostname","Hostname","str",0,0,{help:"host"})+field("network.mdns","mDNS (.local)","bool",true,0,{help:"mdns"});
 renderNet();
 $("#f-mqtt").innerHTML=field("mqtt.host","Broker","str",0,0,{help:"broker"})+field("mqtt.port","Port","int")+field("mqtt.client_id","Client ID","str",0,0,{help:"cid"})+field("mqtt.username","User","str")+field("mqtt.password","Password","pw")+field("mqtt.keepalive_s","Keepalive (s)","int",0,0,{help:"keep"})+field("mqtt.protocol","Protocol","sel",PROTO,"3.1.1",{help:"proto"});
 renderBk();
 $("#f-bk2").innerHTML=field("mqtt.failover_after","Failover after (attempts)","int",0,0,{help:"fo",ph:"3"})+field("mqtt.primary_return_s","Back to the primary after (s)","int",0,0,{help:"ret",ph:"0",hint:"0 = stay on the backup until it fails"});
 renderTls();
 $("#f-spb").innerHTML=field("sparkplug.group_id","Group ID","str",0,0,{ml:32,help:"group"})+field("sparkplug.edge_node_id","Edge node ID","str",0,0,{ml:32,help:"edge"})+field("sparkplug.primary_host_id","Primary host ID","str",0,0,{ml:32,help:"phost"})+field("sparkplug.naming","Naming","sel",NAMING,"sparkplug",{help:"naming"})+
  field("sparkplug.diagnostics_s","Diagnostics period (s)","int",0,0,{help:"diag",ph:"60",hint:"0 = only in the NBIRTH"});
 renderSf();
 $("#f-rs485").innerHTML=field("rs485.baud","Baud rate","int",0,0,{help:"baud"})+field("rs485.parity","Parity","sel",PAR,"none")+field("rs485.stop_bits","Stop bits","int")+field("rs485.response_timeout_ms","Timeout (ms)","int",0,0,{help:"tmo"})+field("rs485.retries","Retries","int",0,0,{help:"retry"})+field("rs485.inter_frame_delay_ms","Inter-frame delay (ms)","int",0,0,{help:"ifd"});
 /* #223: ota.mqtt, the only control of the card (an update from the Status tab is always possible) */
 /* #221: ota.ca_file, a file field as the TLS files of the MQTT card */
 $("#f-ota").innerHTML=`<div class="fld"><span class="lbl"><label for="i-ota.mqtt">Update from MQTT</label>${qi("otamqtt","Update from MQTT")}</span>${ctl("ota.mqtt","bool",false)}<span class="hint" id="h-otamqtt"></span></div>`+otaCaFld();
 document.getElementById("i-ota.mqtt").setAttribute("aria-describedby","h-otamqtt");tlsInfo();
 renderLio();
 $("#f-web").innerHTML=field("web.enabled","Enabled","bool",true,0,{help:"webon"})+field("web.https","HTTPS","bool",true,0,{help:"https"})+field("web.https_port","HTTPS port","int",0,0,{ph:"443"})+field("web.port","HTTP port","int",0,0,{help:"http",ph:"80"})+field("web.username","User","str")+field("web.password","Password (8 to 63)","pw",0,0,{ml:63,help:"webpw"})+PW2;pw194();webWarn();
 renderServices();
 renderPrefix();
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
/* #172: sparkplug.device_prefix as a list of levels (pfx while the form is open). An empty level
   stays in the form while the user edits it; the document gets only the levels with text. */
export function renderPrefix(){
 if(pfx===null){const p=get(cfg,"sparkplug.device_prefix");setPfx(typeof p==="string"&&p!==""?p.split(":"):[])}
 $("#f-pfx").innerHTML=pfx.map((l,i)=>`<span class="row" style="gap:2px">${i?'<span class="mut">:</span>':""}<input data-lvl="${i}" value="${esc(l)}" maxlength="96" size="12" placeholder="level ${i+1}" aria-label="Level ${i+1}"><button data-del-lvl="${i}" title="Remove this level">x</button></span>`).join("")+`<button data-add-lvl="1">+ level</button>`;
}
export function readPrefix(){
 if(pfx===null)return;
 setPfx([...document.querySelectorAll("[data-lvl]")].map(e=>e.value.trim().replace(/:/g,"")));
 const v=pfx.filter(x=>x!=="").join(":");
 if(v!=="")set(cfg,"sparkplug.device_prefix",v);else unset("sparkplug.device_prefix");
}
export function readForms(){
 readPrefix();readLio();readSf();readParams();
 document.querySelectorAll("[data-p]").forEach(e=>{
  /* #312: a component writes its key into cfg at each input */
  if(owned(e))return;
  const p=e.dataset.p.replace(/\.(\d+)(?=\.|$)/g,".$1"),k=e.dataset.k;let v;
  if(k==="bool"){v=e.checked;if(get(cfg,p)===undefined&&v===(e.dataset.def==="1"))return}else if(k==="int"||k==="num"){if(e.value.trim()===""){unset(p);return}v=Number(e.value)}
  else if(k==="sel"){const cur=get(cfg,p);if(inv191(e)||(cur!=null&&e.value===cur))return;if(cur===undefined&&e.dataset.def!==undefined&&e.value===e.dataset.def)return;if(e.value===""){unset(p);return}v=e.value}else v=e.value;
  if((k==="str"||k==="pw")&&v===""&&get(cfg,p)===undefined)return;
  set(cfg,p,v);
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
