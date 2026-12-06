// Issue #311: the new web password (#194), the errors and warnings at their fields (#191
// #290), Save and restart, Discard, the bar of the changes and the load of the configuration.
import { $, api, cfg, msg, setBusy, setCfg, setTab, tab } from "./core.js";
import { ask } from "./dialog.jsx";
import { ccBadge, ccReveal, ccSum, plur } from "./cards.js";
import { revealField } from "./tags.js";
import { webOff } from "./network.jsx";
import { renderForms, show, sync } from "./form.js";
import { lioMarks } from "./localio.jsx";
import { st0 } from "./status.jsx";
import { addNote, clearNotes, get, newPw, owned, textNow } from "./store.js";
import { who } from "./maintenance.jsx";
import { resetPrefix } from "./lists.jsx";

/* #194: a new web password needs the same value in a second field (a typing error locks the
   operator out: the recovery needs the USB console or a factory reset), and a save that removes
   the web password asks first (after it, a push of BOOT opens the claim window again). */
/* the new web password of the form (the second field shows), or null */
const pw194=()=>newPw(get(cfg,"web.password"));
/* false (and the error below the second field) when the two values are not the same */
function same194(){if(tab!=="config")return true;const v=pw194(),e=$("#i-pw2");if(v===null||e.value===v)return true;
 clear191();note191(e,"The two passwords are not the same. Type the new password again in the two fields.","err");
 msg(`1 error: ${where191(e)} · `,"bad fe");$("#msg").append(link191("Go to the field",()=>goto191(e)));goto191(e);upd191();return false}
/* true when the save can continue: the document @b keeps the web password, or the operator agrees */
function keep194(b){const w=JSON.parse(b).web||{};if(!(base191&&base191.web&&base191.web.password)||w.password)return Promise.resolve(true);
 return ask({title:"Remove the web password?",action:"Remove the password",danger:true,fact:`web.password: ${"password" in w?"empty":"not in the document"}`,
  body:<><p>After the restart, the gateway accepts only the user admin with the commissioning password. Only the serial console shows this password.</p><p>The Wi-Fi password of the access point also becomes the commissioning password. A push of BOOT then opens the claim window: a person at the panel can set a new web password and keep this configuration.</p></>})}
function body(){if(!sync())return null;return JSON.stringify(cfg,null,2)}
/* #169, #289: the warnings of an accepted document (names that UMH Core and other UNS hosts change,
   a unit of two devices) */
function pathSel(path){const p=path.replace(/\[(\d+)\]/g,".$1");return `[data-p="${p}"],[data-perr="${p}"]`}
// #191 #290: the result of Save below its field, and the bar with the number of changes, the
// result, Discard and Save. The bar shows only with a change. base191: the document that was
// loaded or saved last.
export let base191=null,fn191=0,t191=0;
/* #276: "devices[i].params.<name>" is the field of that parameter (a name can have a dot or a quote, so
   it is not in a selector) */
function fld191(path){if(!path)return null;const m=/^devices\[(\d+)\]\.params\.(.+)$/.exec(path);
 if(m)return [...document.querySelectorAll(`[data-dpar="${m[1]}"]`)].find(e=>e.dataset.pn===m[2])||document.querySelector(`[data-perr="devices.${m[1]}.params"]`);
 try{return document.querySelector(pathSel(path))}catch(e){return null}}
/* the decisions of #310: an item of a list with a group control (local_io.buzzer.alarms[1]) is that
   group (q4); an error without a field shows in the header of the card that holds the controls of
   its nearest parent key (q3) */
function item191(path){const l=/^(.*)\[\d+\]$/.exec(path||"");return l?fld191(l[1]):null}
function card191(path){const p=String(path||"").replace(/\[(\d+)\]/g,".$1").split(".");
 for(let n=p.length;n>0;n--){const k=p.slice(0,n).join(".");let e=null;
  try{e=document.querySelector(`#tab-config :is([data-p^="${k}."],[data-perr^="${k}."],[data-p="${k}"],[data-perr="${k}"])`)}catch(x){}
  const c=e&&e.closest(".card.cc");if(c)return c.querySelector(":scope>h2.ch")}
 return null}
