// Issue #311: the actions of the Configuration tab: the tabs, the bar, Export and Import, the
// device prefix levels, + device, + type, the tag operations, the device type of a device
// (#213), the parameters (#276) and the listeners of the cards (#201 #208 #216 #221).
import { $, cfg, msg, pfx, setCfg, setTab } from "./core.js";
import { esc, get, set } from "./fields.js";
import { ask } from "./dialog.js";
import { ccApply, dtApply, plur, typeOpen, typeSave } from "./cards.js";
import { updTopics } from "./umh.js";
import { dtNameErr, dtNames, parText, PMAX } from "./types.js";
import { bkLive, LISTS, sfUpd, tlsInfo, webWarn, wifiList, wifiScan } from "./network.js";
import { readForms, readPrefix, renderForms, renderPrefix, show, unset } from "./form.js";
import { discard290, imp290, pw194, save290, upd191 } from "./save.js";

/* q5 of the decisions of #310: the first free <base><n> from 1, without a difference of case */
function free191(base,names){const ns=names.map(n=>String(n).toLowerCase());let k=1;while(ns.includes((base+k).toLowerCase()))k++;return base+k}
/* + tag, x (a tag), Remove device and Remove type; @base of a tag: "devices.<i>" or "device_types.<j>" */
function tagOps(e){const t=e.target.dataset||{};if(!(t.addTag||t.delTag||t.delDev||t.delDt))return;readForms();
 if(t.addTag){const o=get(cfg,t.addTag);if(!Array.isArray(o.tags))o.tags=[];o.tags.push({name:free191("Tag",o.tags.map(t=>t&&t.name)),area:"holding",address:0,type:"uint16"})}
 if(t.delTag){const[b,k]=t.delTag.split("|"),o=get(cfg,b);if(o&&Array.isArray(o.tags))o.tags.splice(+k,1)}
 if(t.delDev)cfg.devices.splice(+t.delDev,1);
 if(t.delDt){cfg.device_types.splice(+t.delDt,1);if(!cfg.device_types.length)delete cfg.device_types}
 renderForms()}
/* #276: a new name of a parameter: the values of the devices of the type get it too. Another type for a
   parameter: the default goes to the new type when it can (a text of a number to the number), else it
   goes away. The values of the devices stay, and the validation examines them. parBusy: the new
   forms remove the field that has the focus, and the browser can then send a second change event
   from it, while the fields of the devices are still the old ones. */
let parBusy=false;

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
document.querySelectorAll("nav button").forEach(b=>b.onclick=()=>show(b.dataset.tab));
$("#b-disc").onclick=discard290;$("#b-save").onclick=save290;
$("#b-export").onclick=()=>{location.href="/api/config?download=1"};
$("#b-import").onchange=async e=>{const f=e.target.files[0];if(!f)return;const t=await f.text();let d;try{d=JSON.parse(t)}catch(x){imp290("The file is not JSON: "+x.message);return}
 if(!d||typeof d!=="object"||Array.isArray(d)){imp290("The file is not a configuration document: it must be a JSON object. Nothing was imported.");return}setCfg(d);setTab("");show("json");msg("Imported into the editor: examine it, then click Save and restart.");upd191()};
$("#f-pfx").onclick=e=>{const t=e.target.dataset;if(!(t.addLvl||t.delLvl))return;readForms();
 if(t.addLvl)pfx.push("");else pfx.splice(+t.delLvl,1);
 renderPrefix();readPrefix();const ins=document.querySelectorAll("[data-lvl]");if(t.addLvl&&ins.length)ins[ins.length-1].focus()};
/* #289: the lowest unit that no device and not the local unit of Modbus TCP use, and a free name */
$("#add-dev").onclick=()=>{readForms();const ds=cfg.devices=cfg.devices||[],us=ds.map(d=>+d.unit_id).concat(+(cfg.modbus_tcp||{}).local_unit_id||0);let u=1;while(us.includes(u))u++;
 ds.push({name:free191("Dev",ds.map(d=>d.name)),unit_id:u,tags:[{name:"Tag1",area:"holding",address:0,type:"uint16"}]});renderForms()};
/* #213: a new type opens */
$("#add-dt").onclick=()=>{readForms();const a=cfg.device_types=Array.isArray(cfg.device_types)?cfg.device_types:[],n=free191("Type",dtNames());
 a.push({name:n,tags:[{name:"Tag1",area:"holding",address:0,type:"uint16"}]});typeOpen.add(n);typeSave();renderForms()};
$("#f-dev").onclick=tagOps;$("#f-dt").onclick=tagOps;
/* #213: the field Device type. A device with own tags asks first (#193): its own tags go away.
   (none) after a type gives the device a copy of the tags of the type, as its own tags. */
