// Issue #312: the Preact components of the form: Control and Field (the field() of fields.js:
// the label, the control, the explainer and the error at the field), Qi (the (?) button) and
// Explainer (the one popup of the explainers, #190). The values and the errors come from the
// store (store.js). JSX escapes each value.
import { render } from "preact";
import { useRef, useState } from "preact/hooks";
import { errOf, getKey, owned, setKey, unsetKey, useStore, xplOf } from "./store.js";
import { HELP } from "./help.js";
import { ip4Kind, ip4Norm } from "./ip4.js";

/** Draw @p vnode into @p el; data-c marks the part of the page that the components draw. */
export function mount(el, vnode) {
    if (!owned(el)) el.setAttribute("data-c", "");
    render(vnode, el);
}

/* #191: the error or the warning of a key, after its control */
export const Err = ({ e }) => e && <span class={e.cls === "err" ? "ferr" : "fwarn"} id={e.id}>{e.text}</span>;
/* the attributes of an element with an error (as note191 of save.js) */
export const errAttrs = (e) => e
    ? { class: e.cls, "aria-invalid": e.cls === "err" ? "true" : undefined, "aria-describedby": e.id } : {};

/* the same number: the typed text of an int control stays while it gives the value of the document */
const sameNum = (t, v) => (t.trim() === "" ? v == null : Number(t) === v || (Number.isNaN(Number(t)) && Number.isNaN(v)));

/**
 * The control of the key @p path, with the rules of readForms() (form.js): kind "str", "pw",
 * "int", "bool" or "sel". @p def: the default of the parser (a bool, or the default option of a
 * sel; the form adds no key while the default stays). @p opts: the options of a sel. @p ml: the
 * byte limit, @p ph: the placeholder, @p aria: the accessible name of a control without a label.
 */
export function Control({ path, kind, opts, def, ml, ph, aria }) {
    useStore();
    const [draft, setDraft] = useState(null);
    const v = getKey(path), e = errOf(path);
    const a = { id: `i-${path}`, "data-p": path, "data-k": kind, "aria-label": aria, ...errAttrs(e) };
    let c;
    if (kind === "bool") {
        c = <input type="checkbox" {...a} data-def={def ? 1 : 0} checked={v == null ? !!def : !!v} onChange={(ev) => {
            const x = ev.target.checked;
            if (getKey(path) !== undefined || x !== !!def) setKey(path, x);
        }} />;
    } else if (kind === "sel") {
        /* q8 of #310: a value that the parser refuses stays as "(invalid value)" until a selection */
        const bad = v != null && !opts.includes(v), s = v ?? def;
        c = <select {...a} data-def={def} onChange={(ev) => {
            const x = ev.target.value, cur = getKey(path);
            if (ev.target.selectedOptions[0]?.hasAttribute("data-inv") || (cur != null && x === cur)) return;
            if (cur === undefined && def !== undefined && x === def) return;
            if (x === "") unsetKey(path); else setKey(path, x);
        }}>
            {bad && <option value={String(v)} data-inv selected>(invalid value)</option>}
            {opts.map((x) => <option value={x} selected={!bad && x === s}>{def != null && x === def ? `${x} (default)` : x}</option>)}
        </select>;
    } else {
        const text = kind === "int" && draft !== null && sameNum(draft, v) ? draft : v == null ? "" : String(v);
        c = <input {...a} type={kind === "pw" ? "password" : undefined} autocomplete={kind === "pw" ? "new-password" : undefined}
            maxLength={ml} placeholder={ph} value={text}
            onInput={(ev) => {
                const x = ev.target.value;
                if (kind === "int") {
                    setDraft(x);
                    if (x.trim() === "") unsetKey(path); else setKey(path, Number(x));
                } else if (x !== "" || getKey(path) !== undefined) setKey(path, x);
            }}
            onBlur={(ev) => {
                /* #226: the IPv4 normalization, as ip4Blur() of ip4.js; the bar counts it as a typed change */
                const k = ip4Kind(path), n = k ? ip4Norm(ev.target.value, k === "net") : ev.target.value;
                if (n === ev.target.value) return;
                setKey(path, n);
                ev.target.dispatchEvent(new Event("change", { bubbles: true }));
            }} />;
    }
    return <>{c}<Err e={e} /></>;
}

/** The field() of fields.js: the label, the (?) button of @p help, the control and the @p hint. */
export const Field = ({ label, help, hint, ...p }) => (
    <div class="fld">
        <span class="lbl"><label for={`i-${p.path}`}>{label}</label>{help && <Qi k={help} t={label} />}</span>
        <Control {...p} />
        {hint && <span class="hint">{hint}</span>}
    </div>
);

/* #190: the (?) button; help.js opens and closes the explainer (one listener for each event) */
export function Qi({ k, t }) {
    useStore();
    const r = useRef(null), x = xplOf(), on = !!x && !!r.current && x.b === r.current;
    return <button ref={r} type="button" class={on ? "qi on" : "qi"} data-x={k} data-t={t} aria-label={`About ${t}`}
        aria-expanded={on ? "true" : "false"} aria-controls="xpl" aria-describedby={on ? "xpl" : undefined}>?</button>;
}

/* the text of HELP: "\n" starts a paragraph, "\n~" the last line (in grey), `x` is code */
function Text({ s }) {
    const [m, n] = s.split("\n~"), fmt = (p) => p.split(/`([^`]+)`/).map((x, i) => (i % 2 ? <code>{x}</code> : x));
    return <>{m.split("\n").map((p) => <p>{fmt(p)}</p>)}{n && <p class="mut">{fmt(n)}</p>}</>;
}
/* #190: the one explainer of all the (?) buttons; at the width of a phone, a sheet on a scrim */
function Explainer() {
    useStore();
    const x = xplOf(), sh = !!x && x.sheet;
    return <>
        <div class={sh ? "scrim" : "scrim hidden"} />
        <div id="xpl" class={`xpl${x ? "" : " hidden"}${sh ? " sheet" : ""}`} role={sh ? "dialog" : "tooltip"}
            aria-modal={sh ? "true" : undefined} aria-labelledby={sh ? "xpl-t" : undefined}
            style={x && !sh && x.left != null ? { left: `${x.left}px`, top: `${x.top}px` } : undefined}>
            <div class="hd"><b id="xpl-t">{x ? x.t : ""}</b><button type="button" class="x" aria-label="Close">×</button></div>
            <div id="xpl-b">{x && <Text s={HELP[x.k] || ""} />}</div>
        </div>
    </>;
}
export function mountExplainer() {
    const d = document.createElement("div");
    document.body.append(d);
    render(<Explainer />, d);
}