/* the place of an error: [element, at its own field] */
function at191(path){const e=fld191(path);if(e)return [e,true];const i=item191(path)||card191(path);return [i,false]}
function bare191(m,path){m=String(m||"");if(path&&m.startsWith(path+": "))m=m.slice(path.length+2);return m.charAt(0).toUpperCase()+m.slice(1)}
/* #312: a note of a component goes into the store (store.js), and the component shows it */
/* #428: not the Status tab, which has its own errors (the SHA-256 of the card Firmware) */
const own191=e=>owned(e)||e.closest("#tab-status");
function clear191(){document.querySelectorAll(".ferr,.fwarn").forEach(e=>{if(!own191(e))e.remove()});
 document.querySelectorAll(".err,.wrn").forEach(e=>{if(own191(e))return;e.classList.remove("err","wrn");e.removeAttribute("aria-invalid");e.removeAttribute("aria-describedby")});clearNotes();ccBadge()}
function note191(el,text,cls){if(owned(el)){addNote(el.dataset.p||el.dataset.perr||el.id,text,cls);ccReveal(el);ccBadge();return}
 /* #373, #396: the "Expected …" error of a static container whose component shows a note of a wrong type
    (tn-<key>): the error tells the stored type and the action, and the note hides while it shows (CSS, ccBadge) */
 const tn=cls==="err"&&/^Expected /.test(text)&&document.getElementById(`tn-${el.dataset.perr||el.dataset.p}`);if(tn)text=tn.textContent;
 const s=document.createElement("span");s.className=cls==="err"?"ferr":"fwarn";s.id="fm"+(++fn191);s.textContent=text;
 el.classList.add(cls);el.insertAdjacentElement("afterend",s);if(cls==="err")el.setAttribute("aria-invalid","true");el.setAttribute("aria-describedby",s.id);ccReveal(el);ccBadge()}
/* the device, the tag and the label of a field, for example "Pump1 · Unit ID" */
/* the text of a label, a heading or a table head without its (?) button */
function lbl191(e){const c=e.cloneNode(true);c.querySelectorAll("button.qi").forEach(b=>b.remove());return c.textContent}
function where191(el){
 const p=(el.dataset.p||el.dataset.perr||"").split("."),w=[];
 /* "devices" or "device_types" without an index (the list itself): the card, as for other keys */
 if(p[0]==="devices"&&p[1]!==undefined){w.push(textNow(`devices.${p[1]}.name`)||`Device ${+p[1]+1}`);if(p[2]==="tags"&&p[3]!==undefined)w.push(textNow(`devices.${p[1]}.tags.${p[3]}.name`)||`Tag ${+p[3]+1}`)}
 else if(p[0]==="device_types"&&p[1]!==undefined){w.push(`Type ${textNow(`device_types.${p[1]}.name`)||+p[1]+1}`);if(p[2]==="tags"&&p[3]!==undefined)w.push(textNow(`device_types.${p[1]}.tags.${p[3]}.name`)||`Tag ${+p[3]+1}`);
  if(p[2]==="params"&&p[3]!==undefined&&p[4]!=="name")w.push(textNow(`device_types.${p[1]}.params.${p[3]}.name`)||`Parameter ${+p[3]+1}`)}
 else{const h=el.closest(".card"),h2=h&&h.querySelector("h2");if(h&&h.dataset.t)w.push(h.dataset.t);else if(h2)w.push(lbl191(h2))}
 /* #379: data-l, the short label of a control whose aria-label also names its row ("Address of Flow") */
 let l=el.dataset.l||el.getAttribute("aria-label")||"",f;
 if(!l&&el.id&&(f=document.querySelector(`label[for="${el.id}"]`)))l=f.textContent;
 if(!l&&(f=el.closest("label")))l=f.firstChild&&f.firstChild.nodeType===3?f.firstChild.textContent:f.textContent;
 if(!l&&(f=el.closest("td"))&&el.closest("table"))l=lbl191(el.closest("table").rows[0].cells[f.cellIndex]);
 if(!l){f=el.previousElementSibling;while(f&&f.tagName!=="H2")f=f.previousElementSibling;if(f)l=lbl191(f)}
 if(l.trim())w.push(l.trim());
 return w.join(" · ");
}
function goto191(el){if(typeof revealField==="function")revealField(el);el.scrollIntoView({block:"center"});el.focus({preventScroll:true})}
function link191(t,fn){const a=document.createElement("a");a.href="#";a.textContent=t;a.onclick=e=>{e.preventDefault();fn()};return a}
/* #290: the error of a result at its field (#191), the tab of the field opens and the field gets
   the focus; in the JSON tab without the field, the error and its line in the bar */
