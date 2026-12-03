// Issue #311: the IPv4 normalization of the fields (#226). idf/test/web/test_ip4norm.mjs imports
// this module and tests its three functions.
import { $ } from "./core.js";

/* #226: the firmware accepts an IPv4 number only without a leading zero, a sign or a space (other
   programs read 010 as the octal 8). A leading zero comes from a zero-padded notation, which is
   decimal (decision of the product owner): when a field with an IPv4 value loses the focus, the
   page removes the spaces around the value and the leading zeros of each number, and the bar
   counts the change as a typed one (192.168.001.010 -> 192.168.1.10). Only the full shape a.b.c.d
   (a.b.c.d/n in a network field) changes: a name, an IPv6 address, a sign or a number above 255
   stays, and the validation gives its error at the field. The JSON tab does not change a value.
   ip4Kind: "addr" (an address, or a name or an address), "net" (also a.b.c.d/n) or "" (no IPv4).
   idf/test/web/test_ip4norm.mjs tests these three functions. */
export function ip4Kind(p){return /^network\.(?:wifi\.)?(?:ip|netmask|gateway|dns)$|^mqtt\.(?:backup_brokers\.\d+\.)?host$|^ntp\.servers\.\d+$|^syslog\.host$/.test(p)?"addr":
 /^modbus_tcp\.allowed_clients\.\d+$/.test(p)?"net":""}
export function ip4Norm(v,net){const t=String(v).trim(),m=/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/.exec(t);
 if(!m||m[5]!==undefined&&!net)return t;return m.slice(1,5).map(Number).join(".")+(m[5]===undefined?"":"/"+Number(m[5]))}
export function ip4Blur(e){const t=e.target,k=t&&t.dataset?ip4Kind(t.dataset.p||""):"";if(!k)return;
 /* #312: a control of a component (data-c) normalizes its own value (ui.jsx) */
 if(t.closest&&t.closest("[data-c]"))return;const v=ip4Norm(t.value,k==="net");
 if(v!==t.value){t.value=v;["input","change"].forEach(n=>t.dispatchEvent(new Event(n,{bubbles:true})))}}

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
$("#tab-config").addEventListener("focusout",ip4Blur);
}
