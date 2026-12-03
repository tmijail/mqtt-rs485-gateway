// Issue #311: the UMH topics of the metrics (#170).
import { $, cfg, pfx } from "./core.js";
import { esc, get } from "./fields.js";
import { dtNames } from "./types.js";

/* #170: the UMH topic of a metric, with the rules of UMH Core (docs/reference/umh-names-and-topics.md):
   the device ID gives the location (':' and '.' start a level), each character outside
   [A-Za-z0-9._-] becomes '_', two or more '.' become one, no '.' at the start or the end. The
   metric name is split at its last ':', else at its last '/', else at its last '.'. */
function umhSan(s){return s.replace(/[^A-Za-z0-9._-]/g,"_").replace(/\.{2,}/g,".").replace(/^\.+|\.+$/g,"")}
function umhLevels(id){return umhSan(id.replace(/:/g,".")).split(".").filter(l=>l!=="")}
function umhTag(name){let i=name.lastIndexOf(":");if(i<0)i=name.lastIndexOf("/");if(i<0)i=name.lastIndexOf(".");
 const vp=i<0?"":umhSan(name.slice(0,i).replace(/[:/]/g,".")),tn=umhSan(name.slice(i+1).replace(/[:/]/g,"_"));return (vp?vp+".":"")+tn}
export function val(p){const e=document.querySelector(`[data-p="${p}"]`);return e?e.value:(get(cfg,p)||"")}
export function updTopics(){
 const g=val("sparkplug.group_id"),n=val("sparkplug.edge_node_id"),px=(pfx||[]).filter(x=>x!=="").join(":");
 document.querySelectorAll("[data-topic]").forEach(e=>{const i=+e.dataset.topic,name=val(`devices.${i}.name`),id=px?`${px}:${name}`:name;
  const ty=val(`devices.${i}.type`),j=ty?dtNames().indexOf(ty):-1,t=val(j>=0?`device_types.${j}.tags.0.name`:`devices.${i}.tags.0.name`)||"<tag>";
  const loc=umhLevels(id).map(l=>l[0]==="_"?`<span class="bad" title="UMH Core reads a level that starts with _ as the data contract">${esc(l)}</span>`:esc(l)).join(".");
  e.innerHTML=`Sparkplug: spBv1.0/${esc(g)}/DDATA/${esc(n)}/${esc(id)} <span class="mut">(${new TextEncoder().encode(id).length} bytes)</span><br>UMH: umh.v1.${loc}._raw.${esc(umhTag(t))}`;
 });
 const h=$("#h-otamqtt");if(h)h.textContent=`Off by default. Turn it on only when the broker lets only your Sparkplug host publish to spBv1.0/${g}/NCMD/${n}.`;
}
