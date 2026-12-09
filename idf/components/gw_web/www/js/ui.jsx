// Issue #312: the Preact components of the form: Control and Field (the label, the control, the
// explainer and the notes at the field), Qi (the (?) button) and
// Explainer (the one popup of the explainers, #190). #332: RowHead, the header of a device row
// and of a type row, and the open state of these rows (rowOf, rowApply). A component reads the signals of store.js:
// it draws again only when one of them changes. JSX escapes each value.
import { cloneElement, Fragment, render } from "preact";
import { batch } from "@preact/signals";
import { useRef } from "preact/hooks";
import { addMount, input, INV, inv191, keyOf, notesOf, shownOf, sig, typedOf, typeNote, xpl } from "./store.js";
import { HELP } from "./helptext.js";

let mounts = 0;
/** Draw @p vnode into @p el, the mount of a part of the page (addMount() of store.js). Each call
 *  (renderForms()) mounts the components again: a typed text or the option "(invalid value)" lasts
 *  until the next draw of the form. */
export function mount(el, vnode) {
    addMount(el);
    render(<Fragment key={++mounts}>{vnode}</Fragment>, el);
}

/* #191: the notes of a key after its control, the last one first (as note191 of save.jsx) */
export const Notes = ({ ns }) => ns.map((n) => <span key={n.id} class={n.cls === "err" ? "ferr" : "fwarn"} id={n.id}>{n.text}</span>);
/* the attributes of an element with notes (as note191 of save.jsx). #405: @p desc, the id of the
   description of the element (its hint or warning), stays after the first note: a screen reader
   reads the note, then the hint */
export function noteAttrs(ns, cls, desc) {
    if (!ns.length) return { class: cls };
    const c = [...new Set(ns.map((n) => n.cls))];
    return { class: [cls, ...c].filter(Boolean).join(" "), "aria-invalid": c.includes("err") ? "true" : undefined,
        "aria-describedby": [ns[0].id, desc].filter(Boolean).join(" ") };
}
/** #373: the notes @p ns of a key with the text @p t of a stored value of a wrong type (typeNote() of
 *  store.js), or null when the control shows another value. @p t0: the text of the value of the draw,
 *  while the control shows that value or a value of the right type (null for a typed value of a wrong
 *  type: the error of the check is then about that value). It replaces the text of the type error of a
 *  check ("Expected …") until the next check. Else @p t shows as a warning after the notes of the
 *  check (the first note describes the control). @p id: the id of the warning. */
export function withType(ns, t, id, t0 = t) {
    const i = t0 ? ns.findIndex((n) => n.cls === "err" && /^Expected /.test(n.text)) : -1;
    if (i >= 0) return ns.map((n, k) => (k === i ? { ...n, text: t0 } : n));
    return t ? [...ns, { text: t, cls: "wrn", id }] : ns;
}
/** #379: the name of a row of a list for the names of its controls: @p nm, the name @p v without the
 *  spaces at its ends (null when it is empty or not a text), and @p of, that name or "@p word <k+1>". */
export function rowName(v, word, k) {
    const nm = (typeof v === "string" && v.trim()) || null;
    return { nm, of: nm ?? `${word} ${k + 1}` };
}
/** #376: the attributes of a button whose request runs (setBusy() of core.js, for a component). */
export const busyAttrs = (on) => (on ? { "aria-disabled": "true", "aria-busy": "true" } : {});
/** #353: the control @p children with the notes @p ns (noteAttrs(), @p cls its classes) and the
 *  notes after it; @p p: more props of the control (for example data-perr). */
export const Noted = ({ ns, cls, children: c, ...p }) => <>{cloneElement(c, { ...p, ...noteAttrs(ns, cls, c.props["aria-describedby"]) })}<Notes ns={ns} /></>;
/** #353: a select with the options @p opts ([value, text, selected]) and, first, the option
 *  "(invalid value)" of @p inv ({value, sel}: q8 of #310, data-inv for inv191() of store.js). */
export const Select = ({ inv, opts, ...p }) => (
    <select {...p}>
        {inv && <option value={inv.value} data-inv="" selected={inv.sel}>(invalid value)</option>}
        {opts.map(([x, t, s]) => <option value={x} selected={s}>{t}</option>)}
    </select>
);

/** The same number: the typed text @p t of an int or num control stays while it gives the value
 *  @p v of the document. */
