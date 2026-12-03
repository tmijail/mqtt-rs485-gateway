// Issue #311: the PEM files of the gateway (#221) and the card Certificates (#205).
import { $, api, cfg, setCfg, tab } from "./core.js";
import { esc, set } from "./fields.js";
import { HELP } from "./helptext.js";
import { ask, RST } from "./dialog.js";
import { ccSum, plur } from "./cards.js";
import { FILES, FINFO, loadFiles, renderTls } from "./network.js";
import { readForms } from "./form.js";
import { upd191 } from "./save.js";

/* #221: "Load a file…" of a file field: the PEM file goes to the gateway (PUT /api/files).
   Decision of the product owner (option A): after the load, that field selects the new file; the
   bar shows the change, and the TLS connection changes only after Save and restart. A file of
   the other kind (a key for a certificate field) is loaded, but the field does not select it.
   The JSON tab keeps its text: only the key of the field changes in it. A file with the same
   name is refused here (409): the card Certificates replaces it. */
let tlsTo=null;
/* #205 #221: each PUT of PEM text (the file fields, the card Certificates): {status, json} */
async function pemPut(path,text){let r,j=null;
 try{r=await fetch(path,{method:"PUT",headers:{"Content-Type":"application/x-pem-file","X-Requested-With":"gateway"},body:text,cache:"no-store"})}
 catch(x){return {status:0,json:{error:`no answer from the gateway (${x.message})`}}}
 try{j=await r.json()}catch(x){}return {status:r.status,json:j}}
export let WCERT=null;
export async function loadCert(){const r=await api("GET","/api/web/certificate");WCERT=r.status===200&&r.json?r.json:null}
const USEDBY={"mqtt.tls.ca_file":"MQTT · CA file","mqtt.tls.cert_file":"MQTT · Client certificate","mqtt.tls.key_file":"MQTT · Client key","ota.ca_file":"Firmware updates · CA file"};
const days=d=>Math.floor((Date.parse(d+"T00:00:00Z")-Date.now())/864e5),kib=n=>`${(n/1024).toFixed(1)} KB`;
const cn=s=>{const m=/(?:^|,\s*)CN=([^,]*)/.exec(s||"");return m?`CN=${m[1]}`:s||""};
const WCSRC={"first-boot":"Self-signed by the gateway (first boot)","new":"Self-signed by the gateway (made on request)","loaded":"Loaded: plant CA","self-signed":"Self-signed"};
const wcShort=c=>c.source==="loaded"?"from the plant CA":"self-signed";
function wcUntil(d){const n=days(d);return esc(d)+(n<0?' <span class="bad">(expired)</span>':n<90?` <span class="warn">(in ${n} days)</span>`:n<3650?` <span class="mut">(in ${n} days)</span>`:"")}
/* the names of a certificate (its SANs, else its CN), and the address of this page in them */
function wcNames(c){const n=(c.sans||"").split(",").map(x=>x.replace(/^(DNS|IP):/,"").trim().toLowerCase()).filter(x=>x);
 if(!n.length){const m=/(?:^|,\s*)CN=([^,]*)/.exec(c.subject||"");if(m)n.push(m[1].toLowerCase())}return n}
