// Issue #311: the helpers of the device types (#213) and of the template parameters (#276). The
// card Device types is the module types.jsx, and the card Devices is devices.jsx (#332).
import { cfg } from "./core.js";
import { refOf } from "./store.js";
import { val } from "./umh.js";

const names=a=>(Array.isArray(a)?a:[]).map(t=>t&&t.name!=null?String(t.name):"");
export function dtNames(){return names(cfg&&cfg.device_types)}
/* #332: the names of the types in the document of the last draw. The name field of a type writes
   at each input, but the field Device type of a device keeps the old name until the change of the
   name field (actions.js): the readers of the device card find its type with these names */
export function dtNamesDrawn(){return names(refOf("device_types"))}
/* the devices of the form that use the type @n (the summary of a type row) */
export function dtUsersNow(n){return [...document.querySelectorAll('#f-dev select[data-p$=".type"]')].filter(s=>n!==""&&s.value===n).map(s=>{const i=+s.dataset.p.split(".")[1];return val(`devices.${i}.name`)||`Device ${i+1}`})}
/* the number of tags of device @i: its own tags, or the tags of its type */
export function devTagN(i){const t=val(`devices.${i}.type`);if(!t)return document.querySelectorAll(`#f-dev [data-del-tag^="devices.${i}|"]`).length;
 const j=dtNamesDrawn().indexOf(t);return j<0?0:document.querySelectorAll(`#f-dt [data-del-tag^="device_types.${j}|"]`).length}
/* #276: the template parameters that the user defines. A type has a list of {name, type, default}
   (device_types[].params, a maximum of 8); a device of the type can give a value for each of them
   (devices[].params, an object with the names as keys): devices.jsx draws the fields of a device. */
export const PTYPES=["string","int64","float64","bool"],PMAX=8;
export function parText(v){return typeof v==="boolean"?(v?"Yes":"No"):String(v)}
/* the error of the name of a new type (the rules of gw_config.c), or null */
export function dtNameErr(v,ns){if(v==="")return "Give a name for the type.";if(new TextEncoder().encode(v).length>39)return "The name has more than 39 bytes.";
 if(/[\/+#]/.test(v))return "No /, + or #.";const o=ns.find(n=>n.toLowerCase()===v.toLowerCase());
 if(o!==undefined)return o===v?`The type ${v} already exists. Give a different name.`:`The type ${o} differs from this name only in case. Give a different name.`;return null}
