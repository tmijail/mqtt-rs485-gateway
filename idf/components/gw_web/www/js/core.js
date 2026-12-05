// Issue #311: the shared state of the page (cfg, tab), the value lists of gw_config.c and
// the REST client. This module imports nothing: tags.js reads its lists at evaluation time.
// The other modules change cfg and tab with setCfg and setTab.
export const $=s=>document.querySelector(s);
/* #376: a button whose request or action runs: aria-disabled and aria-busy, not disabled, so that it
   keeps the focus; its handler ignores a click while busy (isBusy) */
export function setBusy(el,on){for(const a of ["aria-disabled","aria-busy"])if(on)el.setAttribute(a,"true");else el.removeAttribute(a)}
export const isBusy=el=>el.getAttribute("aria-busy")==="true";
export let cfg=null,tab="status";
/* #167: the full value sets of gw_config.c (k_parity_names, k_area_names, k_type_names,
   k_word_names, k_naming_names); the host test check_web_lists compares them */
export const PAR=["none","even","odd"];
export const AREA=["coil","discrete","holding","input"];
export const TYPE=["bool","uint16","int16","uint32","int32","float32","uint64","int64","float64","string","bytes"];
export const WO=["big","little","ABCD","CDAB","BADC","DCBA"];
export const NAMING=["sparkplug","umh"];
export const PROTO=["3.1.1","5"];
export const ROLE=["backup","primary"];
export const LEVEL=["error","warning","info","debug"];
/* #193: the page of the documentation site that tells how to turn on the web interface again */
export const WEBOFF="https://mijail.ar/mqtt-rs485-gateway/how-to/recover-the-gateway/#the-web-interface-is-off";
/* A read (GET) that gets no full answer in API_MS ends with status 0: a half-open connection must not
   stop the poll of the Status tab (it starts a new poll only after the answer, q2 of #310). A write
   has no time limit: a save of a large configuration can take longer, and its answer counts. @p limit:
   a short write with the same limit (#400: a button that is busy until the answer must not stay busy
   for good). AbortSignal.timeout (#321): the fake clock of Playwright (page.clock) also controls it */
const API_MS=30000;
export async function api(method,path,body,limit){
 const h={"X-Requested-With":"gateway"};if(body)h["Content-Type"]="application/json";
 const sig=method==="GET"||limit?AbortSignal.timeout(API_MS):undefined;
 let r;
 try{r=await fetch(path,{method,headers:h,body,cache:"no-store",signal:sig})}
 catch(e){return {status:0,json:{error:sig?.aborted?`no answer from the gateway in ${API_MS/1000} s`:`no answer from the gateway (${e.message})`}}}
 let j=null;try{j=await r.json()}catch(e){}
 return {status:r.status,json:j};
}
export function msg(t,cls){const m=$("#msg");m.textContent=t;m.className=cls||"mut"}
/* the other modules change these values with a setter: a module cannot assign an imported binding */
export function setCfg(v){cfg=v}
export function setTab(v){tab=v}
