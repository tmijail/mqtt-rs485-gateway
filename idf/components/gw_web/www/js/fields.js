// Issue #311: esc(), for each value in an HTML text: the content of a dialog (ask() of dialog.js),
// from the modules that call it. The cards have no HTML text (#333, #334); ESLint refuses
// innerHTML in each module except dialog.js.

export function esc(s){return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
