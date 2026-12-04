// Issue #311: esc(), for each value in an HTML text: the content of a dialog (ask() of dialog.js,
// also from actions.js, save.js and status.jsx), firmware.js, maintenance.js and log.js. #333: the cards of the
// Configuration tab have no HTML text (Preact components); ESLint refuses innerHTML in the modules
// other than dialog.js and those of the two tabs.

export function esc(s){return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
