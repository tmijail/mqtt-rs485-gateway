// Issue #311: the explainers of the (?) buttons (#190): the behaviour of the one popup. #312: the
// texts (HELP) are in helptext.js; a (?) button is a Qi of ui.jsx, or of a card header (cards.js).
import { xpl } from "./store.js";

/* #190: one explainer for all the (?) buttons. It opens on hover, on keyboard focus and on a click
   or tap (a click keeps it open). Esc, a click outside or a second click closes it. At the width
   of a phone it is a sheet at the bottom of the screen (a dialog), on a scrim. #312: the state of
   the open explainer is one object (the button b, pin, sheet, left, top) in the signal xpl of
   store.js; this module is its only writer, and the component Explainer (ui.jsx) draws it. xt
   (the timer of the pointer) and xskip (a focus that must not open) are part of the behaviour. */
const XPL=()=>document.getElementById("xpl");
const st=()=>xpl.peek();
let xt=0,xskip=null,xtap=false;
/* the focus goes back to the (?) button @p b; xskip: that focus does not open the explainer again. A
   focus that does not arrive (b inert or not in the page) leaves no xskip (#403) */
function back(b){xskip=b;b.focus();if(document.activeElement!==b)xskip=null}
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
 /* #375: a sheet is a modal dialog, so it is always pinned (also a popup that a resize makes a sheet) */
 const x=st(),sh=narrow(),p=(!!x&&x.pin)||!!pin||sh;
 /* the open explainer of this button: a new state only when pin or the sheet changes */
 if(!x||x.pin!==p||x.sheet!==sh){btn(b,true);xpl.value={b,pin:p,sheet:sh,left:x?x.left:null,top:x?x.top:null}}
 xPos();
 if(sh&&pin)XPL().querySelector(".x").focus();
 /* #403: a sheet that a resize makes a popup hides Close (a popup has no Close): the focus in it, or on
    the body after a tap on its text (xtap), goes back to the (?) button, so that Esc and Tab start there */
 else if(x?.sheet&&!sh){const a=document.activeElement;if(inXpl(a)||(a===document.body&&xtap))back(b)}
}
/** #334: after a new draw of the Status tab: the popup follows its (?) button, and it closes when
 *  the button went away (for example the writes refused of a device at 0). */
export function xSync(){const b=xbtn();if(!b)return;if(b.isConnected)xPos();else xClose(false)}
function xClose(again){
 clearTimeout(xt);const x=st();if(!x)return;
 btn(x.b,false);xpl.value=null;xtap=false;
 if(again&&x.b.isConnected)back(x.b)
}
const qiOf=e=>e.target.closest?e.target.closest("button.qi"):null;
const inXpl=n=>!!XPL()&&XPL().contains(n);
/* #445: the links of the open explainer (a text with [text](url), helptext.js) */
const links=()=>[...XPL().querySelectorAll("#xpl-b a[href]")];
/* #445: the element that Tab reaches after the (?) button @p b in the page (not in the explainer,
   which is at the end of the page), or null */
const TABBABLE='a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
function after(b){const a=[...document.querySelectorAll(TABBABLE)].filter(n=>n===b||(!inXpl(n)&&n.getClientRects().length>0&&!n.closest("[inert],.hidden")));return a[a.indexOf(b)+1]||null}
/* #445: Tab and Shift+Tab in an explainer with links. A popup: Tab on its (?) button goes to the
   first link and pins the popup; Shift+Tab on the first link goes back to the button; Tab on the
   last link closes the popup and goes to the element after the button. A sheet (a modal dialog,
   #375) keeps the focus on Close and its links, in a cycle. True when the key moved the focus */
function tab(e,x){
 const a=document.activeElement,l=links();
 if(x.sheet){const c=[XPL().querySelector(".x"),...l],i=c.indexOf(a);c[i<0?(e.shiftKey?c.length-1:0):(i+(e.shiftKey?c.length-1:1))%c.length].focus();return true}
 if(!l.length)return false;
 if(a===x.b&&!e.shiftKey){if(!x.pin)xpl.value={...x,pin:true};l[0].focus();return true}
 const i=l.indexOf(a);if(i<0)return false;
 if(e.shiftKey){if(i>0)l[i-1].focus();else back(x.b);return true}
 if(i<l.length-1){l[i+1].focus();return true}
 const n=after(x.b);xClose(false);(n||x.b).focus();return true}

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
document.addEventListener("click",e=>{const b=qiOf(e);
 if(b){if(xbtn()===b&&st().pin)xClose(false);else xOpen(b,true);return}
 if(e.target.closest&&e.target.closest("#xpl .x")){xClose(true);return}
 /* a tap on the scrim of the sheet closes it and gives the focus back to its (?) button (#375); a tap
    in the explainer puts the focus on the body (#403: xtap) */
 const x=st();if(x&&!inXpl(e.target))xClose(x.sheet);else if(x)xtap=true});
document.addEventListener("keydown",e=>{const x=st();if(!x)return;
 /* Esc in the sheet gives the focus back also when a tap on its text put it on the body (#375) */
 if(e.key==="Escape"){xClose(x.sheet||inXpl(document.activeElement));e.preventDefault()}
 /* #375: the open sheet is a modal dialog: Tab and Shift+Tab keep the focus in it (Close and the
    links of its text, #445), also from the body after a tap on its text. Without this, the focus
    left the sheet and the focusin below closed it. #445: a popup with links, tab() */
 else if(e.key==="Tab"&&tab(e,x))e.preventDefault()});
document.addEventListener("focusin",e=>{const b=qiOf(e);
 if(b){if(xskip===b)xskip=null;else if(!narrow()&&!(st()&&st().pin))xOpen(b,false);return}
 /* #445: the focus in the explainer (a click on a link of a popup) pins it */
 const x=st();if(x&&!inXpl(e.target))xClose(false);else if(x&&!x.pin)xpl.value={...x,pin:true}});
document.addEventListener("focusout",e=>{const x=st();if(x&&e.target===x.b&&!x.pin)xClose(false)});
document.addEventListener("pointerover",e=>{if(e.pointerType!=="mouse")return;const b=qiOf(e);
 if(b&&!narrow()&&!(st()&&st().pin))xOpen(b,false);else if(st()&&inXpl(e.target))clearTimeout(xt)});
document.addEventListener("pointerout",e=>{const x=st();if(e.pointerType!=="mouse"||!x||x.pin||document.activeElement===x.b)return;
 const to=e.relatedTarget,b=x.b;if((qiOf(e)===b||inXpl(e.target))&&!(to&&(b.contains(to)||inXpl(to))))xt=setTimeout(()=>xClose(false),150)});
}
