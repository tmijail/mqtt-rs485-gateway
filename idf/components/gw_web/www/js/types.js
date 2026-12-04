// Issue #311: the device side of the device types (#213) and of the template parameters (#276).
// The card Device types is the module types.jsx (#332).
import { cfg } from "./core.js";
import { refOf } from "./store.js";
import { esc, invOpt } from "./fields.js";
import { qi } from "./help.js";
import { plur } from "./cards.js";
import { val } from "./umh.js";

/* #213: a device with a type (the field Device type) has no tags of its own: it shows the number
   of the tags of its type and a link to the type. */
const names=a=>(Array.isArray(a)?a:[]).map(t=>t&&t.name!=null?String(t.name):"");
export function dtNames(){return names(cfg&&cfg.device_types)}
/* #332: the names of the types in the document of the last draw. The name field of a type writes
   at each input, but the field Device type of a device keeps the old name until the change of the
   name field (actions.js): the readers of the device card find its type with these names */
export function dtNamesDrawn(){return names(refOf("device_types"))}
/* the devices of the form that use the type @n (the summary of a type row) */
export function dtUsersNow(n){return [...document.querySelectorAll("[data-dtype]")].filter(s=>n!==""&&s.value===n).map(s=>val(`devices.${s.dataset.dtype}.name`)||`Device ${+s.dataset.dtype+1}`)}
/* the number of tags of device @i: its own tags, or the tags of its type */
export function devTagN(i){const t=val(`devices.${i}.type`);if(!t)return document.querySelectorAll(`#f-dev [data-del-tag^="devices.${i}|"]`).length;
 const j=dtNamesDrawn().indexOf(t);return j<0?0:document.querySelectorAll(`#f-dt [data-del-tag^="device_types.${j}|"]`).length}
export function dtSel(i,d){const ns=dtNames(),v=d.type==null?"":String(d.type),o=[["","(none: own tags)"],...ns.map(n=>[n,n])];
 const bad=d.type!=null&&(typeof d.type!=="string"||!ns.includes(v));
 return `<div class="fld"><span class="lbl"><label for="i-devices.${i}.type">Device type</label>${qi("type","Device type")}</span><select id="i-devices.${i}.type" data-p="devices.${i}.type" data-k="sel" data-dtype="${i}" data-prev="${esc(v)}">${bad?invOpt(v):""}${o.map(([x,t])=>`<option value="${esc(x)}"${!bad&&x===v?" selected":""}>${esc(t)}</option>`).join("")}</select></div>`}
export function devTinfo(d,i){const j=dtNames().indexOf(String(d.type)),t=j>=0?cfg.device_types[j]:null,n=t&&Array.isArray(t.tags)?t.tags.length:0;
 return `<div class="tinfo" data-perr="devices.${i}.tags" tabindex="-1"><p>${j<0?`Tags: no device type <b>${esc(d.type)}</b> in the card Device types. Select a type in the list.`:`Tags: the ${plur(n,"tag")} of the device type <b>${esc(d.type)}</b>. Edit them in the card Device types. <a href="#dt-${j}" data-goto-dt="${j}">Go to the type ${esc(d.type)}</a>`}</p></div>`}
/* #276: the template parameters that the user defines. A type has a list of {name, type, default}
   (device_types[].params, a maximum of 8); a device of the type can give a value for each of them
   (devices[].params, an object with the names as keys). The fields of a device are not [data-p]
   fields: a name can have a dot or a space, which a path cannot hold. readParams() reads them. */
export const PTYPES=["string","int64","float64","bool"],PMAX=8;
function typePars(n){const j=dtNames().indexOf(String(n)),t=j>=0?cfg.device_types[j]:null;return t&&Array.isArray(t.params)?t.params:[]}
export function parText(v){return typeof v==="boolean"?(v?"Yes":"No"):String(v)}
/* the block Parameters of a device with a type: one field for each parameter of the type, in the form of
   the other fields of the device. An empty field uses the default of the type, which shows in grey;
   a bool parameter is a list with Default (…), Yes and No. A type without parameters has no block. */
export function devParams(d,i){const ps=typePars(d.type);if(!ps.length)return "";
 const own=d.params&&typeof d.params==="object"&&!Array.isArray(d.params)?d.params:{};
 return `<div class="sect" data-perr="devices.${i}.params" tabindex="-1"><span class="lbl">Parameters${qi("dpar","Parameters")}</span></div><div class="grid">${ps.map((q,k)=>{q=q&&typeof q==="object"?q:{};
  const n=q.name==null?"":String(q.name),ty=PTYPES.includes(q.type)?q.type:"string",has=Object.prototype.hasOwnProperty.call(own,n),v=own[n],id=`i-devices.${i}.params.${k}`,
   a=` id="${id}" data-dpar="${i}" data-pn="${esc(n)}" data-pt="${ty}" data-perr="devices.${i}.params.${k}"`;let c;
  if(ty==="bool"){const o=[["",`Default (${q.default===true?"yes":"no"})`],["true","Yes"],["false","No"]],bad=has&&typeof v!=="boolean",s=!has?"":bad?"raw":String(v);if(bad)o.push(["raw",`${parText(v)} (not valid)`]);
   c=`<select${a}>${o.map(([x,l])=>`<option value="${x}"${x===s?" selected":""}>${esc(l)}</option>`).join("")}</select>`}
  else c=`<input${a}${ty==="string"?' maxlength="63"':""} placeholder="${esc(q.default==null?(ty==="string"?"":"0"):q.default)}" value="${has?esc(v):""}">`;
  return `<div class="fld"><span class="lbl"><label for="${id}">${esc(n)}</label></span>${c}</div>`}).join("")}</div>`}
/* the fields of devParams into cfg.devices[].params. An empty field (or Default) removes the value of
   the device: the default of the type applies. A number that is not a number stays as its text, so that
   the validation shows the error at the field. */
export function readParams(){document.querySelectorAll("[data-dpar]").forEach(e=>{const d=(cfg.devices||[])[+e.dataset.dpar];if(!d||typeof d!=="object")return;
  const n=e.dataset.pn,ty=e.dataset.pt,r=e.value,o=d.params&&typeof d.params==="object"&&!Array.isArray(d.params)?d.params:(d.params={});
  if(ty==="bool"){if(r==="")delete o[n];else if(r!=="raw")o[n]=r==="true"}
  else if(ty==="string"){if(r==="")delete o[n];else o[n]=r}
  else if(r.trim()==="")delete o[n];else{const x=Number(r);o[n]=Number.isFinite(x)?x:r}
  if(!Object.keys(o).length)delete d.params})}
/* the error of the name of a new type (the rules of gw_config.c), or null */
export function dtNameErr(v,ns){if(v==="")return "Give a name for the type.";if(new TextEncoder().encode(v).length>39)return "The name has more than 39 bytes.";
 if(/[\/+#]/.test(v))return "No /, + or #.";const o=ns.find(n=>n.toLowerCase()===v.toLowerCase());
 if(o!==undefined)return o===v?`The type ${v} already exists. Give a different name.`:`The type ${o} differs from this name only in case. Give a different name.`;return null}
