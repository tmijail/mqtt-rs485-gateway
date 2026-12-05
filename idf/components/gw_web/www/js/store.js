// Issue #312: the store of the Preact components, with the signals of @preact/signals: a signal
// for each key that a component shows, a signal for the notes (#191: the errors and warnings) of
// each key, and one signal for the open explainer (#190). A component that reads a signal draws
// again only when that signal changes.
//
// The document stays the object cfg of core.js. This module imports only core.js, which imports
// nothing (ESLint), so it is the bottom of the import graph of the components.
// The links to the other modules:
//   - renderForms() (form.js) calls drawn(): a new reference for the rules below, the signals of
//     the keys from cfg, and no notes; mount() (ui.jsx) then draws the components again;
//   - note191() and clear191() (save.jsx) call addNote() and clearNotes() for an element of a
//     component (owned()), and mark a static element of index.html in the DOM;
//   - help.js publishes the open explainer in xpl.
// Preact draws at once (init below): a module that reads the DOM after a change finds the result.
import { options } from "preact";
import { batch, signal } from "@preact/signals";
import { cfg } from "./core.js";

/* the path access of the document ("." before an array index) */
export function get(o, p) { return p.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o); }
export function set(o, p, v) {
    const ks = p.split(".");
    let a = o;
    ks.slice(0, -1).forEach((k, i) => { if (a[k] == null || typeof a[k] !== "object") a[k] = /^\d+$/.test(ks[i + 1]) ? [] : {}; a = a[k]; });
    a[ks[ks.length - 1]] = v;
}

/** The value of the option "(invalid value)" of a sel (#167). */
export const INV = "\u0000inv";
/**
 * The rules of the form for each kind of control (#310: the form never adds or changes a value
 * alone): "keep" (the reference value stays), "drop" (no key) or "put" and the value.
 * input() below uses them. @p raw: the checked state of a "bool", the
 * text of a "str", "pw", "int" or "num", the value of a "sel" (INV for "(invalid value)").
 * @p ref: the reference value of the key. @p def: the default of the parser (a bool, or the
 * default option of a sel): the form adds no key while the default stays.
 */
function rule(kind, raw, ref, def) {
    if (kind === "int" || kind === "num") return raw.trim() === "" ? ["drop"] : ["put", Number(raw)];
    if (kind === "bool") return ref === undefined && raw === !!def ? ["keep"] : ["put", raw];
    if (kind === "sel") {
        if (raw === INV || (ref != null && raw === ref) || (ref === undefined && def !== undefined && raw === def)) return ["keep"];
        return raw === "" ? ["drop"] : ["put", raw];
    }
    return (kind === "str" || kind === "pw") && raw === "" && ref === undefined ? ["keep"] : ["put", raw];
}

/** The mask of a stored secret in the document of GET /api/config. */
export const PWMASK = "********";
/** #194: the new web password of the value @p v of web.password (not empty and not the mask), or
 *  null. The second field of the password (fieldcards.jsx) shows while it is not null. */
export function newPw(v) { const s = v == null ? "" : String(v); return s !== "" && s !== PWMASK ? s : null; }

const keys = new Map(), notes = new Map(), typed = new Map();
let nnote = 0;
/** The signal of the key @p p in the map @p m, made with the value init() at the first call. */
export const sig = (m, p, init) => { let s = m.get(p); if (!s) m.set(p, (s = signal(init()))); return s; };
/* a list or an object goes into its signal as a copy: a change in place then also changes the signal */
const shown = (v) => (Array.isArray(v) ? v.slice() : v && typeof v === "object" ? { ...v } : v);
/** The signal of the value of the key @p path in the document. */
export const keyOf = (p) => sig(keys, p, () => shown(get(cfg, p)));
/** The signal of the text that the user typed in the int or num field of @p path since the last
 *  draw of the form, or null (Control sets it; the text of another field is the value of the document). */
export const typedOf = (p) => sig(typed, p, () => null);
/** The text of the key @p path as its field shows it: the typed text of an int or num field ("18x",
 *  "0514" or "1."), else the value of the document ("" without the key). */
export function textOf(p) {
    const t = typedOf(p).value, v = keyOf(p).value;
    return t !== null ? t : v == null ? "" : String(v);
}
/** What the control of @p path shows (the text of a field is textOf()): the state of a checkbox
 *  ("bool", @p def its default), or the option of a select ("sel": the default option @p def or,
 *  without one, the first of @p opts for an absent key; a refused value as its text). */
export function shownOf(path, kind, opts, def) {
    const v = keyOf(path).value;
    /* #373: a bool of a wrong type is neither on nor off (null); A1: the form does not convert it */
    if (kind === "bool") return v == null ? !!def : typeof v === "boolean" ? v : null;
    return v == null ? (def ?? opts[0]) : String(v);
}
/** #333: the text of @p path as textOf() gives it, without a new signal (the summaries of the cards). */
export function textNow(p) {
    const t = typed.get(p)?.value, v = get(cfg, p);
    return t != null ? t : v == null ? "" : String(v);
}
/**
 * #373: the text for a stored value @p v that is not of the type of a control of @p kind ("str",
 * "pw", "int", "num" or "bool"), or null. Decision A1: the form does not convert the value when it
 * only shows it. The text tells the stored type and the action.
 */
const TYPES = { bool: ["boolean", "true or false", "Set the checkbox again."], int: ["number", "a number"], num: ["number", "a number"], str: ["string", "a text"], pw: ["string", "a text"],
    /* #396: the device prefix has no field while its value is not a text */
    pfx: ["string", "a text", "Add a level with + level and type it."] };
