// Issue #311: the one <dialog> of the confirmations (#192 #193).
import { $ } from "./core.js";
import { esc } from "./fields.js";

export const RST={title:"Restart the gateway?",action:"Restart",html:"<p>The gateway disconnects from MQTT, stops the polling and starts again. This page shows the state again after the restart.</p>"};
/* o.input = {label, value, ml, hint, check}: a text field (#213: the name of a new type); check(v)
   gives its error, which shows at the field, or null. The promise then gives the text.
   o.locked: OK starts disabled; o.go: OK runs it, and only a true result closes the dialog (#330:
   the dialogs of the card Certificates, which draw their content with Preact, files.jsx). */
export function ask(o){const d=$("#dlg"),ok=$("#dlg-ok"),no=$("#dlg-no"),i=$("#dlg-i"),f=o.input;
 $("#dlg-t").textContent=o.title;$("#dlg-b").innerHTML=(o.fact?`<p class="fact">${o.fact}</p>`:"")+
  (f?`<div class="fld"><span class="lbl"><label for="dlg-n">${esc(f.label)}</label></span><input id="dlg-n" maxlength="${f.ml||255}" autocomplete="off" spellcheck="false" value="${esc(f.value||"")}" aria-describedby="dlg-nh"><span class="hint" id="dlg-nh">${esc(f.hint||"")}</span></div>`:"")+(o.html||"");
 ok.textContent=o.action;ok.className=o.danger?"dgo":"pri";$("#dlg-w").classList.toggle("hidden",!o.word);i.value="";ok.disabled=!!o.word||!!o.locked;
 if(o.word)$("#dlg-wl").textContent=`Type ${o.word} to confirm`;
 i.oninput=()=>{ok.disabled=i.value.trim().toUpperCase()!==o.word.toUpperCase()};i.onkeydown=e=>{if(e.key==="Enter"&&!ok.disabled)ok.click()};
 const n=f?$("#dlg-n"):null,h=f?$("#dlg-nh"):null;
 if(n){n.oninput=()=>{n.classList.remove("err");n.removeAttribute("aria-invalid");h.className="hint";h.textContent=f.hint||""};n.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();ok.click()}}}
 return new Promise(res=>{const end=v=>{d.onclose=null;if(d.open)d.close();res(v)};
  ok.onclick=async()=>{if(o.go){ok.disabled=true;if(await o.go())end(true);else ok.disabled=false;return}if(!n){end(true);return}const v=n.value.trim(),er=f.check?f.check(v):null;
   if(er){n.classList.add("err");n.setAttribute("aria-invalid","true");h.className="ferr";h.textContent=er;n.focus();return}end(v)};
  /* #290: the close event of the dialog before (a chain of confirmations) arrives late: it is
     not for this dialog while the dialog is open */
  no.onclick=()=>end(false);d.onclose=()=>{if(!d.open)end(false)};
  d.showModal();(o.word?i:n||no).focus()})}