function err290(r,j){const m=$("#msg"),form=tab==="config";
 /* q10 of the decisions of #310: from the JSON tab, the form is made from the sent document first */
 if(!form&&j.path){resetPrefix();renderForms()}
 /* q3, q4: at its own field without the path; else at the control of its list item or in the
    header of its card, with the path */
 const txt=own=>own?bare191(j.error,j.path):String(j.error||""),[e,own]=j.path?at191(j.path):[null,false];
 if(e&&form){note191(e,txt(own),"err");msg(`1 error: ${where191(e)} · `,"bad fe");m.append(link191(own?"Go to the field":"Go to the card",()=>goto191(e)));goto191(e);return}
 /* q10: in the JSON tab, the bar has the style of the form */
 if(e){msg(`1 error: ${where191(e)}: ${txt(own)} · `,"bad");m.append(link191("Show in the form",()=>{show("config");clear191();const [f,o]=at191(j.path);if(f){note191(f,txt(o),"err");goto191(f)}}));return}
 msg(`Error ${r.status}: ${j.error||"no answer"}`+(j.line?` (line ${j.line}, column ${j.column})`:""),"bad")}
/* #169 #289 #290: the warnings of an accepted document at their fields. A warning never stops a save:
   the page does not move and the focus stays. The warnings without a field go in the bar. */
function warn290(j){const ws=j.warnings||[],off=[],m=$("#msg"),form=tab==="config";
 ws.forEach(w=>{const e=form&&fld191(w.path);if(e)note191(e,bare191(w.message,w.path),"wrn");else off.push(`${w.path}: ${w.message}`)});
 if(!ws.length)return;
 m.append(` ${j.warning_count} warning(s).`);
 if(off.length)m.append("\n"+off.join("\n")+(j.warning_count>ws.length?"\n…":""));
 m.title='A warning does not stop a save. With "naming": "umh", the name warnings are errors.'}
/* #290: Save and restart. 1. the dry run (PUT ?dry_run=1): an error stops at its field, without a
   dialog; 2. the confirmation with the identity of the gateway; 3. the confirmations of #194 and
   #193; 4. the real PUT of the same document. busy290: one dry run and one PUT for two clicks. */
let busy290=false,pin290=false;
/* #290: in recovery mode (also safe mode) the bar and Save and restart stay with no change: a save of
   the same document applies it again, for example after the load of a missing PEM file */
export const rec290=()=>!!st0&&st0.mode==="recovery";
/* while busy, the forms and the editor take no input: the PUT sends the document of the dry run */
/* #290: Save and restart is disabled from the click to the answer, also during its confirmation;
   #376: with aria-disabled, so that it keeps the focus and a dialog gives the focus back to it.
   save290() ignores a click while busy290 */