const pageHost=()=>location.hostname.replace(/^\[|\]$/g,"").toLowerCase();
function wcNamesPage(c){const h=pageHost();return wcNames(c).some(n=>n===h||n.startsWith("*.")&&h.endsWith(n.slice(1))&&h.split(".").length===n.split(".").length)}
function wcmsg(t,c){const m=$("#wc-msg");if(m){m.textContent=t;m.className=c||"mut"}}
export function renderCerts(){const e=$("#wc");if(!e)return;const w=WCERT,c=w&&w.current,p=w&&w.pending,h=w?w.hostname:"",ph=pageHost();let x="";
 if(!w)x='<p class="mut">The gateway did not send its certificate.</p>';
 else{
  if(!w.https)x+='<p class="lwarn" style="margin:0 0 10px">HTTPS is off (card Web interface). The web server does not use this certificate now.</p>';
  if(c&&!c.hostname_in_sans)x+=`<div class="wbox" role="status"><b>The SANs do not contain the hostname ${esc(h)}.</b> The browser gives a name warning at https://${esc(h)}.local/. Make a new self-signed certificate, or load a certificate with ${esc(h)}.local in the SANs.</div>`;
  const same=ph===h.toLowerCase()||ph===`${h}.local`.toLowerCase();
  if(c&&w.https&&location.protocol==="https:"&&!wcNamesPage(c)&&!(same&&!c.hostname_in_sans))
   x+=`<div class="wbox" role="status"><b>The certificate does not name the address of this page, ${esc(ph)}.</b> The browser gives a name warning for this address. Open the page with a name in the SANs, or load a certificate with ${esc(ph)} in the SANs.</div>`;
  if(p)x+=`<div class="pend" role="status"><div><b>A new certificate waits for the restart.</b><br>${esc(cn(p.subject))} · ${p.self_signed?"self-signed":`issuer ${esc(cn(p.issuer))}`} · until ${esc(p.not_after)}<br><span class="mut">Until the restart, this page uses the certificate below.</span></div><button type="button" id="wc-rst">Restart now</button><button type="button" id="wc-dis">Discard</button></div>`;
  if(c)x+=`<dl class="kv"><dt>Source</dt><dd>${esc(WCSRC[c.source]||c.source)}</dd><dt>Subject</dt><dd class="mono">${esc(c.subject)}</dd>${c.self_signed?"":`<dt>Issuer</dt><dd class="mono">${esc(c.issuer)}</dd>`}<dt>SANs</dt><dd class="mono">${esc((c.sans||"none").replace(/,/g,", "))}</dd><dt>Valid until</dt><dd>${wcUntil(c.not_after)}</dd><dt>SHA-256</dt><dd class="mono">${esc(c.sha256)}</dd></dl>`;
  else x+='<p class="mut">No certificate yet. The gateway makes one at the next boot with HTTPS on.</p>';
 }
 e.innerHTML=x+'<div class="row"><button type="button" id="wc-load">Load a certificate…</button><button type="button" id="wc-new">Make a new self-signed certificate</button></div><div id="wc-msg" class="mut" aria-live="polite"></div>'}
function pfKind(f){if(f.kind==="key")return `Private key, ${esc(f.key_type)}`;if(f.kind!=="certificates")return '<span class="bad">Not PEM</span>';
 const ca=(f.certs||[]).length&&(f.certs||[]).every(c=>c.ca);return f.count>1?`${f.count} ${ca?"CA certificates":"certificates"}`:ca?"CA certificate":"Certificate"}
function pfAgrees(f){const a=f.agrees_with||[];return a.length?`Agrees with ${esc(a.join(", "))}`:"Agrees with no certificate file"}
function pfDate(d){const n=days(d);return n<0?`<span class="bad">${esc(d)} (expired)</span>`:n<90?`<span class="warn">${esc(d)} (in ${n} days)</span>`:esc(d)}
const pfUsed=(f,sep)=>(f.used_by||[]).map(k=>esc(USEDBY[k]||k)).join(sep);
export function renderFiles(){const e=$("#pf");if(!e)return;const fs=FILES,i=FINFO||{},known=i.config_known!==false;let x="";
 const rp=f=>`<button type="button" data-pfrep="${esc(f.name)}">Replace</button>`,
  rm=f=>`<button type="button" class="danger" data-pfrm="${esc(f.name)}"${(f.used_by||[]).length||!known?' disabled aria-describedby="pf-note"':""}>Remove</button>`;
 if(!fs)x='<p class="mut">The gateway did not send the list of the files.</p>';
 else if(!fs.length)x='<p class="mut">There are no PEM files in the gateway.</p>';
 else{
  x=`<div class="tbox pf-t"><table><colgroup><col><col><col><col><col><col></colgroup><tr><th>File</th><th>Content</th><th>Subject</th><th>Valid until</th><th>Used by</th><th></th></tr>`+
   fs.map(f=>`<tr><td class="mono">${esc(f.name)}</td><td>${pfKind(f)}</td><td class="mono">${f.kind==="key"?`<span class="mut">${pfAgrees(f)}</span>`:(f.certs||[]).map(c=>esc(c.subject)).join("<br>")}</td>`+
    `<td>${f.kind==="certificates"?(f.certs||[]).map(c=>pfDate(c.not_after)).join("<br>"):'<span class="mut">—</span>'}</td><td>${pfUsed(f,"<br>")||'<span class="mut">Not used</span>'}</td><td class="act">${rp(f)} ${rm(f)}</td></tr>`).join("")+"</table></div>"+
   '<div class="pf-l">'+fs.map(f=>`<div class="fi"><div class="hd"><span class="fn">${esc(f.name)}</span><span class="mut">${pfUsed(f,", ")||"Not used"}</span></div><div>${pfKind(f)}</div>`+
    (f.kind==="certificates"?(f.certs||[]).map(c=>`<div class="mut">${esc(c.subject)} · until ${pfDate(c.not_after)}</div>`).join(""):f.kind==="key"?`<div class="mut">${pfAgrees(f)}</div>`:"")+
    `<div class="two">${rp(f)}${rm(f)}</div></div>`).join("")+"</div>";
 }
 x+=`<p class="hint" id="pf-note" style="margin:6px 0 10px">You cannot remove a file that the saved configuration uses. Select another file in the card MQTT or Firmware updates, save, and then remove it. The gateway never sends a private key back to the browser.${known?"":" The gateway cannot read the saved configuration, so it removes no file."}</p>`+
  `<div class="row"><button type="button" id="pf-load"${fs&&i.max_files&&i.count>=i.max_files?" disabled":""}>Load a file…</button><span class="mut">${fs?`${plur(i.count||fs.length,"file")} · ${kib(i.total_bytes||0)}`:""}</span>${i.max_files?`<span class="hint">Up to ${i.max_files} files, ${Math.round(i.max_file_bytes/1024)} KB each.</span>`:""}</div><div id="pf-msg" class="mut" aria-live="polite"></div>`;
 e.innerHTML=x}
