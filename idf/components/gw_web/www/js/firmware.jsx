// Issue #311: the Firmware card (#215): the state of the slots, the download and the upload,
// and the pre-flight check refusal (#192). #334: the answer of GET /api/firmware (fwW), the upload
// (fwUp) and the refusal (fwRef) are signals. Components mounted once draw the parts with markup,
// and an effect (fwSync) sets the static elements of the card. #387: the dialogs (ask() of
// dialog.jsx) take their content as nodes.
import { effect, signal } from "@preact/signals";
import { $, api } from "./core.js";
import { mount } from "./ui.jsx";
import { ask } from "./dialog.jsx";
import { ccReveal } from "./cards.js";
import { show } from "./form.js";
import { poll, stat } from "./status.jsx";

/* #215: the Firmware card. fwW: the last GET /api/firmware; fwUp: the upload of this page in
   progress (XMLHttpRequest gives its progress); fwRef: the box of a refusal of the pre-flight check
   ({what, ver, why, act, go}); fwSrc: the source ("url", "file" or ""); fwFile: the chosen file;
   fwPend: the last download that this page started (for the #192 box of a refusal). The mode and
   the cause of a rejected configuration come from the answer of GET /api/status (#209: safe mode
   also has the mode "recovery", but its configuration was not rejected: no panel and no offer to
   restore). */
export const fwW=signal(null),fwUp=signal(null);
const fwRef=signal(null);
let fwSrc="",fwFile=null,fwPend=null,fwFocus=null;
/* the card shows values only after an answer of GET /api/firmware (or during an upload of this page) */
const ready=()=>fwW.value||fwUp.value,fw=()=>fwW.value||{},sm=()=>(stat.value&&stat.value.safe_mode)||{};
/* recovery mode after a rejected configuration (not safe mode) */
const fwRec=()=>!!stat.value&&stat.value.mode==="recovery"&&!sm().active;
const FWTRIAL=60;   /* CONFIG_GW_FW_SELFCHECK_S */
const FWOS={empty:"empty",previous:"previous",new:"set to boot",rejected:"rejected",invalid:"invalid: its verification failed"};
const FWREF=/^pre-flight check: image (.+?) (?:refused|is unknown): (.*?)(?:; force installs it into recovery mode)?$/;
export const cap1=t=>t?t.charAt(0).toUpperCase()+t.slice(1):"";
const fwShort=h=>`${h.slice(0,8)}…${h.slice(-6)}`;
const fwDate=t=>t?`saved on ${new Date(t*1000).toISOString().slice(0,16).replace("T"," ")} UTC`:"saved at an unknown time";
/* the "Last update" of the summary: [value, line below, dot, class of the value] */
function fwLast(w){
 const up=fwUp.value;
 if(up)return ["uploading",`${up.total?Math.floor(up.sent*100/up.total):0} %, from this page`,"run",""];
 const st=w.state||"",i=st.indexOf(": "),head=i<0?st:st.slice(0,i),tail=i<0?"":cap1(st.slice(i+2));let m;
 switch(w.phase){
  case "downloading":return [head,`${w.progress} %`,"run",""];
  case "restarting":return [head,"","run",""];
  case "failed":return ["failed",w.sha256_file?"The SHA-256 does not agree.":((m=FWREF.exec(w.detail||"")))?`The pre-flight check refused ${m[1]}.`:tail,"bad","bad"];
  case "testing":return [head,w.trial_left_s?`${w.trial_left_s} s left`:"The confirmation is retried.","pz","warn"];
  case "installed":return [head,"Confirmed after the trial.","ok","ok"];
  case "rolled_back":return [head,tail,"bad","bad"];
  default:return [head||"idle",st==="idle"?"No update since the boot.":tail,"idle",""];
 }
}
const Prog = ({ pct, warn }) => <div class={warn ? "prog warn" : "prog"}><i style={`width:${pct}%`}></i></div>;
/* the panel of the state of the card, only when necessary (an upload, a download, a failed SHA-256,
   the trial, recovery mode) */
