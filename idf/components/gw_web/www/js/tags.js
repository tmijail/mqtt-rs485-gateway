// Issue #311: the tag tables (#189), the details rows and the panel More device settings (#197).
import { $, AREA, cfg, TYPE, WO } from "./core.js";
import { ctl, field, get } from "./fields.js";
import { qi, xbtn, xOpen, xPos } from "./help.js";
import { ccReveal } from "./cards.js";

/* #189: the tag table. A row has the frequent fields; "More (n)" opens a details row with the
   other fields (n = the fields with a value). The table scrolls in its box on a narrow screen:
   the Tag column stays at the left, the details row stays in view, a shade shows more columns. */
const TCOL=[["name","Tag","tag"],["area","Area","area"],["address","Address","addr"],["type","Type","type_t"],["word_order","Word order","wo"],["scale","Scale","scale"],["units","Units","units"],["writable","Writable","wr"]];
const TDET=[["offset","Offset","offs"],["deadband","Deadband","db"],["eng_low","Eng. low","englo"],["eng_high","Eng. high","enghi"],["write_min","Write min","wmin"],["write_max","Write max","wmax"],["bit_offset","Bit offset","bit"],["bit_width","Bit width","bitw"],["length","Length (registers)","len"],["scan","Scan","scan"]];
const TK={name:["str",0,0,{ml:39}],area:["sel",AREA],address:["int"],type:["sel",TYPE],word_order:["sel",WO,"big"],scale:["num"],units:["str",0,0,{ml:15}],writable:["bool"],
 offset:["num"],deadband:["num"],eng_low:["num"],eng_high:["num"],write_min:["num",0,0,{ph:"no limit"}],write_max:["num",0,0,{ph:"no limit"}],bit_offset:["int",0,0,{ph:"0-15"}],bit_width:["int",0,0,{ph:"1-16"}],length:["int",0,0,{ph:"1-16"}],scan:["sel",["fast","slow"],"fast"]};
const detOpen=new Set();
/* #213: @base is the owner of the tags: "devices.<i>" or "device_types.<j>". A key of a tag row
   (data-more, data-del-tag, detOpen) is "<base>|<k>". */
export function tagTable(d,base){
 const p=(k,f)=>`${base}.tags.${k}.${f}`,bid=base.replace(".","-");
 const rows=(Array.isArray(d.tags)?d.tags:[]).map((t,k)=>{const id=`det-${bid}-${k}`,open=detOpen.has(`${base}|${k}`);
  return `<tr>${TCOL.map(([f,l])=>{const a=TK[f];return `<td${a[0]==="bool"?' class="chk"':""}>${ctl(p(k,f),a[0],a[1],a[2],Object.assign({aria:l},a[3]))}</td>`}).join("")}`+
   `<td><button type="button" class="more" data-more="${base}|${k}" aria-expanded="${open}" aria-controls="${id}">More</button><button data-del-tag="${base}|${k}" aria-label="Remove the tag">x</button></td></tr>`+
   `<tr class="det${open?"":" hidden"}" id="${id}"><td colspan="9"><div class="dgrid">${TDET.map(([f,l,h])=>{const a=TK[f];return field(p(k,f),l,a[0],a[1],a[2],Object.assign({help:h},a[3]))}).join("")}</div></td></tr>`}).join("");
 return `<p class="tnote hidden">Push the table to the side for more columns.</p><div class="tw" data-perr="${base}.tags" tabindex="-1"><div class="tbox"><table class="tags"><colgroup>${"<col>".repeat(9)}</colgroup>`+
  `<tr>${TCOL.map(([,l,h])=>`<th><span class="lbl">${l}${qi(h,l)}</span></th>`).join("")}<th></th></tr>${rows}</table></div><div class="fade" aria-hidden="true"></div></div>`;
}
function updMore(b){
 const r=document.getElementById(b.getAttribute("aria-controls")),open=!r.classList.contains("hidden");
 const n=[...r.querySelectorAll("[data-p]")].filter(e=>e.value.trim()!=="").length;
 b.textContent=`${open?"▾":"▸"} More${n?` (${n})`:""}`;b.setAttribute("aria-expanded",open);
}
function togDet(b){const r=document.getElementById(b.getAttribute("aria-controls")),open=r.classList.toggle("hidden")===false;
 detOpen[open?"add":"delete"](b.dataset.more);updMore(b);tblUpd(r.closest(".tw"))}
/* #191 calls it before it focuses a field with an error: open the details row of the field */
export function revealField(el){const r=el&&el.closest?el.closest("tr.det"):null;
 if(r&&r.classList.contains("hidden"))togDet(r.previousElementSibling.querySelector("[data-more]"));
 const d=el&&el.closest?el.closest(".dsub"):null;if(d&&d.classList.contains("hidden"))togDmore(document.querySelector(`[aria-controls="${d.id}"]`));ccReveal(el)}