function pfmsg(t,c){const m=$("#pf-msg");if(m){m.textContent=t;m.className=c||"mut"}}
/* the dialog of a load (#193: a sheet on a phone): o.setup(body, ok) wires the fields, o.go() does
   the load and gives true to close the dialog; Cancel gives false */
function certDlg(o){const d=$("#dlg"),ok=$("#dlg-ok"),no=$("#dlg-no");
 $("#dlg-t").textContent=o.title;$("#dlg-b").innerHTML=(o.fact?`<p class="fact">${o.fact}</p>`:"")+o.html;$("#dlg-w").classList.add("hidden");
 ok.textContent=o.action;ok.className="pri";ok.disabled=true;
 return new Promise(res=>{const end=v=>{d.onclose=null;if(d.open)d.close();res(v)};
  ok.onclick=async()=>{ok.disabled=true;if(await o.go())end(true);else ok.disabled=false};
  no.onclick=()=>end(false);d.onclose=()=>{if(!d.open)end(false)};d.showModal();o.setup($("#dlg-b"),ok);no.focus()})}
/* a file picker of a dialog: the button, the name and the size of the chosen file */
const pickHtml=(id,lbl,none)=>`<div class="dfld"><span id="pl-${id}">${lbl}</span><div class="pick"><button type="button" data-pick="${id}" aria-describedby="pl-${id}">Choose a file</button><span class="mono" id="pn-${id}">${esc(none||"No file")}</span><span class="mut" id="ps-${id}"></span></div><input type="file" class="hidden" id="pi-${id}" accept=".pem,.crt,.cer,.key,application/x-pem-file"></div>`;
function pickWire(b,ids,changed){const got={};ids.forEach(id=>{const i=b.querySelector(`#pi-${id}`);
  b.querySelector(`[data-pick="${id}"]`).onclick=()=>i.click();
  i.onchange=async()=>{const f=i.files[0];if(!f)return;got[id]={name:f.name,size:f.size,text:f.size<=65536?await f.text():""};
   b.querySelector(`#pn-${id}`).textContent=f.name;b.querySelector(`#ps-${id}`).textContent=`· ${kib(f.size)}`;changed(got,id)}});return got}
const notPem=n=>`<div class="exam bad" role="alert"><b class="bad">Not loaded: the file is not PEM.</b><p>A PEM file is text that starts with <code>-----BEGIN</code>. To convert a DER file, use for example:</p><p><code>openssl x509 -inform der -in ${esc(n)} -out ${esc(n.replace(/\.[^.]*$/,""))}.pem</code></p></div>`;
const examBad=(t,p)=>`<div class="exam bad" role="alert"><b class="bad">Not loaded: ${esc(t)}</b>${p?`<p>${esc(p.charAt(0).toUpperCase()+p.slice(1))}</p>`:""}</div>`;
/* the text of one file of a load: what the gateway found in it */
function pfLine(f){if(f.kind==="key")return `${pfKind(f)}${f.agrees?" · agrees with the certificate":""}`;
 const c=(f.certs||[])[0]||{};return `${pfKind(f)} · ${esc(cn(c.subject))} · until ${esc(c.not_after||"?")}${f.count>1?` (and ${f.count-1} more)`:""}`}
