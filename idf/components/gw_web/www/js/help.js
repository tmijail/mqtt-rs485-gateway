// Issue #311: the explainers of the (?) buttons (#190): the (?) button of a module and the
// behaviour of the one popup. #312: the texts (HELP) are in helptext.js.
import { esc } from "./fields.js";
import { xpl } from "./store.js";

export function qi(k,t){return `<button type="button" class="qi" data-x="${k}" data-t="${esc(t)}" aria-label="About ${esc(t)}" aria-expanded="false" aria-controls="xpl">?</button>`}
/* #190: one explainer for all the (?) buttons. It opens on hover, on keyboard focus and on a click
   or tap (a click keeps it open). Esc, a click outside or a second click closes it. At the width
   of a phone it is a sheet at the bottom of the screen (a dialog), on a scrim. #312: the state of
   the open explainer is one object (the button b, pin, sheet, left, top) in the signal xpl of
   store.js; this module is its only writer, and the component Explainer (ui.jsx) draws it. xt
   (the timer of the pointer) and xskip (a focus that must not open) are part of the behaviour. */
const XPL=()=>document.getElementById("xpl");
const st=()=>xpl.peek();
let xt=0,xskip=null;
/** The button of the open explainer, or null */
export const xbtn=()=>st()&&st().b;
export const narrow=()=>matchMedia("(max-width:600px)").matches;
/* the state of a (?) button, also of a Qi of ui.jsx (Preact keeps it: the props do not change) */
function btn(b,on){b.classList.toggle("on",on);b.setAttribute("aria-expanded",String(on));if(on)b.setAttribute("aria-describedby","xpl");else b.removeAttribute("aria-describedby")}
/* the place of the popup below (or above) its button; a scroll that does not move it draws nothing */
export function xPos(){
 const x=st();if(!x||x.sheet)return;
 const e=XPL(),r=x.b.getBoundingClientRect(),w=e.offsetWidth,h=e.offsetHeight;let top=r.bottom+6;
 if(top+h>innerHeight-8&&r.top-6-h>8)top=r.top-6-h;
 const left=Math.max(8,Math.min(r.left-8,innerWidth-w-8));
 if(left!==x.left||top!==x.top)xpl.value={...x,left,top};
}
export function xOpen(b,pin){
 clearTimeout(xt);
 if(st()&&st().b!==b)xClose(false);
 const x=st(),sh=narrow(),p=(!!x&&x.pin)||!!pin;
 /* the open explainer of this button: a new state only when pin or the sheet changes */
 if(!x||x.pin!==p||x.sheet!==sh){btn(b,true);xpl.value={b,pin:p,sheet:sh,left:x?x.left:null,top:x?x.top:null}}
 xPos();if(sh&&pin)XPL().querySelector(".x").focus();
}
function xClose(back){
 clearTimeout(xt);const x=st();if(!x)return;
 btn(x.b,false);xpl.value=null;
 if(back&&x.b.isConnected){xskip=x.b;x.b.focus()}
}
const qiOf=e=>e.target.closest?e.target.closest("button.qi"):null;
const inXpl=n=>!!XPL()&&XPL().contains(n);
export function xKeep(f){const b=xbtn();if(!b||b.isConnected||!b.dataset.k)return;const n=document.querySelector(`button.qi[data-k="${b.dataset.k}"]`);
 if(!n){xClose(false);return}
 btn(n,true);xpl.value={...st(),b:n};xPos();if(f){xskip=n;n.focus()}}

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
document.addEventListener("click",e=>{const b=qiOf(e);
 if(b){if(xbtn()===b&&st().pin)xClose(false);else xOpen(b,true);return}
 if(e.target.closest&&e.target.closest("#xpl .x")){xClose(true);return}
 if(st()&&!inXpl(e.target))xClose(false)});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&st()){xClose(inXpl(document.activeElement));e.preventDefault()}});
document.addEventListener("focusin",e=>{const b=qiOf(e);
 if(b){if(xskip===b)xskip=null;else if(!narrow()&&!(st()&&st().pin))xOpen(b,false);return}
 if(st()&&!inXpl(e.target))xClose(false)});
document.addEventListener("focusout",e=>{const x=st();if(x&&e.target===x.b&&!x.pin)xClose(false)});
document.addEventListener("pointerover",e=>{if(e.pointerType!=="mouse")return;const b=qiOf(e);
 if(b&&!narrow()&&!(st()&&st().pin))xOpen(b,false);else if(st()&&inXpl(e.target))clearTimeout(xt)});
document.addEventListener("pointerout",e=>{const x=st();if(e.pointerType!=="mouse"||!x||x.pin||document.activeElement===x.b)return;
 const to=e.relatedTarget,b=x.b;if((qiOf(e)===b||inXpl(e.target))&&!(to&&(b.contains(to)||inXpl(to))))xt=setTimeout(()=>xClose(false),150)});
}
