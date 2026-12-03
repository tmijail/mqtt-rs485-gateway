// Issue #311: the helpers of the form: esc() (each value in HTML goes through it), the path
// access get/set, the options of a <select> and the field() of a configuration key.
import { cfg } from "./core.js";
import { qi } from "./help.js";

export function esc(s){return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
export function get(o,p){return p.split(".").reduce((a,k)=>a==null?undefined:a[k],o)}
export function set(o,p,v){const ks=p.split(".");let a=o;ks.slice(0,-1).forEach((k,i)=>{if(a[k]==null||typeof a[k]!=="object")a[k]=/^\d+$/.test(ks[i+1])?[]:{};a=a[k]});a[ks[ks.length-1]]=v}
/* #167: a <select> shows its first option when the value is not in its list, and a save writes
   that option back: a value that is not in the list stays as an option of its own, with only the
   text "(invalid value)" (decision of the product owner, #310) and the attribute data-inv: a save keeps the stored value (also a number in place of
   a text, as "protocol": 5), and a selection of a list item writes that item. #250: an
   optional key gives the default of the parser (def); its option has the text "(default)", and
   an absent key shows that option. A save does not add the key when the default stays selected
   (readForms), as for a checkbox: a checkbox of an absent key shows the default of the parser
   (opts = true or false) and a save does not add the key. */
/* q8 of #310: the option of a value that the parser refuses. data-inv tells readForms and readLio to
   keep the stored value until a selection (inv191) */
export const invOpt=v=>`<option value="${esc(v)}" data-inv selected>(invalid value)</option>`;
export const inv191=el=>!!el.selectedOptions[0]?.hasAttribute("data-inv");
export function selOpts(v,opts,def){
 const o=opts.map(x=>[x,def!=null&&x===def?`${x} (default)`:x]),bad=v!=null&&!opts.includes(v);
 const s=v!=null?v:def;
 return (bad?invOpt(String(v)):"")+o.map(([x,t])=>`<option value="${esc(x)}" ${!bad&&x===s?"selected":""}>${esc(t)}</option>`).join("");
}
/* #250: for a "sel", optional is the default value of an optional key (refer to selOpts).
   #170: x = {ml: maxlength (the byte limits of gw_config.h), help: a key of HELP (#190: the
   explainer of the (?) button after the label), ph: a placeholder, aria: the accessible name of
   a control without a label (#189: a cell of the tag table)} */
export function ctl(path,kind,opts,optional,x){
 const v=get(cfg,path);x=x||{};const a=` id="i-${path}" data-p="${path}"${x.aria?` aria-label="${esc(x.aria)}"`:""}`;
 if(kind==="bool")return `<input type="checkbox"${a} data-k="bool" data-def="${opts?1:0}" ${(v==null?opts:v)?"checked":""}>`;
 if(kind==="sel"){const d=typeof optional==="string"?optional:undefined;return `<select${a} data-k="sel"${d!==undefined?` data-def="${esc(d)}"`:""}>${selOpts(v,opts,d)}</select>`}
 return `<input${a} data-k="${kind}" ${kind==="pw"?'type="password" autocomplete="new-password"':""}${x.ml?` maxlength="${x.ml}"`:""}${x.ph?` placeholder="${esc(x.ph)}"`:""} value="${v==null?"":esc(v)}">`;
}
export function field(path,lbl,kind,opts,optional,x){x=x||{};
 return `<div class="fld${x.ck?" ck":""}"><span class="lbl"><label for="i-${path}">${lbl}</label>${x.help?qi(x.help,lbl):""}</span>${ctl(path,kind,opts,optional,x)}${x.hint?`<span class="hint">${esc(x.hint)}</span>`:""}</div>`;
}