export function tblUpd(tw){(tw?[tw]:document.querySelectorAll(".tw")).forEach(w=>{const b=w.firstElementChild,s=b.scrollWidth>b.clientWidth+1;
 w.classList.toggle("scr",s&&b.scrollLeft+b.clientWidth<b.scrollWidth-1);w.previousElementSibling.classList.toggle("hidden",!s);w.style.setProperty("--bw",b.clientWidth+"px")})}
/* #196: the placeholder of Write min and Write max tells if the tag is writable.
   #221 #202: the details row shows only the fields that apply to the type of the tag (a field
   with a value stays, so that its error shows). Bit offset and Bit width: a bool or uint16 tag in
   holding or input (gw_config.c). Bit width gives the bits and the values of the field. */
const TAPPLY={offset:(t)=>t.num,eng_low:(t)=>t.num,eng_high:(t)=>t.num,write_min:(t)=>t.num,write_max:(t)=>t.num,
 deadband:(t)=>!t.blob,bit_offset:(t)=>t.reg,bit_width:(t)=>t.reg,length:(t)=>t.blob,scan:()=>true};
function tagUpd(base,k){const p=f=>document.getElementById(`i-${base}.tags.${k}.${f}`),w=p("writable");if(!w)return;
 ["write_min","write_max"].forEach(f=>{const e=p(f);if(e)e.placeholder=w.checked?"no limit":"writable only"});
 const ty=p("type").value,ar=p("area").value,t={type:ty,area:ar,blob:ty==="string"||ty==="bytes"};t.num=ty!=="bool"&&!t.blob;
 t.reg=(ty==="bool"||ty==="uint16")&&(ar==="holding"||ar==="input");
 let nl=false;TDET.forEach(([f])=>{const e=p(f);if(!e)return;const d=e.closest(".fld"),on=TAPPLY[f](t)||e.value.trim()!=="";
  d.classList.toggle("hidden",!on);d.classList.remove("nl");if(on&&!nl&&["bit_offset","bit_width","length","scan"].includes(f)){d.classList.add("nl");nl=true}});
 const bo=p("bit_offset"),bw=p("bit_width");if(!bo||!bw)return;let h=bw.parentNode.querySelector(".hint");
 if(!h){h=document.createElement("span");h.className="hint";h.id=`h-${bw.id}`;bw.parentNode.append(h)}
 const o=bo.value.trim(),n=bw.value.trim(),a=+o,b=+n,ok=/^\d+$/.test(o)&&/^\d+$/.test(n)&&b>=2&&b<=16&&a+b<=16;
 h.textContent=ok?`Bits ${a} to ${a+b-1}: values 0 to ${2**b-1}`:"";h.classList.toggle("hidden",!ok)}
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
export function tagsInit(){document.querySelectorAll("[data-dmore]").forEach(updDmore);document.querySelectorAll("[data-more]").forEach(b=>{const[i,k]=b.dataset.more.split("|");tagUpd(i,k);updMore(b)});tblUpd()}
const detClick=e=>{const t=e.target.dataset||{};if(t.delTag||t.delDev||t.delDt)detOpen.clear();if(t.delDev)devOpen.clear();if(t.more)togDet(e.target);if(t.dmore)togDmore(e.target)};
/* #214: a device with Enabled off gets the notice and a dashed border */
function devEn(e){const m=/^devices\.(\d+)\.enabled$/.exec(e.dataset.p||"");if(!m)return;
 e.closest(".card").classList.toggle("dis",!e.checked);$(`#off-${m[1]}`).classList.toggle("hidden",e.checked)}
const tagInput=e=>{devEn(e.target);const pm=/^devices\.(\d+)\.poll_ms$/.exec(e.target.dataset.p||"");
 if(pm){const sl=document.getElementById(`i-devices.${pm[1]}.slow_poll_ms`);if(sl)sl.placeholder=slowDef(pm[1])}const r=e.target.closest("tr.det");if(r)updMore(r.previousElementSibling.querySelector("[data-more]"));
 const d=e.target.closest(".dsub");if(d)updDmore(document.querySelector(`[aria-controls="${d.id}"]`));
 const m=/^((?:devices|device_types)\.\d+)\.tags\.(\d+)\./.exec(e.target.dataset.p||"");if(m)tagUpd(m[1],m[2])};

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
$("#f-dev").addEventListener("click",detClick,true);$("#f-dt").addEventListener("click",detClick,true);
$("#f-dev").addEventListener("input",tagInput);$("#f-dt").addEventListener("input",tagInput);
document.addEventListener("scroll",e=>{const w=e.target.parentElement;if(w&&w.classList.contains("tw"))tblUpd(w);if(xbtn())xPos()},true);
addEventListener("resize",()=>{tblUpd();if(xbtn())xOpen(xbtn(),false)});
}
