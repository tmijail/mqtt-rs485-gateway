// Issue #311: the one <dialog> of the confirmations (#192 #193). #387: ask() takes the fact and
// the body as Preact nodes or text, so the page makes no HTML text (JSX escapes each value).
import { render } from "preact";
import { useState } from "preact/hooks";
import { $ } from "./core.js";

export const RST={title:"Restart the gateway?",action:"Restart",body:<p>The gateway disconnects from MQTT, stops the polling and starts again. This page shows the state again after the restart.</p>};
/* the text field of a dialog (#213): the error of check() shows at the field in place of the hint, and
   an input clears it. The field is not controlled (defaultValue): a draw keeps the typed text. @p st
   connects it to ask(): st.err(t) shows an error, st.ok() is the OK button */
function NameField({ f, st }) {
 const [er,setEr]=useState(null);st.err=setEr;
 return <div class="fld"><span class="lbl"><label for="dlg-n">{f.label}</label></span>
  <input id="dlg-n" class={er?"err":undefined} aria-invalid={er?"true":undefined} maxLength={f.ml||255} autocomplete="off" spellcheck={false} defaultValue={f.value||""} aria-describedby="dlg-nh"
   onInput={()=>setEr(null)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();st.ok()}}} />
  <span class={er?"ferr":"hint"} id="dlg-nh">{er||f.hint||""}</span></div>;
}
/* o.fact: the line below the title; o.body: the content (a node, or an array of nodes).
   o.input = {label, value, ml, hint, check}: a text field (NameField); check(v) gives its error, or
   null. The promise then gives the text.
   o.locked: OK starts disabled; o.go: OK runs it, and only a true result closes the dialog (#330:
   the dialogs of the card Certificates, files.jsx).
   The content is mounted for the dialog and goes when it closes: a component of the body keeps no
   state for the next dialog. Enter in a field confirms, and does not also reach the button that gets
   the focus after the close (it would open the dialog again).
   #343 #346: a late answer of a closed dialog does not act on the next dialog: end() runs one time,
   and o.ready(on) sets OK only while this dialog is open. */
export function ask(o){const d=$("#dlg"),b=$("#dlg-b"),ok=$("#dlg-ok"),no=$("#dlg-no"),i=$("#dlg-i"),f=o.input,st={ok:()=>ok.click()};
 $("#dlg-t").textContent=o.title;
 render(<>{o.fact?<p class="fact">{o.fact}</p>:null}{f&&<NameField f={f} st={st} />}{o.body}</>,b);
 ok.textContent=o.action;ok.className=o.danger?"dgo":"pri";$("#dlg-w").classList.toggle("hidden",!o.word);i.value="";ok.disabled=!!o.word||!!o.locked;
 if(o.word)$("#dlg-wl").textContent=`Type ${o.word} to confirm`;
 i.oninput=()=>{ok.disabled=i.value.trim().toUpperCase()!==o.word.toUpperCase()};i.onkeydown=e=>{if(e.key==="Enter"&&!ok.disabled){e.preventDefault();ok.click()}};
 const n=f?$("#dlg-n"):null;
 let done=false;o.ready=on=>{if(!done)ok.disabled=!on};
 return new Promise(res=>{const end=v=>{if(done)return;done=true;d.onclose=ok.onclick=no.onclick=i.oninput=i.onkeydown=null;if(d.open)d.close();render(null,b);res(v)};
  ok.onclick=async()=>{if(o.go){ok.disabled=true;if(await o.go())end(true);else o.ready(true);return}if(!n){end(true);return}const v=n.value.trim(),er=f.check?f.check(v):null;
   if(er){st.err(er);n.focus();return}end(v)};
  /* #290: the close event of the dialog before (a chain of confirmations) arrives late: it is
     not for this dialog while the dialog is open */
  no.onclick=()=>end(false);d.onclose=()=>{if(!d.open)end(false)};
  d.showModal();(o.word?i:n||no).focus()})}