function Panel() {
 if(!ready())return null;
 const w=fw(),up=fwUp.value,rec=fwRec(),run=w.running||"this firmware",other=w.other||"the other slot";
 if(up){const pct=up.total?Math.floor(up.sent*100/up.total):0;
  return <div class="panel" role="status"><h3>{`Upload of ${up.name}: ${pct} %`}</h3><Prog pct={pct} /><div class="mut">{`${up.sent} of ${up.total} B. SHA-256 check: ${up.sha?"on":"off"}.`}</div><p class="mut">Keep this page open until the end. During the upload, the gateway does not answer the other requests of this page.</p></div>}
 if(w.phase==="downloading"){const v=(w.state||"").replace(/^downloading ?/,"")||"the image",pd=fwPend||{};let host="";try{host=pd.url?new URL(pd.url).host:""}catch(e){}
  return <div class="panel" role="status"><h3>{`Download of ${v}: ${w.progress} %`}</h3><Prog pct={w.progress} /><div class="mut">{`${w.bytes}${w.total?` of ${w.total}`:""} B${host?`, from ${host}`:""}.${pd.url?` SHA-256 check: ${pd.sha?"on":"off"}.`:""}`}</div><p class="mut">At the end, the gateway verifies the image and restarts into it. The MQTT hosts get the NDEATH. You can close this page.</p></div>}
 if(w.phase==="failed"&&w.sha256_file)
  return <div class="panel pb" role="alert"><h3 class="bad">The update failed: the SHA-256 of the file does not agree</h3><div class="hash">{`Expected: ${w.sha256_expected}`}</div><div class="hash">{`File:\u00a0\u00a0\u00a0\u00a0 ${w.sha256_file}`}</div><p>{`The gateway did not install the image. ${run} continues to run. Examine the URL (or the file) and the SHA-256. Then try again.`}</p></div>;
 if(w.trial){const left=w.trial_left_s||0,pct=Math.max(0,Math.min(100,Math.round((FWTRIAL-left)*100/FWTRIAL)));
  return <div class="panel pw" role="status"><h3>{`${run} runs on trial${left?`: ${left} s left`:""}`}</h3><Prog pct={pct} warn /><p>{`The gateway examines itself. When it is in ${w.expected_mode||"normal"} mode for ${FWTRIAL} s, it confirms ${run}. No action is necessary.`}</p><p class="mut">{`If a reset occurs during the trial, ${other} runs again. Until the end of the trial, the gateway refuses a new update, a configuration save and the restart into ${other}.`}</p></div>}
 if(rec)
  return <div class="panel pb" role="alert"><h3 class="bad">Recovery mode: the configuration was rejected</h3>{(stat.value.config||{}).error&&<p>{stat.value.config.error}</p>}<p>The gateway does not poll and does not connect to MQTT.</p><p class="mut">{`Change the configuration in the Configuration tab.${w.cfg_prev_restore?" Or restore the configuration from before the update (below).":""}`}</p></div>;
 return null;
}
/* the slot of the running image, recovery mode and safe mode */
function RunS() {
 if(!ready())return null;
 const w=fw(),c=sm().cause;
 return <>{`in ${w.slot||"?"}`}{fwRec()&&<> · <span class="bad">recovery mode</span></>}{w.safe_mode&&<> · <span class="bad">{`safe mode: ${c==="request"?"on request":`${w.boot_count} crash resets in a row`}`}</span></>}</>;
}
function Last() { if(!ready())return null; const [lv,,ld]=fwLast(fw()); return <><span class={`dot ${ld}`}></span>{lv}</>; }
/* the static elements of the card (an effect: they follow fwW, fwUp and the answer of the poll) */
function fwSync(){
 $("#fw-ref").classList.toggle("hidden",!fwRef.value);
 if(!ready())return;
 const w=fw(),up=fwUp.value,dl=!up&&(w.phase==="downloading"||w.phase==="restarting"),rec=fwRec();
 const other=w.other||"the other slot";
 $("#fw-run").textContent=w.running||"…";
 const [,ls,,lc]=fwLast(w);
 $("#fw-last").className="v "+lc;$("#fw-last-s").textContent=ls;
 const empty=w.other_state==="empty"||!w.other_state;
 $("#fw-oth").className="v"+(empty?" mut":"");$("#fw-oth").textContent=empty?"empty":other;
 $("#fw-oth-s").textContent=`${w.other_slot||""}${empty?"":` · ${FWOS[w.other_state]||w.other_state}`}${w.other_why?`: ${w.other_why}`:""}`;
 $("#fw-mq").textContent=w.mqtt?"On":"Off";
 const pc=w.cfg_prev&&w.cfg_prev.version;$("#fw-pcfg").classList.toggle("hidden",!pc);
 if(pc)$("#fw-pcfg").textContent=`Configuration from before the update: ${w.cfg_prev.version}, ${fwDate(w.cfg_prev.saved)}.`;
 /* the install area: locked during a transfer and during the trial */
 const lock=up||dl?"A transfer is in progress. A new update is possible after its end.":w.trial?`Possible after the trial${w.trial_left_s?` (${w.trial_left_s} s)`:""}.`:"";
 $("#fw-lock").textContent=lock;$("#fw-lock").classList.toggle("hidden",!lock);$("#fw-inst").classList.toggle("locked",!!lock);
 /* #376: the focus in the install area goes to the lock text while the area is inert, and back to
    its control (or Install) at the end: a keyboard user keeps the place */
 const inst=$("#fw-inst"),lk=$("#fw-lock"),was=inst.inert,a=document.activeElement;
 /* only a focus in the area: the page moves it, and gives it back at the end */
 if(lock&&!was&&inst.contains(a)){fwFocus=a;lk.focus()}
 inst.inert=!!lock;
 if(!lock&&was){if(fwFocus&&(a===lk||a===document.body)){const t=fwFocus.isConnected&&!fwFocus.disabled?fwFocus:$("#fw-go");if(!t.disabled)t.focus()}fwFocus=null}
 /* the actions with a restart */
 const zo=!empty,zp=!!w.cfg_prev_restore&&rec;
 $("#fw-zone").classList.toggle("hidden",!(zo||zp));$("#fw-z-other").classList.toggle("hidden",!zo);$("#fw-z-prev").classList.toggle("hidden",!zp);
 /* #376: aria-disabled, not disabled: the button keeps the focus when the restart starts */
 const ob=$("#fw-other");ob.textContent=`Restart into ${other}`;if(w.can_boot_other)ob.removeAttribute("aria-disabled");else ob.setAttribute("aria-disabled","true");
 $("#fw-other-p").textContent=w.trial?`Possible after the trial. Then you can go back to ${other} in ${w.other_slot}.`:w.other_state==="invalid"?`${other} in ${w.other_slot} cannot start: its verification failed.`:`Go back to ${other} in ${w.other_slot}. The gateway does a pre-flight check, then restarts into ${other} on trial. A reset during the trial goes back to the running image.`;
 if(zp)$("#fw-prev-p").textContent=`The configuration of ${w.cfg_prev.version} (${fwDate(w.cfg_prev.saved)}) replaces the stored configuration. Then the gateway restarts.`;
}
// #192: a refusal of the pre-flight check ("pre-flight check: image <version> refused: <reason>; <reason>;
// force installs it into recovery mode", gw_fw.c check_image; "; " is only between the reasons) as a box
// with each reason; its button calls go(version, reason) (#215: a confirmation, then the request again
// with force). The same box for an upload, a download and the other slot. False for another error.
function fwref(e,what,act,go){const m=FWREF.exec(e||"");
 fwRef.value=m?{what,ver:m[1],why:m[2],act,go}:null;if(!m)return false;
 fwmsg("");return true}