const nameOk=n=>/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,31}$/.test(n)&&!/\.(json|tmp)$/.test(n)&&!n.startsWith("config.json");
/* Load (f null) or Replace (f: the file of the list) of the PEM files */
async function pfDialog(f){const fs=FILES||[],max=(FINFO&&FINFO.max_file_bytes)||16384;
 const ckey=fs.find(x=>(x.used_by||[]).includes("mqtt.tls.key_file")),ccert=fs.find(x=>(x.used_by||[]).includes("mqtt.tls.cert_file"));
 /* a replaced certificate can come with its key: the configured key, else a key that agrees with it */
 const pkey=f&&f.kind==="certificates"?(ccert&&ccert.name===f.name&&ckey?ckey.name:(fs.find(x=>x.kind==="key"&&(x.agrees_with||[]).includes(f.name))||{}).name):null;
 const isKey=f&&f.kind==="key",c0=f&&(f.certs||[])[0];
 const fact=!f?"A CA file, or a client certificate with its key. PEM only.":`${pfUsed(f,", ")||"Not used"} · now ${f.kind==="key"?esc(f.key_type):`${esc(cn(c0&&c0.subject))} · until ${esc(c0?c0.not_after:"?")}`}`;
 const html=(isKey?pickHtml("f","Private key (PEM, not encrypted)"):pickHtml("f",f?"Certificate (PEM)":"File (PEM)"))+
  (!f?pickHtml("k","Private key (only with a client certificate)"):pkey?pickHtml("k","Private key (PEM, not encrypted)",`No file: keep ${pkey}`):"")+
  (!f?'<div class="dfld"><label for="pf-n">Name in the gateway</label><input id="pf-n" maxlength="32" autocapitalize="off" spellcheck="false"><span class="hint">1 to 32 characters: A-Z a-z 0-9 . _ -</span></div><div class="dfld hidden" id="pf-kf"><label for="pf-kn">Name of the key in the gateway</label><input id="pf-kn" maxlength="32" autocapitalize="off" spellcheck="false"></div>':"")+
  '<div id="pf-ex"></div>'+(f&&(f.used_by||[]).length?`<p class="mut" style="margin:10px 0 0" id="pf-names"></p>`:"");
 let req=null,seq=0;
 const title=k=>f?`Replace ${f.name}${k?` and ${pkey}`:""}`:"Load a file",act=k=>f?`Replace the file${k?"s":""}`:"Load the file";
 return certDlg({title:title(false),action:act(false),fact,html,
  setup:(b,ok)=>{const ex=b.querySelector("#pf-ex"),ni=b.querySelector("#pf-n"),ki=b.querySelector("#pf-kn"),nm=b.querySelector("#pf-names");
   const check=async()=>{const g=got,ff=g.f,kk=g.k,my=++seq;req=null;ok.disabled=true;ex.innerHTML="";
    $("#dlg-t").textContent=title(!!(f&&kk));ok.textContent=act(!!(f&&kk));
    if(nm)nm.textContent=`The name${kk?"s stay":" stays"} ${f.name}${kk?` and ${pkey}`:""}. The MQTT connection uses the new file${kk?"s":""} after the next restart.`;
    if(ki)b.querySelector("#pf-kf").classList.toggle("hidden",!kk);
    if(!ff)return;
    for(const x of [ff,kk].filter(x=>x)){if(x.size>max){ex.innerHTML=examBad(`${x.name} has ${x.size} bytes.`,`The maximum is ${max} bytes.`);return}
     if(!x.text.includes("-----BEGIN")){ex.innerHTML=notPem(x.name);return}}
    const n=f?f.name:ni.value.trim(),kn=kk?(f?pkey:ki.value.trim()):"";
    if(!nameOk(n)||(kk&&!nameOk(kn))){ex.innerHTML=examBad("the name is not correct.","Use 1 to 32 characters: A-Z a-z 0-9 . _ -. The name cannot start with a dot or end with .json.");return}
    const q=`/api/files?name=${encodeURIComponent(n)}${kk?`&key_name=${encodeURIComponent(kn)}`:""}${f?"&replace=1":""}`,text=kk?ff.text+(ff.text.endsWith("\n")?"":"\n")+kk.text:ff.text;
    ex.innerHTML=`<div class="exam mut">The gateway examines the file${kk?"s":""}…</div>`;
    const r=await pemPut(q+"&dry_run=1",text),j=r.json||{};if(my!==seq)return;
    if(r.status===200&&j.files){const fl=j.files.map((x,i)=>Object.assign({},x,{agrees:kk&&i===1}));
     ex.innerHTML=`<div class="exam" role="status"><b class="ok">The gateway examined the file${fl.length>1?"s":""}.</b>${fl.map(x=>`<p>${pfLine(x)}</p>`).join("")}${!f&&!fl.some(x=>x.replaced)?'<p class="mut">A new file. After the load, select it in the card MQTT or Firmware updates, and save.</p>':""}</div>`;
     req={q,text,n,kn};ok.disabled=false;return}
    const er=j.error||`no answer (${r.status})`;
    ex.innerHTML=r.status===409?examBad("a file with this name is in the gateway.","Give another name, or select Replace in the list of the files."):
     /does not agree/.test(er)?examBad("the key does not agree with the certificate.",er.replace(/^the key does not agree with the certificate:? ?/,"")):examBad(er)};
   const got=pickWire(b,["f","k"].filter(id=>b.querySelector(`#pi-${id}`)),(g,id)=>{if(id==="f"&&ni&&!ni.value)ni.value=g.f.name.slice(0,32);if(id==="k"&&ki&&!ki.value)ki.value=g.k.name.slice(0,32);check()});
   if(ni)ni.oninput=check;if(ki)ki.oninput=check;check()},
  go:async()=>{if(!req)return false;const r=await pemPut(req.q,req.text),j=r.json||{};
   if(r.status!==201){$("#pf-ex").innerHTML=examBad(j.error||`no answer (${r.status})`);return false}
   await loadFiles();renderFiles();if(tab==="config"){readForms();renderTls()}ccSum();
   const used=(j.files||[]).some(x=>(x.used_by||[]).length),names=[req.n,req.kn].filter(x=>x).join(" and ");
   pfmsg(f?`${names} replaced.${used?" MQTT uses the new file after the next restart (Save and restart, or Restart).":""}`:`${names} loaded. Select it in the card MQTT or Firmware updates, and save.`,"ok");return true}})}