export function typeNote(v, kind) {
    const [want, not, act = "Type the value again."] = TYPES[kind] || [];
    if (v == null || !want || typeof v === want) return null;
    /* a password shows no value; a long text shows its start */
    const txt = (s) => JSON.stringify(s.length > 40 ? `${s.slice(0, 40)}…` : s);
    const what = typeof v === "string" ? (kind === "pw" ? "a text" : `the text ${txt(v)}`) : typeof v === "number" ? (kind === "pw" ? "a number" : `the number ${v}`)
        : typeof v === "boolean" ? `the value ${v}` : Array.isArray(v) ? "a list" : "an object";
    return `The stored value is ${what}, not ${not}. ${act}`;
}
/** The signal of the notes of @p path: [{text, cls ("err" or "wrn"), id}], the last one first. */
export const notesOf = (p) => sig(notes, p, () => []);
/** The signal of the open explainer: {b (the button), pin, sheet, left, top} or null (help.js). */
export const xpl = signal(null);

/* the reference of the rules of input(): the document of the last draw of the form. A copy of a
   top-level key is made at the first input in it after the draw, before the input changes it */
const refs = new Map();
/** The value of @p path in the document of the last draw of the form (the reference of input()). */
export function refOf(path) {
    const top = path.split(".")[0];
    if (!refs.has(top)) refs.set(top, structuredClone(cfg[top]));
    return get({ [top]: refs.get(top) }, path);
}

/* the signals of @p path, of its keys (@p sub: the change can add or remove keys) and of its
   parents (only when a parent comes or goes, or with @p sub) again from the document */
function refresh(path, sub) {
    batch(() => {
        const s0 = keys.get(path);
        if (s0) s0.value = shown(get(cfg, path));
        /* the keys below the path: a walk of all the signals only when the change can add or remove keys */
        if (sub) { const pre = `${path}.`; keys.forEach((s, p) => { if (p.startsWith(pre)) s.value = shown(get(cfg, p)); }); }
        const ks = path.split(".");
        for (let n = ks.length - 1; n > 0; n--) {
            const p = ks.slice(0, n).join("."), s = keys.get(p);
            if (!s) continue;
            const v = get(cfg, p);
            if (sub || (v === undefined) !== (s.value === undefined)) s.value = shown(v);
        }
    });
}
/** renderForms(): a new reference for the rules, the signals from cfg, no note and no typed text stay. */
export function drawn() {
    refs.clear();
    batch(() => {
        keys.forEach((s, p) => { s.value = shown(get(cfg, p)); });
        notes.forEach((s) => { if (s.value.length) s.value = []; });
        typed.forEach((s) => { s.value = null; });
    });
}

/* remove the key; then each parent that is empty now and that the reference does not have. A list
   item goes with delete, as unset() of form.js: a hole between items gives null in JSON. No
   component can drop an item between others today; a list component must splice its items */
function drop(path) {
    const ks = path.split(".");
    for (let n = ks.length; n > 0; n--) {
        const o = n === 1 ? cfg : get(cfg, ks.slice(0, n - 1).join("."));
        if (!o || typeof o !== "object") break;
        const v = o[ks[n - 1]];
        const empty = n === ks.length || (v && typeof v === "object" && (Array.isArray(v) ? v.every((x) => x === undefined) : !Object.keys(v).length));
        if (!empty || (n < ks.length && refOf(ks.slice(0, n).join(".")) !== undefined)) break;
        delete o[ks[n - 1]];
    }
    refresh(path, true);
}
function put(path, v) { set(cfg, path, v); refresh(path, typeof v === "object"); }

/**
 * An input in the control of @p path: rule() against the document of the last draw of the form.
 * "keep" gives the value of that document again (also no key).
 */
export function input(path, kind, raw, def) {
    const r = refOf(path), [op, v] = rule(kind, raw, r, def);
    if (op === "put") put(path, v);
    else if (op === "drop" || r === undefined) drop(path);
    else put(path, structuredClone(r));
}

/** A component writes the value @p v into the key @p path (undefined: no key, as drop()). The
 *  reference of the key is taken first, as at an input. */
export function write(path, v) { refOf(path); if (v === undefined) drop(path); else put(path, v); }

/* the mounts of the components (mount() of ui.jsx) */
const mounts = new WeakSet();
/** mount() of ui.jsx: @p el is the mount of a component. */
export const addMount = (el) => { mounts.add(el); };
/** True for an element that a component draws: an element in a mount. A mount and the other
 *  containers of index.html are static: their data-perr keeps the error of its key in the DOM, also
 *  after a new draw of the form (#f-dt, #f-bk, #f-pfx, #f-sf). */
export const owned = (el) => { for (let p = el && el.parentElement; p; p = p.parentElement) if (mounts.has(p)) return true; return false; };
/** q8 of #310: true when the select @p el shows the option "(invalid value)" (data-inv): the
 *  control keeps the stored value until a selection. */
export const inv191 = (el) => !!el.selectedOptions[0]?.hasAttribute("data-inv");
/** note191(): a note at the control of @p path. */
export function addNote(path, text, cls) {
    const s = notesOf(path);
    s.value = [{ text, cls, id: `fm-c${++nnote}` }, ...s.value];
}
export function clearNotes() { batch(() => notes.forEach((s) => { if (s.value.length) s.value = []; })); }

/* the wiring of this part: main.js calls it first */
export function init() {
    options.debounceRendering = (f) => f();
}
