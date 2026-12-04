// Issue #311: esc(), for each value in an HTML text: the content of a dialog (ask() of dialog.js,
// also from actions.js and save.js), and the cards of firmware.js, maintenance.js and log.js
// (#334, part 2). The other modules have no HTML text; ESLint refuses innerHTML in them (#333).

export function esc(s){return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
