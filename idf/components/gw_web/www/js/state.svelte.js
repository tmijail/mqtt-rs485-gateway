// Issue #312: the state of the form in Svelte 5. The modules without Svelte read and write the
// same objects: core.js gives cfg = ui.doc (setCfg), and bridge.js is their adapter.
//   doc    the configuration document (cfg of core.js), a deep $state: a change shows at once in
//          each component that reads it
//   notes  the errors and warnings of the last check at a field of a component (#191 #290):
//          {path: {text, cls: "err" or "wrn", id}}, path = data-p or data-perr of the field
//   xpl    the open explainer (#190): {el: its (?) button, key: of HELP, title, sheet, left, top}
//          or null; Explainer.svelte shows it, help.js opens and closes it
export const ui = $state({ doc: null, notes: {}, xpl: null });