async function pfRemove(n){const f=(FILES||[]).find(x=>x.name===n);if(!f)return;const c=(f.certs||[])[0];
 if(!await ask({title:`Remove ${n}?`,action:"Remove the file",danger:true,fact:`${pfKind(f)}${c?` · ${esc(cn(c.subject))} · ${days(c.not_after)<0?"expired":"until"} ${esc(c.not_after)}`:""} · not used`,
  html:"<p>The gateway deletes the file from its flash. You cannot get it back from the gateway.</p>"}))return;
 const r=await api("DELETE","/api/files/"+encodeURIComponent(n));
 await loadFiles();renderFiles();if(tab==="config"){readForms();renderTls()}ccSum();
 pfmsg(r.status===200?`${n} removed.`:`${n} is not removed (${r.status}): ${(r.json||{}).error||""}`,r.status===200?"ok":"bad")}
/* the load of the certificate of the plant: the certificate (with its chain) and its key, examined first */
function wcLoad(){const c=WCERT&&WCERT.current,h=WCERT?WCERT.hostname:"";let req=null,seq=0;
 return certDlg({title:"Load the HTTPS certificate of the plant",action:"Load the certificate",fact:c?`Now: ${wcShort(c)} · ${esc(cn(c.subject))} · until ${esc(c.not_after)}`:"",
  html:pickHtml("c","Certificate (PEM, with the chain)")+pickHtml("k","Private key (PEM, not encrypted)")+'<div id="wc-ex"></div><ul class="cl"><li><b>The new certificate applies after a restart.</b> Until then, this page uses the current certificate.</li><li>The gateway keeps the key in NVS with the secrets. It never sends the key back.</li><li>Your computer must trust the plant CA. If not, the browser gives a warning also for the new certificate.</li></ul>',
  setup:(b,ok)=>{const ex=b.querySelector("#wc-ex");
   pickWire(b,["c","k"],async g=>{const my=++seq;req=null;ok.disabled=true;ex.innerHTML="";if(!g.c||!g.k)return;
    const wmax=(WCERT&&WCERT.max_cert_bytes)||3999;
    for(const x of [g.c,g.k]){if(x.size>wmax){ex.innerHTML=examBad(`${x.name} has ${x.size} bytes.`,`The gateway keeps ${wmax} bytes at most for the certificate with its chain, and for the key.`);return}
     if(!x.text.includes("-----BEGIN")){ex.innerHTML=notPem(x.name);return}}
    const text=g.c.text+(g.c.text.endsWith("\n")?"":"\n")+g.k.text;ex.innerHTML='<div class="exam mut">The gateway examines the files…</div>';
    const r=await pemPut("/api/web/certificate?dry_run=1",text),j=r.json||{},e=j.certificate;if(my!==seq)return;
    if(r.status===200&&e){const page=wcNamesPage(e);
     ex.innerHTML=`<div class="exam" role="status"><b class="ok">The gateway examined the files.</b><p class="mono">${esc(e.subject)}</p><p>Issuer ${esc(cn(e.issuer))} · chain of ${e.chain} certificate${e.chain>1?"s":""} · until ${esc(e.not_after)}</p><p class="mono">${esc((e.sans||"no SANs").replace(/,/g,", "))}</p><p>The key agrees with the certificate.</p>`+
      (e.hostname_in_sans?"":`<p class="warn">The SANs do not contain the hostname ${esc(h)}.</p>`)+(page||location.protocol!=="https:"?"":`<p class="warn">The certificate does not name the address of this page, ${esc(pageHost())}.</p>`)+"</div>";
     req=text;ok.disabled=false;return}
    const er=j.error||`no answer (${r.status})`;
    ex.innerHTML=/does not agree/.test(er)?examBad("the key does not agree with the certificate.",`${g.k.name} is not the key of ${er.replace(/^the key does not agree with the certificate /,"")}. Choose the key that the plant CA sent with this certificate.`):examBad(er)})},
  go:async()=>{const r=await pemPut("/api/web/certificate",req),j=r.json||{};
   if(r.status!==201){$("#wc-ex").innerHTML=examBad(j.error||`no answer (${r.status})`);return false}
   await loadCert();renderCerts();ccSum();wcmsg("The certificate of the plant waits for the restart.","ok");return true}})}

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
$("#tab-config").addEventListener("click",e=>{const b=e.target.closest&&e.target.closest("button[data-load]");if(!b)return;
 tlsTo={p:b.dataset.load,kind:b.dataset.kind,lbl:b.dataset.lbl};$("#tls-file").click()});
