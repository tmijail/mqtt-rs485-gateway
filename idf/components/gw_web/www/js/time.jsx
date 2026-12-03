// Issue #312: the card Time (ntp.servers) as a Preact component. The rows and the notes come
// from the signals of store.js; each row is a Control of ui.jsx.
import { $, cfg } from "./core.js";
import { form, keyOf, notesOf, set } from "./store.js";
import { Control, mount, Notes, noteAttrs, Qi } from "./ui.jsx";

const P = "ntp.servers", MAX = 3, DEF = "pool.ntp.org";

/* #201 #221: a row for each server, x removes it, + adds an empty row (an empty row is an error at
   its field, #191). Without the key, one empty row shows the default of the parser, and the form
   adds no key. The last row stays: its x is disabled. */
function TimeCard() {
    const a = keyOf(P).value, ns = notesOf(P).value, servers = Array.isArray(a) ? a : undefined, rows = servers ?? [""];
    return <>
        <div data-perr={P} tabIndex={-1} {...noteAttrs(ns, "fld")}>
            <span class="lbl"><span id="l-ntp">SNTP servers</span><Qi k="ntp" t="SNTP servers" /></span>
            <div class="lst" role="group" aria-labelledby="l-ntp">
                {rows.map((_, i) => (
                    <div class="lrow">
                        <span class="num">{i + 1}</span>
                        <Control path={`${P}.${i}`} kind="str" aria={`SNTP server ${i + 1}`} ml={127}
                            ph={servers ? undefined : `${DEF} (default)`} />
                        <button type="button" aria-label={`Remove the server ${i + 1}`} disabled={rows.length < 2}
                            onClick={() => edit((l) => l.splice(i, 1))}>x</button>
                    </div>
                ))}
            </div>
            <div class="row ladd">
                <button type="button" disabled={rows.length >= MAX} onClick={() => edit((l) => l.push(""), true)}>+ server</button>
                {rows.length >= MAX && <span class="hint">3 servers at most.</span>}
            </div>
        </div>
        <Notes ns={ns} />
    </>;
}

/* x and +: the change, then the full form again, as before #312: the other cards draw again from
   cfg (readForms() first takes their typed values), and no error mark of a field stays. + gives
   the focus to the new row. readForms() and renderForms() come from form.js through store.js
   (form): an import of form.js would close a cycle of imports */
function edit(change, focus) {
    form.read();
    let a = cfg.ntp?.servers;
    if (!Array.isArray(a)) set(cfg, P, (a = [DEF]));
    change(a);
    form.render();
    if (focus) $("#f-ntp .lrow:last-child input").focus();
}

export const renderTime = () => mount($("#f-ntp"), <TimeCard />);