function Refused() {
 if(!fwRef.value)return null;
 const { what, ver, why, act, go }=fwRef.value;
 return <><h3>{`The pre-flight check refused ${what} (${ver})`}</h3><ul>{why.split("; ").map((x)=><li>{cap1(x)}</li>)}</ul><p>{`You can ${act==="Install into recovery mode"?"install the image":"start the image"} in recovery mode. In recovery mode the gateway does not poll and does not connect to MQTT: only the network and this page operate. Then change or restore the configuration.`}</p>{/NVS/.test(why)&&<p class="warn"><b>Caution:</b> Do not install this image unless you accept the loss of the secrets. The image cannot read the NVS of this firmware, and it can erase it.</p>}<div class="row"><button class="danger" id="fw-rgo" onClick={()=>go(ver,why)}>{act}</button><button id="fw-rno" onClick={()=>fwref()}>Cancel</button></div></>;
}
/* #193: the confirmation of a forced install (into recovery mode) */
async function fwForce(title,action,what,ver,er,go,tg=$("#fw-go")){
 if(!await ask({title,action,danger:true,fact:`${what} · the pre-flight check refused it`,body:<><p>The gateway installs the image although the pre-flight check refused it. The image then must only reach recovery mode: no polling and no MQTT.</p>{/NVS/.test(er)&&<p class="warnline"><b>Caution:</b>{` Do not continue unless you accept the loss of the secrets. ${ver} cannot read the NVS of this firmware, and it can erase it.`}</p>}</>}))return;
 /* #376: the box goes; the focus on its button goes to @p tg, the button of the action (Install, or
    Restart into the other slot) */
 if($("#fw-ref").contains(document.activeElement)&&!tg.disabled)tg.focus();
 fwref();go()}
