// Issue #312: the Preact components of the form: Control and Field (the field() of fields.js:
// the label, the control, the explainer and the notes at the field), Qi (the (?) button) and
// Explainer (the one popup of the explainers, #190). A component reads the signals of store.js:
// it draws again only when one of them changes. JSX escapes each value.
import { render } from "preact";
import { useRef, useState } from "preact/hooks";
import { gen, input, INV, keyOf, notesOf, owned, xpl } from "./store.js";
import { HELP } from "./helptext.js";
import { ip4Kind, ip4Norm } from "./ip4.js";

/** Draw @p vnode into @p el; data-c marks the part of the page that the components draw. */
export function mount(el, vnode) {
    if (!owned(el)) el.setAttribute("data-c", "");
    render(vnode, el);
}

/* #191: the notes of a key after its control, the last one first (as note191 of save.js) */
export const Notes = ({ ns }) => ns.map((n) => <span key={n.id} class={n.cls === "err" ? "ferr" : "fwarn"} id={n.id}>{n.text}</span>);
/* the attributes of an element with notes (as note191 of save.js) */
export function noteAttrs(ns, cls) {
    if (!ns.length) return { class: cls };
    const c = [...new Set(ns.map((n) => n.cls))];
    return { class: [cls, ...c].filter(Boolean).join(" "), "aria-invalid": c.includes("err") ? "true" : undefined, "aria-describedby": ns[0].id };
}

/* the same number: the typed text of an int control stays while it gives the value of the document */
const sameNum = (t, v) => (t.trim() === "" ? v == null : Number(t) === v || (Number.isNaN(Number(t)) && Number.isNaN(v)));

/**
 * The control of the key @p path, with the rules of readForms() (input() of store.js): kind "str",
 * "pw", "int", "bool" or "sel". @p def: the default of the parser (a bool, or the default option
 * of a sel). @p opts: the options of a sel. @p ml: the byte limit, @p ph: the placeholder,
 * @p aria: the accessible name of a control without a label.
 */
export function Control({ path, kind, opts, def, ml, ph, aria }) {
    const v = keyOf(path).value, ns = notesOf(path).value, g = gen.value;
    /* the typed text of an int, for this draw of the form only (gen of store.js) */
    const [draft, setDraft] = useState(null);
    const [first] = useState(() => ({}));
    const a = { id: `i-${path}`, "data-p": path, "data-k": kind, "aria-label": aria, ...noteAttrs(ns) };
    let c;
    if (kind === "bool") {
        c = <input type="checkbox" {...a} data-def={def ? 1 : 0} checked={v == null ? !!def : !!v}
            onChange={(ev) => input(path, kind, ev.target.checked, def)} />;
    } else if (kind === "sel") {
        /* q8 of #310: a value that the parser refuses shows as "(invalid value)" until the form
           draws again; a selection of it gives that value back */
        if (first.gen !== g) { first.gen = g; first.v = v; }
        const inv = first.v != null && !opts.includes(first.v), bad = v != null && !opts.includes(v), s = v ?? def;
        c = <select {...a} data-def={def} onChange={(ev) => input(path, kind, ev.target.selectedOptions[0]?.hasAttribute("data-inv") ? INV : ev.target.value, def)}>
            {inv && <option value={String(first.v)} data-inv selected={bad}>(invalid value)</option>}
            {opts.map((x) => <option value={x} selected={!bad && x === s}>{def != null && x === def ? `${x} (default)` : x}</option>)}
        </select>;
    } else {
        const typed = kind === "int" && draft && draft.gen === g && sameNum(draft.text, v);
        c = <input {...a} type={kind === "pw" ? "password" : undefined} autocomplete={kind === "pw" ? "new-password" : undefined}
            maxLength={ml} placeholder={ph} value={typed ? draft.text : v == null ? "" : String(v)}
            onInput={(ev) => {
                /* the text first: setDraft() draws at once (store.js) */
                const t = ev.target.value;
                if (kind === "int") setDraft({ gen: g, text: t });
                input(path, kind, t, def);
            }}
            onBlur={(ev) => {
                /* #226: the IPv4 normalization, as ip4Blur() of ip4.js; the bar counts it as a typed change */
                const k = ip4Kind(path), n = k ? ip4Norm(ev.target.value, k === "net") : ev.target.value;
                if (n === ev.target.value) return;
                input(path, kind, n, def);
                ev.target.dispatchEvent(new Event("change", { bubbles: true }));
            }} />;
    }
    return <>{c}<Notes ns={ns} /></>;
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
    const r = useRef(null), x = xpl.value, on = !!x && !!r.current && x.b === r.current;
    return <button ref={r} type="button" class={on ? "qi on" : "qi"} data-x={k} data-t={t} aria-label={`About ${t}`}
        aria-expanded={on ? "true" : "false"} aria-controls="xpl" aria-describedby={on ? "xpl" : undefined}>?</button>;
}

/* the text of HELP: "\n" starts a paragraph, "\n~" the last line (in grey), `x` is code */
function Text({ s }) {
    const [m, n] = s.split("\n~"), fmt = (p) => p.split(/`([^`]+)`/).map((x, i) => (i % 2 ? <code>{x}</code> : x));
    return <>{m.split("\n").map((p) => <p>{fmt(p)}</p>)}{n && <p class="mut">{fmt(n)}</p>}</>;
}
/* #190: the one explainer of all the (?) buttons; at the width of a phone, a sheet on a scrim.
   It only draws the state that help.js publishes */
function Explainer() {
    const x = xpl.value, sh = !!x && x.sheet;
    return <>
        <div class={sh ? "scrim" : "scrim hidden"} />
        <div id="xpl" class={`xpl${x ? "" : " hidden"}${sh ? " sheet" : ""}`} role={sh ? "dialog" : "tooltip"}
            aria-modal={sh ? "true" : undefined} aria-labelledby={sh ? "xpl-t" : undefined}
            style={x && !sh && x.left != null ? { left: `${x.left}px`, top: `${x.top}px` } : undefined}>
            <div class="hd"><b id="xpl-t">{x ? x.b.dataset.t : ""}</b><button type="button" class="x" aria-label="Close">×</button></div>
            <div id="xpl-b">{x && <Text s={HELP[x.b.dataset.x] || ""} />}</div>
        </div>
    </>;
}
/** main.js: the one explainer at the end of the page. */
export function mountExplainer() {
    const d = document.createElement("div");
    document.body.append(d);
    render(<Explainer />, d);
}
