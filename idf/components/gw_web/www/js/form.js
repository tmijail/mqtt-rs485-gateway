// Issue #311: the Configuration form: renderForms, readForms, the
// agreement of the form and the JSON tab (sync), and the tabs (show).
import { $, cfg, msg, setCfg, setTab, tab } from "./core.js";
import { ccSum } from "./cards.js";
import { tblUpd } from "./tags.jsx";
import { lioMarks, renderLio } from "./localio.jsx";
import { renderTypes } from "./types.jsx";
import { renderDevices } from "./devices.jsx";
import { upd191 } from "./save.js";
import { renderFieldCards } from "./fieldcards.jsx";
import { renderLists, resetPrefix } from "./lists.jsx";
import { renderSyslog } from "./syslog.jsx";
import { loadCert, loadFiles } from "./files.jsx";
import { drawn, get } from "./store.js";

export function renderForms(){
 /* #312: the reference of the rules of the components (store.js), and no note stays at a component */
 drawn();
 /* #328: the cards with fields only (fieldcards.jsx) */
 renderFieldCards();
 renderLists();
 renderLio();
 renderSyslog();
 renderTypes();
 /* #332: the card Devices and tags (devices.jsx) */
 renderDevices();
 tblUpd();ccSum();
}
/* #312 #333: each control is a part of a component and writes its key into cfg at each input (the
   rules of each kind are rule() of store.js), thus the form has nothing to read. #331: the paths of
   the errors of the list items of Local I/O follow the lists of the read */
export function readForms(){lioMarks()}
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
 if(cfg&&t==="config"){resetPrefix();renderForms();loadFiles();loadCert()}
 if(cfg&&t==="json")$("#raw").value=JSON.stringify(cfg,null,2);
 upd191();
}