const fwmsg=(t,c)=>{const m=$("#fw-msg");m.textContent=t;m.className=c||"mut"};
/* the SHA-256 field: its error below it (#191), in place of the hint */
function fwShaErr(t){const e=$("#fw-sha"),x=$("#fw-sha-e");e.classList.toggle("err",!!t);x.textContent=t||"";x.classList.toggle("hidden",!t);$("#fw-sha-h").classList.toggle("hidden",!!t);
 if(t)e.setAttribute("aria-invalid","true");else e.removeAttribute("aria-invalid");e.setAttribute("aria-describedby",t?"fw-sha-e":"fw-sha-h")}
/* "" (no check), the SHA-256 in small letters, or null (an error at the field). Capital letters
   change to small letters; a space is an error. */
function fwShaRead(){const e=$("#fw-sha"),v=e.value.toLowerCase();e.value=v;fwShaErr("");
 if(v===""||/^[0-9a-f]{64}$/.test(v))return v;
 fwShaErr(`Give 64 hexadecimal characters (0-9, a-f), or keep the field empty. ${v.length!==64?`This value has ${v.length}.`:"This value has other characters."}`);return null}
function fwGoUpd(){const b=$("#fw-go"),f=fwSrc==="file";
 b.textContent=fwSrc==="url"?"Download and install":f?"Upload and install":"Install";b.disabled=!fwSrc||f&&!fwFile;
 if(!fwSrc||f&&!fwFile)fwmsg(fwSrc?"Choose a file first.":"Choose a source first.")}
function fwSrcSet(v){fwSrc=v;document.querySelectorAll("#fw-card [data-src]").forEach(b=>b.setAttribute("aria-checked",String(b.dataset.src===v)));
 $("#fw-s0").classList.toggle("hidden",!!v);$("#fw-s1").classList.toggle("hidden",v!=="url");$("#fw-s2").classList.toggle("hidden",v!=="file");fwmsg("");fwGoUpd()}