$("#f-dev").addEventListener("change",async e=>{const s=e.target;if(s.dataset.dtype===undefined)return;const i=+s.dataset.dtype,prev=s.dataset.prev,nv=s.value;
 readForms();const d=cfg.devices[i],own=Array.isArray(d.tags)?d.tags.length:0;
 if(nv&&!prev&&own){const j=dtNames().indexOf(nv),n=j>=0&&Array.isArray(cfg.device_types[j].tags)?cfg.device_types[j].tags.length:0,nm=esc(d.name||`Device ${i+1}`);
  if(!await ask({title:`Use the tags of the type ${nv}?`,action:`Use the type ${nv}`,fact:`${nm} · ${plur(own,"own tag")}`,
   html:`<ul><li>${nm} then uses the ${plur(n,"tag")} of the device type <b>${esc(nv)}</b>.</li><li>The ${plur(own,"own tag")} of ${nm} ${own===1?"goes":"go"} away when you save.</li><li>To keep them, select Cancel, then use <b>Make a type from these tags</b>.</li></ul>`})){s.value="";delete d.type;updTopics();upd191();return}}
 delete d.params;   /* #276: the values are for the parameters of the type that the device had */
 if(nv)delete d.tags;else if(prev){const j=dtNames().indexOf(prev);d.tags=j>=0?JSON.parse(JSON.stringify(cfg.device_types[j].tags||[])):[]}
 renderForms();const f=document.getElementById(s.id);if(f)f.focus()});
/* #213: "Make a type from these tags": a new type with a copy of the tags; the device then uses it */
$("#f-dev").addEventListener("click",async e=>{const b=e.target.closest&&e.target.closest("[data-mk-type],[data-goto-dt]");if(!b)return;
 if(b.dataset.gotoDt!==undefined){e.preventDefault();const j=b.dataset.gotoDt,c=$("#dt-card");if(!c.classList.contains("open"))ccApply(c,true,true);dtApply(j,true,true);
  const f=document.getElementById(`i-device_types.${j}.name`);if(f){f.scrollIntoView({block:"center"});f.focus({preventScroll:true})}return}
 readForms();const i=+b.dataset.mkType,d=cfg.devices[i],nm=d.name||`Device ${i+1}`,tags=Array.isArray(d.tags)?d.tags:[];
 const name=await ask({title:`Make a device type from the tags of ${nm}`,action:"Make the type",fact:plur(tags.length,"tag"),
  input:{label:"Name of the new type",value:nm,ml:39,hint:"1 to 39 bytes. No /, + or #. It is also the name of the Sparkplug template.",check:v=>dtNameErr(v,dtNames())},
  html:`<ul style="margin-top:12px"><li>The new type gets a copy of the ${plur(tags.length,"tag")} of ${esc(nm)}.</li><li>${esc(nm)} then uses the type, and has no own tags.</li><li>Other devices can select the type.</li></ul>`});
 if(!name)return;
 (cfg.device_types=Array.isArray(cfg.device_types)?cfg.device_types:[]).push({name,tags:JSON.parse(JSON.stringify(tags))});
 d.type=name;delete d.tags;typeOpen.add(name);typeSave();renderForms()});
/* #213: a new name of a type: the devices of the type get it too */
$("#f-dt").addEventListener("change",e=>{const m=/^device_types\.(\d+)\.name$/.exec(e.target.dataset.p||"");if(!m)return;const j=+m[1],old=String(get(cfg,`device_types.${j}.name`)??"");
 readForms();const nv=String(get(cfg,`device_types.${j}.name`)??"");if(nv===old)return;
 (cfg.devices||[]).forEach(d=>{if(d&&old!==""&&d.type===old)d.type=nv});if(typeOpen.delete(old)){typeOpen.add(nv);typeSave()}
 const a=document.activeElement&&document.activeElement.id;renderForms();const f=a&&document.getElementById(a);if(f)f.focus()});
/* #276: + parameter and x (a parameter). The removal asks first (#193) when a device of the type has its
   own value for the parameter: these values go away. If no device has one, the button removes the
   parameter immediately, as it removes a tag (approved prototype of #276). */
