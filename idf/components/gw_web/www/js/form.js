// Issue #311: the Configuration form: renderForms, the agreement of the form and the JSON tab
// (sync), and the tabs (show).
import { $, cfg, msg, setCfg, setTab, tab } from "./core.js";
import { ccReveal, ccSum } from "./cards.js";
import { tblUpd } from "./tags.jsx";
import { renderLio } from "./localio.jsx";
import { renderTypes } from "./types.jsx";
import { renderDevices } from "./devices.jsx";
import { upd191 } from "./save.jsx";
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
export function unset(p){const ks=p.split(".");const o=get(cfg,ks.slice(0,-1).join("."));if(o)delete o[ks[ks.length-1]]}
/* the document of the JSON tab into cfg. #312 #333: each control of the Configuration tab is a part
   of a component and writes its key into cfg at each input, thus the form has nothing to read */
export function sync(){
 try{if(tab==="json")setCfg(JSON.parse($("#raw").value))}catch(e){msg("JSON not valid: "+e.message,"bad");return false}
 return true;
}
export function show(t){
 if(!sync())return;
 setTab(t);
 document.querySelectorAll("nav button").forEach(b=>b.classList.toggle("sel",b.dataset.tab===t));
 ["status","config","json"].forEach(n=>$("#tab-"+n).classList.toggle("hidden",n!==t));
 $("#actions").classList.toggle("hidden",t==="status");
 if(cfg&&t==="config"){resetPrefix();renderForms();loadFiles();loadCert()}
 if(cfg&&t==="json")$("#raw").value=JSON.stringify(cfg,null,2);
 upd191();
}
/** A link of the Status tab to a card of the Configuration tab (@p cc: its data-cc): the tab, the
 *  card open and at the top of the window (the card Firmware, #223; Security of the connections, #445). */
export function goCard(e,cc){e.preventDefault();show("config");const c=document.querySelector(`.card[data-cc="${cc}"]`);if(c){ccReveal(c.firstElementChild);c.scrollIntoView({block:"start"})}}
