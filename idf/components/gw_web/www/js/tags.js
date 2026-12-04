// Issue #311: the panel More device settings (#197) and the listeners of the device and type
// cards. The tag table is the component of tags.jsx (#332).
import { $, cfg } from "./core.js";
import { field, get } from "./fields.js";
import { xbtn, xOpen, xPos } from "./help.js";
import { ccReveal } from "./cards.js";
import { closeDets, openDet, tblUpd } from "./tags.jsx";

/** #332: the container of the tag table of @p base ("devices.<i>" or "device_types.<j>") in the HTML
 *  text of a device or type card; mountTags() of tags.jsx draws the table in it. display:contents
 *  keeps the table in the layout of the card. */
export const tagBox=base=>`<div data-tags="${base}" style="display:contents"></div>`;
/* #191 calls it before it focuses a field with an error: open the details row of the field */
export function revealField(el){const r=el&&el.closest?el.closest("tr.det"):null;
 if(r&&r.classList.contains("hidden"))openDet(r.previousElementSibling.querySelector("[data-more]").dataset.more);
 const d=el&&el.closest?el.closest(".dsub"):null;if(d&&d.classList.contains("hidden"))togDmore(document.querySelector(`[aria-controls="${d.id}"]`));ccReveal(el)}
/* #197 #221: the rare keys of a device, in the panel "More device settings (n)" below its fields.
   n = the keys with a value in the document (a checkbox at its default without the key does not count). */
const devOpen=new Set();
export function devMore(i){const p=k=>`devices.${i}.${k}`,o=devOpen.has(String(i));
 return `<div class="row" style="margin-top:8px"><button type="button" class="more dmore" data-dmore="${i}" aria-expanded="${o}" aria-controls="dset-${i}">More device settings</button></div>`+
  `<div class="dsub${o?"":" hidden"}" id="dset-${i}"><div class="grid">${
  field(p("slow_poll_ms"),"Slow poll interval (ms)","int",0,0,{help:"slow",ph:String(slowDef(i))})+
  field(p("block_reads"),"Block reads","bool",true,0,{help:"blk",ck:1})+
  field(p("max_gap"),"Max gap","int",0,0,{help:"gap",ph:"0"})+
  field(p("write_multiple"),"Write with FC15/FC16","bool",false,0,{help:"fc16",ck:1})}</div></div>`}
/* the default of slow_poll_ms: 10 × poll_ms, at most 3 600 000 (gw_config.c) */
function slowDef(i){const e=document.getElementById(`i-devices.${i}.poll_ms`),v=e?e.value.trim():get(cfg,`devices.${i}.poll_ms`),n=v===""||v==null||isNaN(+v)?1000:+v;return Math.min(10*n,3600000)}
function updDmore(b){const r=document.getElementById(b.getAttribute("aria-controls")),open=!r.classList.contains("hidden");
 const n=[...r.querySelectorAll("[data-p]")].filter(e=>e.dataset.k==="bool"?get(cfg,e.dataset.p)!==undefined||e.checked!==(e.dataset.def==="1"):e.value.trim()!=="").length;
 b.textContent=`${open?"▾":"▸"} More device settings${n?` (${n})`:""}`;b.setAttribute("aria-expanded",open)}
function togDmore(b){const r=document.getElementById(b.getAttribute("aria-controls")),open=r.classList.toggle("hidden")===false;
 devOpen[open?"add":"delete"](b.dataset.dmore);updDmore(b)}
export function tagsInit(){document.querySelectorAll("[data-dmore]").forEach(updDmore);tblUpd()}
const detClick=e=>{const t=e.target.dataset||{};if(t.delTag||t.delDev||t.delDt)closeDets();if(t.delDev)devOpen.clear();if(t.dmore)togDmore(e.target)};
/* #214: a device with Enabled off gets the notice and a dashed border */
function devEn(e){const m=/^devices\.(\d+)\.enabled$/.exec(e.dataset.p||"");if(!m)return;
 e.closest(".card").classList.toggle("dis",!e.checked);$(`#off-${m[1]}`).classList.toggle("hidden",e.checked)}
const tagInput=e=>{devEn(e.target);const pm=/^devices\.(\d+)\.poll_ms$/.exec(e.target.dataset.p||"");
 if(pm){const sl=document.getElementById(`i-devices.${pm[1]}.slow_poll_ms`);if(sl)sl.placeholder=slowDef(pm[1])}const d=e.target.closest(".dsub");if(d)updDmore(document.querySelector(`[aria-controls="${d.id}"]`))};

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
$("#f-dev").addEventListener("click",detClick,true);$("#f-dt").addEventListener("click",detClick,true);
$("#f-dev").addEventListener("input",tagInput);$("#f-dt").addEventListener("input",tagInput);
document.addEventListener("scroll",e=>{const w=e.target.parentElement;if(w&&w.classList.contains("tw"))tblUpd(w);if(xbtn())xPos()},true);
addEventListener("resize",()=>{tblUpd();if(xbtn())xOpen(xbtn(),false)});
}