export const sameNum = (t, v) => (t.trim() === "" ? v == null : Number(t) === v || (Number.isNaN(Number(t)) && Number.isNaN(v)));

/**
 * The control of the key @p path, with the rules of the form (rule() of store.js): kind "str",
 * "pw", "int", "num", "bool" or "sel". An int or num field keeps its typed text (typedOf). @p def: the default of the parser (a bool, or the default option
 * of a sel). @p opts: the options of a sel. @p ml: the byte limit, @p ph: the placeholder,
 * @p aria: the accessible name of a control without a label, @p lbl: its short label for the error
 * bar when @p aria also names its row (data-l, where191() of save.jsx, #379), @p desc: the id of its
 * description (noteAttrs(), #405), @p onUser: a bool only, called with the new value after a change by
 * the user (not at a draw, #409). The IPv4 normalization (#226) is ip4Blur() of ip4.js: it sets the value
 * and sends an input event.
 */
export function Control({ path, kind, opts, def, ml, ph, aria, lbl, desc, anyType, onUser }) {
    const v = keyOf(path).value;
    /* the value at the mount: a sel shows a refused value as "(invalid value)" */
    const first = useRef(v).current;
    /* #373: a stored value of a wrong type (an input always writes the type of the control);
       @p anyType: no such note (the type of the key is not known) */
    const ns = withType(notesOf(path).value, !anyType && typeNote(v, kind), `tn-${path}`, !anyType && typeNote(first, kind));
    const a = { id: `i-${path}`, "data-p": path, "data-k": kind, "aria-label": aria, "data-l": lbl, "aria-describedby": desc };
    let c;
    if (kind === "bool") {
        /* #373: a stored value that is not true or false shows as neither (indeterminate) */
        const on = shownOf(path, kind, opts, def);
        c = <input type="checkbox" {...a} data-def={def ? 1 : 0} checked={on === true} indeterminate={on === null}
            onChange={(ev) => { input(path, kind, ev.target.checked, def); onUser?.(ev.target.checked); }} />;
    } else if (kind === "sel") {
        /* q8 of #310: a value that the parser refuses shows as "(invalid value)" until the form
           draws again; a selection of it gives that value back */
        const inv = first != null && !opts.includes(first), bad = v != null && !opts.includes(v), s = v ?? def;
        c = <Select {...a} data-def={def} onChange={(ev) => input(path, kind, inv191(ev.target) ? INV : ev.target.value, def)}
            inv={inv && { value: String(first), sel: bad }} opts={opts.map((x) => [x, def != null && x === def ? `${x} (default)` : x, !bad && x === s])} />;
    } else {
        /* the typed text of an int or a num (typedOf of store.js) stays while it gives the value of
           the document: "0514", or "1." while the user types a decimal */
        const num = kind === "int" || kind === "num", t = num ? typedOf(path).value : null, typed = t !== null && sameNum(t, v);
        c = <input {...a} type={kind === "pw" ? "password" : undefined} autocomplete={kind === "pw" ? "new-password" : undefined}
            maxLength={ml} placeholder={ph} value={typed ? t : v == null ? "" : String(v)}
            onInput={(ev) => batch(() => {
                if (num) typedOf(path).value = ev.target.value;
                input(path, kind, ev.target.value, def);
            })} />;
    }
    return <Noted ns={ns}>{c}</Noted>;
}

/**
 * A field: the label, the (?) button of @p help, the control, the @p hint and the @p children (a
 * warning at the field). @p hid: the id of the description of the control, the hint or a warning
 * in @p children (#377). @p wide:
 * the field takes the full width of the grid; @p cls: more classes of the field.
 */
export const Field = ({ label, help, hint, hid, wide, cls, children, ...p }) => (
    <div class={cls ? `fld ${cls}` : "fld"} style={wide ? "grid-column:1/-1" : undefined}>
        <span class="lbl"><label for={`i-${p.path}`}>{label}</label>{help && <Qi k={help} t={label} />}</span>
        <Control {...p} desc={hid} />
        {hint && <span class="hint" id={hid}>{hint}</span>}
        {children}
    </div>
);

/* the parts of a header: the button @p attr = @p i with the title @p title, which opens and closes
   the body @p body, the summary @p sum and the error count */
const Head = ({ attr, i, body, title, open, sum }) => <>
    <button type="button" class="coll" {...{ [attr]: i }} aria-expanded={String(open)} aria-controls={body}><span class="car" aria-hidden="true">{open ? "▾" : "▸"}</span><span class="ct">{title}</span></button>
    <span class="tsum">{sum}</span><span class="ebadge hidden" />