async function fwDownload(u,sha,force){const b={url:u};if(sha)b.sha256=sha;if(force)b.force=true;
 const r=await api("POST","/api/firmware",JSON.stringify(b)),er=(r.json||{}).error||"";
 if(r.status===202){fwPend={url:u,sha};fwmsg("Download started: the gateway restarts at the end.","ok");poll(true)}
 else if(er.startsWith('"sha256"')){fwShaErr(cap1(er.replace(/^"sha256": /,"")));fwmsg("Not started: correct the SHA-256.","bad")}
 else fwmsg(`Not started (${r.status}): ${er}`,"bad")}
/* #215: the upload with XMLHttpRequest, because fetch gives no progress of an upload */
function fwUpload(f,sha,force){fwref();fwShaErr("");fwmsg("");fwUp.value={name:f.name,sent:0,total:f.size,sha:!!sha};
 const x=new XMLHttpRequest();x.open("POST","/api/firmware"+(force?"?force=1":""));
 x.setRequestHeader("Content-Type","application/octet-stream");x.setRequestHeader("X-Requested-With","gateway");if(sha)x.setRequestHeader("X-Image-SHA256",sha);
 x.upload.onprogress=e=>{const u=fwUp.peek();if(!u)return;fwUp.value={...u,sent:e.loaded,total:e.lengthComputable?e.total:u.total}};
 x.onerror=x.ontimeout=async()=>{fwUp.value=null;const w=(await api("GET","/api/firmware")).json;fwmsg("Upload interrupted"+(w&&w.detail?`: ${w.detail}`:"."),"bad");poll(true)};
 x.onload=()=>{fwUp.value=null;let j={};try{j=JSON.parse(x.responseText)||{}}catch(e){}const er=j.error||"";
  if(x.status===200)fwmsg("Image installed: restarting into the new version.","ok");
  else if(x.status===422)fwShaErr("The file has another SHA-256. Examine the file (or the URL) and the SHA-256.");
  else if(!(x.status===409&&fwref(er,f.name,"Install into recovery mode",(v,r)=>fwForce(`Install ${v} into recovery mode?`,"Install into recovery mode",f.name,v,r,()=>fwUpload(f,sha,true)))))fwmsg(`Refused (${x.status}): ${er}`,"bad");
  poll(true)};
 x.send(f)}
async function fwother(force){const r=await api("POST","/api/firmware/other"+(force?"?force=1":"")),er=(r.json||{}).error||"";
 if(r.status===202)fwmsg("Restarting into the other slot…","ok");else if(!(r.status===409&&fwref(er,"the image of the other slot","Restart into recovery mode",(v,x)=>fwForce(`Restart into ${v} in recovery mode?`,"Restart into recovery mode",`${v} in ${(fwW.peek()||{}).other_slot||"the other slot"}`,v,x,()=>fwother(true),$("#fw-other")))))fwmsg(`Not restarted (${r.status}): ${er}`,"bad")}
/* the poll (status.jsx): a new answer of GET /api/firmware. #192: a download of this page that the
   pre-flight check refused gets the box, with a button that sends it again with force */
export function setFwW(w){fwW.value=w;
 if(fwPend&&w.phase==="failed"&&FWREF.test(w.detail||"")){const d=fwPend;fwPend=null;
  fwref(w.detail,d.url.split("/").pop()||d.url,"Install into recovery mode",(v,er)=>fwForce(`Install ${v} into recovery mode?`,"Install into recovery mode",d.url,v,er,()=>fwDownload(d.url,d.sha,true)))}
 else if(fwPend&&w.phase!=="downloading"&&w.phase!=="restarting")fwPend=null}

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
mount($("#fw-run-s"),<RunS />);mount($("#fw-last"),<Last />);mount($("#fw-panel"),<Panel />);mount($("#fw-ref"),<Refused />);
effect(fwSync);
/* #376: a focus that the user moves away from the visible lock text is not given back at the end of
   the transfer (fwSync hides the text first, then the focus goes: that is not a move of the user) */