$("#tls-file").onchange=async e=>{const f=e.target.files[0],to=tlsTo;e.target.value="";if(!f||!to)return;const m=$(to.p.startsWith("ota.")?"#ota-msg":"#tls-msg"),say=(t,c)=>{m.textContent=t;m.className=c};
 const max=(FINFO&&FINFO.max_file_bytes)||16384;
 if(f.size>max){say(`${f.name}: ${f.size} B. The maximum is ${max} B.`,"bad");return}
 say(`Loading ${f.name}…`,"mut");
 const r=await pemPut("/api/files?name="+encodeURIComponent(f.name),await f.text()),j=r.json;
 if(r.status!==201||!j||!j.file){say(r.status===409?`${f.name} is already in the gateway. Replace it in the card Certificates, or give the file another name.`:`${f.name} is not loaded (${r.status}): ${(j||{}).error||""}`,"bad");return}
 const fi=j.file,ok=fi.kind===to.kind;await loadFiles();renderFiles();
 if(tab==="config"){readForms();if(ok)set(cfg,to.p,fi.name);renderTls()}
 else if(ok&&tab==="json"){let c;try{c=JSON.parse($("#raw").value)}catch(x){say(`${fi.name} is in the gateway. The JSON is not valid: write "${fi.name}" into ${to.p} yourself.`,"warn");return}
  set(c,to.p,fi.name);setCfg(c);$("#raw").value=JSON.stringify(cfg,null,2)}
 else if(ok)set(cfg,to.p,fi.name);   /* the Status tab: cfg holds the forms (show) */
 if(!ok){say(`${fi.name} is in the gateway, but it is ${fi.kind==="key"?"a private key":"a certificate file"}. The field ${to.lbl} does not show it.`,"warn");return}
 say(`${fi.name} is in the gateway. The field ${to.lbl} shows it. Select Save and restart to use it.`,"ok");upd191()};
