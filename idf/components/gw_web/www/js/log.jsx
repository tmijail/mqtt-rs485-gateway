// Issue #311: the card Log (#200 #199): the log lines and the log levels. #334: the state of the
// view and the changed levels are signals with components mounted once; the options of the selects
// are a Preact tree that lgLevels() draws again; the log lines are elements of the DOM API.
import { render } from "preact";
import { effect, signal } from "@preact/signals";
import { $, api } from "./core.js";
import { mount } from "./ui.jsx";

/* #200 #199: the card Log. The page asks for the log lines (GET /api/log, every 2 s) and for the
   tags (GET /api/log/level) only while the card is open (the decision of #200): nothing before
   the first open, and the requests stop when the card closes. Pause keeps the view; the new
   lines wait. */
let lgT=0,lgSince=0,lgPause=false,lgWait=[],lgBusy=false,lgLast="",lgCpT=0;
/* the state of the view ({pause, n} or {err}; null before the first open), the changed levels and
   the level of the build */
const lgSt=signal(null),lgChanged=signal([]),lgBuild=signal("info");
const LGMAX=2000,lgOpen=()=>$("#lg-card").open;
function lgLine(t){const d=document.createElement("div");d.className="ln"+(t.startsWith("--")?" d":({W:" w",E:" e",D:" d",V:" d"}[t.charAt(0)]||""));d.textContent=t;return d}
function lgAdd(ls){const v=$("#lg-lines"),end=v.scrollTop+v.clientHeight>=v.scrollHeight-4,f=document.createDocumentFragment();
 ls.forEach(t=>f.append(lgLine(t)));v.append(f);while(v.childElementCount>LGMAX)v.firstElementChild.remove();if(end)v.scrollTop=v.scrollHeight}
function lgState(j){const n=lgWait.length;
 lgSt.value={pause:lgPause,n};
 if(lgPause)$("#lg-info").textContent="\u00b7 the view does not change";else if(j)$("#lg-info").textContent=`\u00b7 ${j.count} lines in the buffer (${Math.round(j.size/1024)} KB)`}
async function lgPoll(){if(lgBusy||!lgOpen())return;lgBusy=true;const r=await api("GET",`/api/log?since=${lgSince}`);lgBusy=false;if(!lgOpen())return;
 const j=r.json;if(r.status!==200||!j||!j.lines){lgSt.value={err:`No log lines (${r.status}): ${(j||{}).error||"no answer"}`};return}
 const ls=[];if(j.since===0&&lgSince!==0)ls.push("-- the gateway restarted --");
 if(j.lost)ls.push(`-- ${j.lost} line${j.lost>1?"s":""} lost: the buffer was full --`);
 ls.push(...j.lines);lgSince=j.last;if(lgPause)lgWait.push(...ls);else lgAdd(ls);lgState(j)}
function LgSt() {
 if(!lgSt.value)return null;
 const { pause, n, err }=lgSt.value;
 return err?<span class="bad">{err}</span>:<><span class={pause?"ldot pz":"ldot"}></span>{pause?`Paused: ${n} new line${n===1?"":"s"} wait${n===1?"s":""}`:"Live: new lines every 2 s"}</>;
}
/** The poll (status.jsx) and GET /api/log/level: the levels that differ from the build. */
export function lgChg(c){c=c||[];const k=JSON.stringify(c);if(k===lgLast)return;lgLast=k;lgChanged.value=c}
function LgChg() {
 const c=lgChanged.value,b=lgBuild.value;
 return c.length?<><span class="mut">Changed levels (not saved):</span>{c.map((x)=><span class="pill">{`${x.tag}: ${x.level} `}<button data-lr={x.tag} aria-label={`Reset ${x.tag} to ${b}`}>Reset</button></span>)}<button data-lr="">Reset all</button></>:null;
}
async function lgLevels(){const r=await api("GET","/api/log/level"),j=r.json;if(r.status!==200||!j)return;lgBuild.value=j.build;
 const t=$("#lg-tag"),tv=t.value,l=$("#lg-lvl"),lv=l.value;
 render(<><option value="*">* (all the tags)</option>{j.tags.filter((x)=>x!=="*").sort().map((x)=><option>{x}</option>)}</>,t);t.value=tv||"*";if(!t.value)t.value="*";
 render(j.levels.map((x)=><option>{x}</option>),l);l.value=lv||(j.levels.includes("debug")?"debug":j.build);lgLast="";lgChg(j.changed)}
async function lgSet(b){const r=await api("POST","/api/log/level",JSON.stringify(b)),j=r.json||{},m=$("#lg-msg");
 m.textContent=r.status===200?(j.reset?`Every tag: ${lgBuild.peek()}`:`${j.tag}: ${j.level}`):`Not set (${r.status}): ${j.error||""}`;m.className=r.status===200?"ok":"bad";lgLevels()}

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
mount($("#lg-st"),<LgSt />);mount($("#lg-chg"),<LgChg />);
effect(()=>{$("#lg-chg").classList.toggle("hidden",!lgChanged.value.length)});
$("#lg-card").addEventListener("toggle",()=>{const o=lgOpen();$("#lg-closed").classList.toggle("hidden",o);clearInterval(lgT);lgT=0;
 if(!o)return;lgState();lgLevels();lgPoll();lgT=setInterval(lgPoll,2000)});
$("#lg-pause").onclick=()=>{lgPause=!lgPause;$("#lg-pause").textContent=lgPause?"Resume":"Pause";if(!lgPause){lgAdd(lgWait);lgWait=[]}lgState()};
$("#lg-copy").onclick=async()=>{const v=$("#lg-lines"),t=[...v.children].map(d=>d.textContent).join("\n"),n=v.childElementCount;
 try{await navigator.clipboard.writeText(t)}catch(x){const a=document.createElement("textarea");a.value=t;document.body.append(a);a.select();document.execCommand("copy");a.remove()}
 const m=$("#lg-cp");m.textContent=`${n} line${n===1?"":"s"} copied.`;clearTimeout(lgCpT);lgCpT=setTimeout(()=>{m.textContent=""},4000)};
$("#lg-set").onclick=()=>lgSet({tag:$("#lg-tag").value,level:$("#lg-lvl").value});
$("#lg-chg").onclick=e=>{const t=e.target.dataset.lr;if(t===undefined)return;lgSet(t?{tag:t,level:lgBuild.peek()}:{reset:true})};
}