$("#fw-lock").addEventListener("focusout",()=>{if(!$("#fw-lock").classList.contains("hidden"))fwFocus=null});
document.querySelectorAll("#fw-card [data-src]").forEach(b=>{b.onclick=()=>{fwSrcSet(b.dataset.src);(b.dataset.src==="url"?$("#fw-url"):$("#fw-fpick")).focus()};
 b.onkeydown=e=>{if(e.key.startsWith("Arrow")){e.preventDefault();const o=$(`#fw-card [data-src="${b.dataset.src==="url"?"file":"url"}"]`);fwSrcSet(o.dataset.src);o.focus()}}});
$("#fw-fpick").onclick=()=>$("#fw-file").click();
/* #215: the choice of a file does not start the upload */
$("#fw-file").onchange=e=>{const f=e.target.files[0];e.target.value="";if(!f)return;fwFile=f;fwref();
 $("#fw-fname").textContent=f.name;$("#fw-fsize").textContent=`${f.size} B`;$("#fw-fpick").textContent="Choose another file";fwmsg("");fwGoUpd()};
$("#fw-sha").oninput=()=>{if($("#fw-sha").classList.contains("err"))fwShaErr("")};
$("#fw-mq-go").onclick=e=>{e.preventDefault();show("config");const c=$("#c-ota");if(c){ccReveal(c.firstElementChild);c.scrollIntoView({block:"start"})}};
$("#fw-go").onclick=async()=>{fwref();const sha=fwShaRead();
 if(sha===null){fwmsg("Not started: correct the SHA-256.","bad");$("#fw-sha").focus();return}
 const w=fwW.peek()||{},slot=w.other_slot||"the other slot",run=w.running||"this firmware",
  trial=<p class="mut">{`The new image runs on trial for ${FWTRIAL}\u00a0s. If the trial fails, the gateway goes back to ${run}.`}</p>;
 if(fwSrc==="url"){const u=$("#fw-url").value.trim();
  if(!u){fwmsg("Not started: give the URL of the image.","bad");$("#fw-url").focus();return}
  if(await ask({title:"Download and install the image?",action:"Download and install",fact:`${u} · ${sha?`SHA-256 ${fwShort(sha)}`:"SHA-256 check: off"}`,
   body:<><p>{`The gateway downloads the image into ${slot} and verifies it. Then it restarts into the image. The MQTT hosts get the NDEATH.`}</p>{trial}</>}))fwDownload(u,sha,false)}
 else if(fwSrc==="file"&&fwFile){const f=fwFile;
  if(await ask({title:`Install ${f.name}?`,action:"Upload and install",fact:`${f.size} B · SHA-256 check: ${sha?"on":"off"}`,
   body:<><p>{`This page uploads the image into ${slot}. The gateway verifies it, then restarts into it. The MQTT hosts get the NDEATH.`}</p>{trial}</>}))fwUpload(f,sha,false)}};
// issue #146: in recovery mode, the configuration from before the update replaces the stored one
$("#fw-prev").onclick=async()=>{const c=(fwW.peek()||{}).cfg_prev||{};if(!await ask({title:"Restore the configuration from before the update?",action:"Restore and restart",danger:true,fact:`${c.version||""} · ${fwDate(c.saved)}`,body:<p>The configuration from before the update replaces the stored configuration. Then the gateway restarts.</p>}))return;const r=await api("POST","/api/config?restore_prev=1");fwmsg(r.status===200?"Configuration restored: restarting…":`Not restored (${r.status}): ${(r.json||{}).error||""}`,r.status===200?"ok":"bad")};
$("#fw-other").onclick=async()=>{const w=fwW.peek()||{},v=w.other||"the other slot";if(!w.can_boot_other)return;fwref();if(await ask({title:`Restart into ${v}?`,action:`Restart into ${v}`,danger:true,fact:`${v} in ${w.other_slot||""} · ${FWOS[w.other_state]||w.other_state||""}`,body:<p>{`The image of the other slot runs on trial. A reset during the trial goes back to ${w.running||"this firmware"}. The MQTT hosts get the NDEATH.`}</p>}))fwother(false)};
}