/* #205 #221: the card Certificates (approved prototype of #195, rows "#221 · Load, replace and
   remove the PEM files" and "#205 · HTTPS certificate of the web UI"). Each button changes the
   gateway at once, without Save and restart:
   - the HTTPS certificate of this page: GET /api/web/certificate (also the certificate that waits
     for the restart), PUT /api/web/certificate (the certificate of the plant with its key; a dry
     run first), POST /api/web/certificate/new, DELETE /api/web/certificate/pending (Discard).
     Decisions of the product owner: a warning when the SANs do not contain the hostname, and a
     warning when the certificate does not name the address of this page (warnings only);
   - the PEM files: GET /api/files, PUT /api/files (one file, or a certificate with its key; a dry
     run first; replace=1 keeps the name), DELETE /api/files/<name> (409 when the saved
     configuration uses the file). Decision of the product owner: no Restart button in the
     replace dialog; the dialog says that MQTT uses the new file after the next restart. */
Object.assign(HELP,{
 wcert:"At the first boot, the gateway makes a self-signed certificate (EC P-256, valid until 2099). The console shows its SHA-256 fingerprint at each boot.\nLoad a certificate of the plant CA, so that the browsers give no warning. The SANs must contain the name in the address bar, for example gw01.local.\n~The certificate applies after a restart. The key stays in the gateway.",
 pemf:"The PEM files for the TLS connection to the brokers (card MQTT) and for the download of a firmware image (Firmware updates). The gateway examines each file before it keeps it.\nReplace keeps the name of the file. A key of the configuration that uses the file uses the new content after the next restart.\nThe gateway never sends a file or a private key back to the browser.\n~Up to 16 files, 16 KB each."});
$("#certs").addEventListener("click",async e=>{const t=e.target.closest?e.target.closest("button"):null;if(!t||t.disabled)return;
 if(t.id==="pf-load")pfDialog(null);
 else if(t.dataset.pfrep!==undefined){const f=(FILES||[]).find(x=>x.name===t.dataset.pfrep);if(f)pfDialog(f)}
 else if(t.dataset.pfrm!==undefined)pfRemove(t.dataset.pfrm);
 else if(t.id==="wc-load")wcLoad();
 else if(t.id==="wc-new"){const c=WCERT&&WCERT.current,h=WCERT?WCERT.hostname:"gateway";
  if(!await ask({title:"Make a new self-signed certificate?",action:"Make a new certificate",danger:true,fact:c?`Now: ${esc(cn(c.subject))} · ${wcShort(c)} · until ${esc(c.not_after)}`:"",
   html:`<ul><li>The gateway makes a new key (EC P-256) and a certificate for ${esc(h)}.local and ${esc(h)}, valid until 2099-12-31.</li><li>${c&&c.source==="loaded"?"It deletes the certificate of the plant and its key. To use them again, load them again.":"It replaces the current certificate and its key."}</li><li><b>The new certificate applies after a restart.</b></li><li>Then the browser gives a warning, because no CA signs the new certificate. Compare its SHA-256 fingerprint with the console of the gateway.</li></ul>`}))return;
  const r=await api("POST","/api/web/certificate/new");await loadCert();renderCerts();ccSum();
  wcmsg(r.status===201?"A new self-signed certificate waits for the restart.":`No new certificate (${r.status}): ${(r.json||{}).error||""}`,r.status===201?"ok":"bad")}
 else if(t.id==="wc-dis"){const r=await api("DELETE","/api/web/certificate/pending");await loadCert();renderCerts();ccSum();
  wcmsg(r.status===200?"The new certificate is discarded. The gateway keeps the current certificate.":`Not discarded (${r.status}): ${(r.json||{}).error||""}`,r.status===200?"ok":"bad")}
 else if(t.id==="wc-rst"){if(!await ask(RST))return;const r=await api("POST","/api/restart");
  wcmsg(r.status===202?"Restarting… Open this page again after the restart. With a new self-signed certificate, the browser asks you to accept it again.":`Not restarted (${r.status}): ${(r.json||{}).error||""}`,r.status===202?"ok":"bad")}});
}
