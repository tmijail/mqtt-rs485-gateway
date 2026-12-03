// Issue #312: the adapter between the components of Svelte (state.svelte.js) and the modules
// without Svelte. It is the cost of the two models on one page: remove it when no card is left
// outside Svelte. A control of a component has the attribute data-own: readForms() does not read
// it, and save.js gives its error to the state (own191), not to the DOM.
import { flushSync, mount, unmount } from "svelte";
import { ui } from "./state.svelte.js";

export const owned = (el) => !!el && el.dataset.own !== undefined;
let n191 = 0;
/* #191: the error or the warning of @el (a control of a component) goes into the state */
export function own191(el, text, cls) {
    ui.notes[el.dataset.p ?? el.dataset.perr] = { text, cls, id: `fs${++n191}` };
    flushSync();
}
/* the errors at the fields of the components go away (clear191, a new renderForms) */
export function ownClear() {
    ui.notes = {};
    flushSync();
}
/* mount @Comp into @target again: renderForms() makes each card again from the document */
const apps = new Map();
export function remount(target, Comp) {
    const old = apps.get(target);
    if (old) unmount(old);
    apps.set(target, mount(Comp, { target }));
}