</>;
/** #332: the header of a device row (@p attr "data-dcc") or of a type row ("data-tcc"). */
export const RowHead = (p) => <div class="dhd"><Head {...p} /></div>;
/**
 * #222 #333: draw the header of the card @p c (data-cc, data-t, data-x: its (?) button) into its
 * h2 @p h, closed; @p body is the id of the body. ccApply() of cards.js then opens or closes it:
 * the button stays the same element (a keyboard user keeps the focus).
 */
export function cardHead(c, h, body) {
    const { cc, t, x } = c.dataset;
    render(<><Head attr="data-cc" i={cc} body={body} title={t} open={false} />{x && <Qi k={x} t={t} />}</>, h);
}
/**
 * #332: the signal of the open state of the row @p i of a card in the map @p m. The module of the
 * card makes the map again at each draw of the form; @p first(i) gives the state at the draw.
 */
export const rowOf = (m, i, first) => sig(m, String(i), () => first(+i));
/**
 * #332: open (@p open true) or close a device row or a type row with its signal @p s. With @p keep,
 * the browser keeps the state: keep.set holds the names of the open rows (keep.open true, typeOpen)
 * or of the closed rows (devClosed), keep.name is the name of the row, keep.save() writes the set.
 */
export function rowApply(s, open, keep) {
    s.value = open;
    if (keep) { if (open === keep.open) keep.set.add(keep.name); else keep.set.delete(keep.name); keep.save(); }
}

/* #190: the (?) button; help.js opens and closes the explainer (one listener for each event)
   and sets the state of each (?) button (on, aria-expanded, aria-describedby). @p p: more
   attributes (data-k of the Status tab: the DOM of before #334, which no code reads now) */
export const Qi = ({ k, t, ...p }) => (
    <button type="button" class="qi" data-x={k} data-t={t} aria-label={`About ${t}`} aria-expanded="false" aria-controls="xpl" {...p}>?</button>
);
/** The texts or elements @p a, one for each line (a <br> between them). */
export const lines = (a) => a.map((x, i) => <Fragment key={i}>{i > 0 && <br />}{x}</Fragment>);

/* the text of HELP: "\n" starts a paragraph, "\n~" the last line (in grey), `x` is code, and
   [text](https://...) a link that opens in a new tab (#445: help.js gives it the keyboard focus) */
const LINK = /\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/;
const link = (p) => p.split(LINK).map((x, i, a) => (i % 3 === 1 ? <a href={a[i + 1]} target="_blank" rel="noopener">{x}</a> : i % 3 === 2 ? null : x));
function Text({ s }) {
    const [m, n] = s.split("\n~"), fmt = (p) => p.split(/`([^`]+)`/).map((x, i) => (i % 2 ? <code>{x}</code> : link(x)));
    return <>{m.split("\n").map((p) => <p>{fmt(p)}</p>)}{n && <p class="mut">{fmt(n)}</p>}</>;
}
/* #190: the one explainer of all the (?) buttons; at the width of a phone, a sheet on a scrim.
   It only draws the state that help.js publishes */
function Explainer() {
    const x = xpl.value, sh = !!x && x.sheet, t = x ? HELP[x.b.dataset.x] || "" : "";
    /* #445: a popup with a link is a dialog (not modal): a tooltip has no control */
    const dlg = sh || LINK.test(t);
    return <>
        <div class={sh ? "scrim" : "scrim hidden"} />
        <div id="xpl" class={`xpl${x ? "" : " hidden"}${sh ? " sheet" : ""}`} role={dlg ? "dialog" : "tooltip"}
            aria-modal={sh ? "true" : undefined} aria-labelledby={dlg ? "xpl-t" : undefined}
            style={x && !sh && x.left != null ? { left: `${x.left}px`, top: `${x.top}px` } : undefined}>
            <div class="hd"><b id="xpl-t">{x ? x.b.dataset.t : ""}</b><button type="button" class="x" aria-label="Close">×</button></div>
            <div id="xpl-b">{x && <Text s={t} />}</div>
        </div>
    </>;
}
/** main.js: the one explainer at the end of the page. */
export function mountExplainer() {
    const d = document.createElement("div");
    document.body.append(d);
    render(<Explainer />, d);
}