$("#f-dt").addEventListener("click",async e=>{const t=e.target.dataset||{};if(t.addPar===undefined&&t.delPar===undefined)return;readForms();
 if(t.addPar!==undefined){const ty=cfg.device_types[+t.addPar],a=ty.params=Array.isArray(ty.params)?ty.params:[];if(a.length>=PMAX)return;
  const ns=a.map(q=>String(q&&q.name)),k0=a.length;let k=k0+1;while(ns.includes("Param"+k))k++;a.push({name:"Param"+k,type:"string"});renderForms();
  const f=document.getElementById(`i-device_types.${t.addPar}.params.${k0}.name`);if(f){f.focus();f.select()}return}
 const[j,k]=t.delPar.split("|").map(Number),ty=cfg.device_types[j],a=Array.isArray(ty.params)?ty.params:[],q=a[k]||{},n=String(q.name??""),tn=String(ty.name??""),
  us=(cfg.devices||[]).map((d,i)=>({d,nm:d&&d.name||`Device ${i+1}`})).filter(u=>u.d&&tn!==""&&u.d.type===tn),has=u=>u.d.params&&typeof u.d.params==="object"&&Object.prototype.hasOwnProperty.call(u.d.params,n),
  own=us.filter(has),dfl=us.filter(u=>!has(u));
 if(own.length&&!await ask({title:`Remove the parameter ${n}?`,action:"Remove the parameter",fact:`Type ${esc(tn)} · ${plur(us.length,"device")}`,
  html:`<ul><li>${own.length===1?`${esc(own[0].nm)} has its own value for this parameter: <b>${esc(parText(own[0].d.params[n]))}</b>. The value goes away when you save.`:
    `${own.length} devices have their own value for this parameter: ${own.map(u=>`${esc(u.nm)} (<b>${esc(parText(u.d.params[n]))}</b>)`).join(", ")}. The values go away when you save.`}</li>${
   dfl.length===1?`<li>${esc(dfl[0].nm)} uses the default of the type. It has no value to remove.</li>`:dfl.length?`<li>${dfl.length} devices use the default of the type: ${dfl.map(u=>esc(u.nm)).join(", ")}. They have no value to remove.</li>`:""}<li>The gateway then does not send <b>${esc(n)}</b> in the birth messages.</li></ul>`}))return;
 a.splice(k,1);if(!a.length)delete ty.params;own.forEach(u=>{delete u.d.params[n];if(!Object.keys(u.d.params).length)delete u.d.params});renderForms()});
$("#f-dt").addEventListener("change",e=>{const s=e.target.dataset||{};if(parBusy||(s.parn===undefined&&s.part===undefined))return;
 const[j,k]=(s.parn??s.part).split("|").map(Number),old=s.prev;readForms();const ty=cfg.device_types[j],q=ty&&Array.isArray(ty.params)?ty.params[k]:null;if(!q)return;
 if(s.parn!==undefined){const nv=String(q.name??""),tn=String(ty.name??"");if(nv===old||nv==="")return;
  (cfg.devices||[]).forEach(d=>{const o=d&&tn!==""&&d.type===tn&&d.params&&typeof d.params==="object"?d.params:null;
   if(o&&Object.prototype.hasOwnProperty.call(o,old)&&!Object.prototype.hasOwnProperty.call(o,nv)){o[nv]=o[old];delete o[old]}})}
 else{const d=q.default;if(d!==undefined){if(q.type==="string")q.default=String(d);
   else if(q.type==="bool"){if(d==="true"||d==="false")q.default=d==="true";else if(typeof d!=="boolean")delete q.default}
   else{const x=typeof d==="boolean"||String(d).trim()===""?NaN:Number(d);if(Number.isFinite(x))q.default=x;else delete q.default}}}
 const a=document.activeElement&&document.activeElement.id;parBusy=true;try{renderForms()}finally{parBusy=false}const f=a&&document.getElementById(a);if(f)f.focus()});
$("#tab-config").addEventListener("input",e=>{if(e.target.id==="i-web.password")pw194();if(e.target.dataset.lvl!==undefined)pfx[+e.target.dataset.lvl]=e.target.value.trim().replace(/:/g,"");updTopics();
 const id=e.target.id;if(id==="i-network.wifi.ssid")wifiList();if(id==="sf-kb")sfUpd();if(id==="i-mqtt.host"||id==="i-mqtt.port"||id==="i-mqtt.tls.enabled")bkLive()});
/* #201 #208 #216 #221 */
$("#tab-config").addEventListener("change",e=>{const id=e.target.id||"";if(id==="i-web.enabled"||id==="i-web.https")webWarn();if(id.startsWith("i-mqtt.tls.")||id==="i-ota.ca_file")tlsInfo();
 if(id==="sf-en"&&!e.target.checked)$("#sf-sd").checked=false;if(id.startsWith("sf-"))sfUpd()});
$("#tab-config").addEventListener("click",e=>{if(e.target.id==="w-find"){wifiScan();return}
 const t=e.target.closest&&e.target.closest("[data-ladd],[data-ldel]");if(!t)return;readForms();
 const add=t.dataset.ladd!==undefined,[k,i]=(add?t.dataset.ladd:t.dataset.ldel).split("."),L=LISTS[k];let a=get(cfg,L.p);
 if(add){if(!Array.isArray(a)){a=L.def?[L.def]:[];set(cfg,L.p,a)}if(a.length<L.max)a.push(k==="bk"?{host:""}:"")}
 else if(Array.isArray(a)){a.splice(+i,1);if(!a.length)unset(L.p)}
 renderForms();const ins=[...document.querySelectorAll(`[data-p^="${L.p}."]`)].filter(x=>!/\.port$/.test(x.dataset.p));if(add&&ins.length)ins[ins.length-1].focus()});
}
