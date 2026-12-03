// Issue #312: the store of the Preact components, with the signals of @preact/signals: a signal
// for each key that a component shows, a signal for the notes (#191: the errors and warnings) of
// each key, and one signal for the open explainer (#190). A component that reads a signal draws
// again only when that signal changes.
//
// The document stays the object cfg of core.js; main.js gives it with bind(). This module
// imports nothing from the other modules (ESLint), so it is the bottom of the import graph.
// The adapter to the modules that did not move:
//   - renderForms() (form.js) calls drawn(): the reference of the rules below, the signals of
//     the keys from cfg, and no notes;
//   - readForms() (form.js) does not read a control of a component (owned());
//   - note191() and clear191() (save.js) call addNote() and clearNotes();
//   - help.js publishes the open explainer in xpl;
//   - ip4Blur() (ip4.js) does not change a control of a component: the component does it.
// Preact draws at once (init below): a module that reads the DOM after a change finds the result.
import { options } from "preact";
import { batch, signal } from "@preact/signals";

/* the path access of the document ("." before an array index); fields.js exports them too */
export function get(o, p) { return p.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o); }
export function set(o, p, v) {
    const ks = p.split(".");
    let a = o;
    ks.slice(0, -1).forEach((k, i) => { if (a[k] == null || typeof a[k] !== "object") a[k] = /^\d+$/.test(ks[i + 1]) ? [] : {}; a = a[k]; });
    a[ks[ks.length - 1]] = v;
}

let doc = () => ({}), snap = {}, nnote = 0;
/** The number of draws of the form (a signal): a control drops its typed text at a new draw, and
 *  each control draws again (@preact/signals skips a component whose props and signals stay). */
export const gen = signal(0);
/** readForms() and renderForms() of form.js, for x and + of a list (bind of main.js). */
export const form = { read() {}, render() {} };
/** main.js: @p o = {doc: a function that gives cfg, read: readForms, render: renderForms}. */
export function bind(o) { doc = o.doc; form.read = o.read; form.render = o.render; }

const keys = new Map(), notes = new Map();
const sig = (m, p, init) => { let s = m.get(p); if (!s) m.set(p, (s = signal(init()))); return s; };
/* a list or an object goes into its signal as a copy: a change in place (x or + of a list) then
   also changes the signal */
const shown = (v) => (Array.isArray(v) ? v.slice() : v && typeof v === "object" ? { ...v } : v);
/** The signal of the value of the key @p path in the document. */
export const keyOf = (p) => sig(keys, p, () => shown(get(doc(), p)));
/** The signal of the notes of @p path: [{text, cls ("err" or "wrn"), id}], the last one first. */
export const notesOf = (p) => sig(notes, p, () => []);
/** The signal of the open explainer: {b (the button), pin, sheet, left, top} or null (help.js). */
export const xpl = signal(null);

/* the signals of @p path, of its parents and (@p sub) of its keys again from the document */
function refresh(path, sub) {
    batch(() => keys.forEach((s, p) => {
        if (p === path || path.startsWith(`${p}.`) || (sub && p.startsWith(`${path}.`))) s.value = shown(get(doc(), p));
    }));
}
/** renderForms(): the document of this draw is the reference of the rules, and no note stays. */
export function drawn() {
    snap = structuredClone(doc());
    batch(() => {
        gen.value++;
        keys.forEach((s, p) => { s.value = shown(get(doc(), p)); });
        notes.forEach((s) => { if (s.value.length) s.value = []; });
    });
}

/* remove the key; then each parent that is empty now and that the reference does not have */
function drop(path) {
    const ks = path.split(".");
    for (let n = ks.length; n > 0; n--) {
        const p = ks.slice(0, n).join("."), o = get(doc(), ks.slice(0, n - 1).join(".")) ?? (n === 1 ? doc() : undefined);
        if (!o || typeof o !== "object") break;
        const v = o[ks[n - 1]];
        const empty = n === ks.length || (v && typeof v === "object" && (Array.isArray(v) ? v.every((x) => x === undefined) : !Object.keys(v).length));
        if (!empty || (n < ks.length && get(snap, p) !== undefined)) break;
        delete o[ks[n - 1]];
    }
    refresh(path, true);
}
function put(path, v) { set(doc(), path, v); refresh(path, typeof v === "object"); }
/* the value of the reference again (also no key) */
function restore(path) { const r = get(snap, path); if (r === undefined) drop(path); else put(path, structuredClone(r)); }

/** The value of the option "(invalid value)" of a sel (#167). */
export const INV = "\u0000inv";
/**
 * An input in the control of @p path: the rules of readForms() (form.js) for each kind, against
 * the document of the last draw of the form. @p raw: the checked state of a "bool", the text of a
 * "str", "pw" or "int", the value of a "sel" (INV for "(invalid value)"). @p def: the default of
 * the parser (the form adds no key while the default stays).
 */
export function input(path, kind, raw, def) {
    const r = get(snap, path);
    if (kind === "int") { if (raw.trim() === "") drop(path); else put(path, Number(raw)); return; }
    const keep = kind === "bool" ? r === undefined && raw === !!def
        : kind === "sel" ? raw === INV || (r != null && raw === r) || (r === undefined && def !== undefined && raw === def)
        : raw === "" && r === undefined;
    if (keep) restore(path);
    else if (kind === "sel" && raw === "") drop(path);
    else put(path, raw);
}

/** True for an element in a part of the page that a component draws (its mount has data-c). */
export const owned = (el) => !!(el && el.closest && el.closest("[data-c]"));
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
