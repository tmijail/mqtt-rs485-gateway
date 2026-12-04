// Issue #311: esc(), for each value in an HTML text: the HTML of the dialogs (ask() of dialog.js)
// and of the tabs Status and Maintenance. #333: the form has no HTML text (the Preact components
// of the Configuration tab); ESLint refuses innerHTML in its modules.

export function esc(s){return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
