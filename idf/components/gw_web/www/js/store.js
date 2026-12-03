// Issue #312: the store of the Preact components: the configuration document (cfg of core.js),
// the errors and warnings of the last check (#191, #290) and the open explainer (#190). A
// component reads the store with useStore() and draws again after each change of the store.
//
// The modules that did not move use the same document and find the controls of the components
// by data-p, as before. The adapter between the two models is small:
//   - renderForms() (form.js) drops the errors, as it removed the error marks before #312;
//   - readForms() (form.js) does not read a control of a component (owned());
//   - note191() and clear191() (save.js) put an error of a component into the store (setErr,
//     clearErrs), not into its DOM;
//   - help.js keeps the explainer of a button in the store (setXpl), and the component
//     Explainer (ui.jsx) draws it;
//   - ip4Blur() (ip4.js) does not change a control of a component: the component does it.
// Preact draws at once (init below): a module that reads the DOM after a change finds the result.
import { options } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import { cfg } from "./core.js";
import { get, set } from "./fields.js";

let rev = 0, nerr = 0;
const subs = new Set();
/* the errors and warnings at the fields of the components: path -> {text, cls ("err" or "wrn"), id} */
const errs = new Map();
/* the open explainer: {k, t, b (the button), sheet, pin, left, top}, or null */
let xpl = null;

function notify() {
    rev++;
    subs.forEach((f) => f(rev));
}
/** The hook of a component: it draws again at each change of the store. */
export function useStore() {
    const [, setRev] = useState(rev);
    useLayoutEffect(() => {
        subs.add(setRev);
        return () => subs.delete(setRev);
    }, []);
    return rev;
}
/** True for an element in a part of the page that a component draws (its mount has data-c). */
export const owned = (el) => !!(el && el.closest && el.closest("[data-c]"));

/** The value of a key of the document; set() of fields.js writes it, and the components draw again. */
export const getKey = (path) => get(cfg, path);
export function setKey(path, v) {
    set(cfg, path, v);
    notify();
}
export function unsetKey(path) {
    const ks = path.split("."), o = get(cfg, ks.slice(0, -1).join("."));
    if (o) delete o[ks[ks.length - 1]];
    notify();
}
/** The document changed outside the components (for example the JSON tab, Discard or a load). */
export const touch = notify;

export const errOf = (path) => errs.get(path);
export function setErr(path, text, cls) {
    errs.set(path, { text, cls, id: `fm-c${++nerr}` });
    notify();
}
/** Remove the errors; @p draw false: renderForms() draws the components next. */
export function clearErrs(draw = true) {
    if (!errs.size) return;
    errs.clear();
    if (draw) notify();
}

export const xplOf = () => xpl;
export function setXpl(v) {
    xpl = v;
    notify();
}

/* the wiring of this part: main.js calls it first */
export function init() {
    options.debounceRendering = (f) => f();
}
