// Issue #312: the card Time (ntp.servers) as a Preact component, the trial of a frontend framework.
// JSX escapes each value: no esc() and no HTML text. The state stays the document (cfg) of the
// page, as for the other cards: renderTime() draws the card from cfg, and x and + change cfg and
// draw the card again. readForms() first takes the typed values of the form into cfg.
import { render } from "preact";
import { $, cfg } from "./core.js";
import { get, set } from "./fields.js";
import { readForms } from "./form.js";

const P = "ntp.servers", MAX = 3, DEF = "pool.ntp.org";

/* #190: the (?) button of an explainer; help.js opens the explainer of each button.qi */
export const Qi = ({ k, t }) => (
    <button type="button" class="qi" data-x={k} data-t={t} aria-label={`About ${t}`} aria-expanded="false" aria-controls="xpl">?</button>
);

/* a key for each row: Preact keeps the elements of a row (and the error of #191 next to its
   field) with the row, also when a row before it goes away */
let keys = [], next = 0;

/* #201 #221: a row for each server, x removes it, + adds an empty row (an empty row is an error at
   its field, #191). Without the key, one empty row shows the default of the parser, and the form
   adds no key. The last row stays: its x is disabled. */
function TimeCard({ servers, edit }) {
    const rows = servers ?? [""];
    return (
        <div class="fld" data-perr={P} tabIndex={-1}>
            <span class="lbl"><span id="l-ntp">SNTP servers</span><Qi k="ntp" t="SNTP servers" /></span>
            <div class="lst" role="group" aria-labelledby="l-ntp">
                {rows.map((v, i) => (
                    <div class="lrow" key={keys[i]}>
                        <span class="num">{i + 1}</span>
                        <input id={`i-${P}.${i}`} data-p={`${P}.${i}`} data-k="str" aria-label={`SNTP server ${i + 1}`}
                            maxLength={127} placeholder={servers ? undefined : `${DEF} (default)`} value={v} />
                        <button type="button" aria-label={`Remove the server ${i + 1}`} disabled={rows.length < 2}
                            onClick={() => edit((a) => { a.splice(i, 1); keys.splice(i, 1); })}>x</button>
                    </div>
                ))}
            </div>
            <div class="row ladd">
                <button type="button" disabled={rows.length >= MAX} onClick={() => edit((a) => a.push(""), true)}>+ server</button>
                {rows.length >= MAX && <span class="hint">3 servers at most.</span>}
            </div>
        </div>
    );
}

/* x and +: the typed values into cfg, the change, then the card again; + gives the focus to the
   new row */
function edit(change, focus) {
    readForms();
    let a = get(cfg, P);
    if (!Array.isArray(a)) set(cfg, P, (a = [DEF]));
    change(a);
    renderTime();
    if (focus) $("#f-ntp .lrow:last-child input").focus();
}

export function renderTime() {
    const a = get(cfg, P), servers = Array.isArray(a) ? a : undefined, n = servers ? servers.length : 1;
    while (keys.length < n) keys.push(next++);
    keys.length = n;
    render(<TimeCard servers={servers} edit={edit} />, $("#f-ntp"));
}