function busy(on,t){busy290=on;setBusy($("#b-save"),on);$("main").inert=on;if(t)msg(t)}
export async function save290(){
 if(busy290||!same194())return;
 const b=body();if(b==null)return;
 const n=ndiff191(base191||{},JSON.parse(b));
 busy(true,"Validating…");clear191();lioMarks();$("#msg").title="";
 try{
  const r=await api("PUT","/api/config?dry_run=1",b),j=r.json||{};
  if(!j.ok){busy(false);err290(r,j);return}
  msg("");warn290(j);
  if(!await ask({title:n?`Save the ${plur(n,"change")} and restart?`:"Save the configuration and restart?",action:"Save and restart",fact:who(),
   body:<ul><li>The gateway saves the configuration.</li><li>The gateway restarts and stops the poll and MQTT for some seconds.</li><li>This page loads again after 15 s.</li></ul>})){clear191();msg("Not saved.");warn290(j);return}
  if(!await keep194(b)||!await webOff(b)){clear191();msg("Not saved.");warn290(j);return}
  msg("Saving…");
  const r2=await api("PUT","/api/config",b),j2=r2.json||{};
  if(!j2.ok){busy(false);clear191();err290(r2,j2);return}
  base191=JSON.parse(b);pin290=true;setTimeout(()=>location.reload(),15000);
  msg("Saved. The gateway restarts; this page loads again in 15 s.","ok");
 }finally{busy(pin290,"");upd191(true)}
}
/* #290: Discard loads the saved configuration again into the forms and the editor */
export async function discard290(){const n=doc191()===undefined?-1:ndiff191(base191,doc191());if(!n)return;
 if(!await ask({title:n>0?`Discard the ${plur(n,"change")}?`:"Discard the changes?",action:"Discard the changes",danger:true,
  fact:n>0?`${plur(n,"change")}, not saved`:"JSON not valid, not saved",
  body:<ul><li>The forms and the editor get the saved configuration again.</li><li>The changes that are not saved go away.</li></ul>}))return;
 const r=await api("GET","/api/config");
 if(r.status!==200){msg(`Cannot read the saved configuration (${r.status}): ${(r.json||{}).error||""}. The changes stay.`,"bad");return}
 const t=tab;setCfg(r.json);base191=JSON.parse(JSON.stringify(cfg));pin290=false;clear191();msg("");$("#msg").title="";setTab("");show(t);upd191()}
/* the number of changes: the leaves of the document that are not the same as in base191 */
function ndiff191(a,b){if(a===b)return 0;
 if(a&&b&&typeof a==="object"&&typeof b==="object"&&Array.isArray(a)===Array.isArray(b)){let n=0;for(const k of new Set([...Object.keys(a),...Object.keys(b)]))n+=ndiff191(a[k],b[k]);return n}
 return 1}
/* the document of the open tab: in the Configuration tab, the controls write cfg at each input */
function doc191(){
 if(tab==="json"){try{return JSON.parse($("#raw").value)}catch(e){return undefined}}
 return cfg;
}
/* #428: the bar showed at the last upd191() of the form (not the Status tab, which only hides it) */
let shown191=false;
/** @p keep: the end of a save keeps the results of its check (an input within the debounce can give
    the saved document again before the save starts) */
export function upd191(keep){
 const bar=$("#bar");if(tab==="status"){bar.classList.add("hidden");return}
 if(base191===null)return;
 const d=doc191(),n=d===undefined?-1:ndiff191(base191,d),on=n!==0||pin290||busy290||rec290();
 /* #290: no change, no bar; the result of a save or of a failed load stays (pin290). #428 (decision of
    the product owner): the form is the saved document again, so the results of the last check go too */
 if(!on&&shown191&&!keep){msg("");$("#msg").title="";clear191()}
 shown191=on;bar.classList.toggle("hidden",!on);$("#b-disc").disabled=!n||busy290;
 {const s=document.createElement("span"),[c,t,x]=n?["dot","",n<0?"JSON not valid, not saved":`${n} change${n>1?"s":""}, not saved`]:rec290()?["mut","Recovery mode: no change",""]:[];
  s.className=c||"";s.textContent=t||"";$("#b-chg").replaceChildren(...[c&&s,x].filter(Boolean))}
}
export async function load(){
 const r=await api("GET","/api/config");
 if(r.status===200){setCfg(r.json);base191=JSON.parse(JSON.stringify(cfg));pin290=false;if(tab!=="status")show(tab);upd191();return}
 setCfg({});base191={};pin290=true;upd191();msg(`Cannot read the saved configuration (${r.status}): ${(r.json||{}).error||""}. Paste or import a document in the JSON tab.`,"bad");
}
/* q7 of #310: a refused file changes nothing; the bar stays with the error also with no change (pin290) */
export const imp290=t=>{pin290=true;upd191();msg(t,"bad")};

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
["input","change","click"].forEach(t=>document.addEventListener(t,()=>{clearTimeout(t191);t191=setTimeout(()=>{upd191();if(tab==="config")ccSum()},150)}));
}
