// Issue #311: val(), the value of a key as its field shows it. The UMH topics of the metrics (#170)
// are the component Topic of devices.jsx (#332).
import { cfg } from "./core.js";
import { get } from "./fields.js";

/** The value of the field of the key @p p, else the value of the document ("" without the key). */
export function val(p){const e=document.querySelector(`[data-p="${p}"]`);return e?e.value:(get(cfg,p)||"")}
