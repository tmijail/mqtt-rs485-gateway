// Issue #311: the helpers of the device types (#213) and of the template parameters (#276). The
// card Device types is the module types.jsx, and the card Devices is devices.jsx (#332).
import { cfg } from "./core.js";
import { refOf } from "./store.js";

const names=a=>(Array.isArray(a)?a:[]).map(t=>t&&t.name!=null?String(t.name):"");
export function dtNames(){return names(cfg&&cfg.device_types)}
/* #332: the names of the types in the document of the last draw. The name field of a type writes
   at each input, but the field Device type of a device keeps the old name until the change of the
   name field (actions.jsx): the device card and the type rows find the type of a device with these
   names */
export function dtNamesDrawn(){return names(refOf("device_types"))}
/* #276: the template parameters that the user defines. A type has a list of {name, type, default}
   (device_types[].params, a maximum of 8); a device of the type can give a value for each of them
   (devices[].params, an object with the names as keys): devices.jsx draws the fields of a device. */
export const PTYPES=["string","int64","float64","bool"],PMAX=8;
/* the type of a parameter @p t for its controls, and false when the parser refuses @p t (a value of
   the parameter then gets no note of a wrong type, #373: its type is not known) */
export const ptype=(t)=>(PTYPES.includes(t)?[t,true]:["string",false]);
export function parText(v){return typeof v==="boolean"?(v?"Yes":"No"):String(v)}
/* the error of the name of a new type (the rules of gw_config.c), or null */
export function dtNameErr(v,ns){if(v==="")return "Give a name for the type.";if(new TextEncoder().encode(v).length>39)return "The name has more than 39 bytes.";
 if(/[\/+#]/.test(v))return "No /, + or #.";const o=ns.find(n=>n.toLowerCase()===v.toLowerCase());
 if(o!==undefined)return o===v?`The type ${v} already exists. Give a different name.`:`The type ${o} differs from this name only in case. Give a different name.`;return null}
