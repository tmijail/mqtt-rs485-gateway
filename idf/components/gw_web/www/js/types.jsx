// Issue #332, part 2: the card Device types (#213) with the template parameters (#276) as Preact
// components. A type has a name, a list of parameters and a tag list (the TagTable of tags.jsx).
// "Remove type" is disabled while devices use the type (decision of the product owner); the
// validation also refuses a device with a type that does not exist.
// + tag, x, Remove type, + parameter, x of a parameter, a new name of a type or a parameter and
// another type of a parameter go to the handlers of actions.jsx (data-add-tag, data-del-tag,
// data-del-dt, data-add-par, data-del-par, and the change of a field): the change,
// renderForms(). The header of a type row and its summary follow the signals (RowHead of ui.jsx).
import { useComputed } from "@preact/signals";
import { $ } from "./core.js";
import { ccApply, ccSt, plur, typeOpen, typeSave } from "./cards.js";
import { keyOf, notesOf, refOf, textOf } from "./store.js";
import { Control, Field, mount, Notes, noteAttrs, Qi, RowHead, rowApply, rowName, rowOf } from "./ui.jsx";
import { TagTable, tblUpd } from "./tags.jsx";
import { dtNames, dtNamesDrawn, PMAX, ptype, PTYPES } from "./types.js";

/* the open state of each type row (typeOpen of cards.js: closed by default; a new name of a type
   changes typeOpen only at the change of the field); renderTypes() makes the map again */
let opens = new Map();
const openOf = (j) => rowOf(opens, j, (k) => typeOpen.has(dtNamesDrawn()[k]));
/** #213: open or close the type row @p j; @p save keeps the state in typeOpen (cards.js). */
export function dtApply(j, open, save) {
    /* a closed row also drops the names that no type of the draw has: the old name that a new name of
       the type keeps for Discard (#362), and the names of removed types */
    if (save && !open) { const ns = dtNamesDrawn(); typeOpen.forEach((n) => { if (!ns.includes(n)) typeOpen.delete(n); }); }
    rowApply(openOf(j), open, save && { set: typeOpen, open: true, name: textOf(`device_types.${j}.name`), save: typeSave });
    /* the shade of all the tables: a TagTable does not draw again when the row opens */
    if (open) tblUpd();
}

/* the devices that use the type @p j, with their live names (#362): the devices and their types of
   the document of the draw (the field Device type of a device keeps the type of the draw until the
   handler of actions.jsx draws the form again), and the name of the type of the draw */
function typeUsers(j) {
    const n = dtNamesDrawn()[j] ?? "", ds = refOf("devices");
    return n === "" || !Array.isArray(ds) ? [] : ds.flatMap((d, i) => (d && typeof d === "object" && d.type != null && String(d.type) === n ? [textOf(`devices.${i}.name`) || `Device ${i + 1}`] : []));
}

/* the header of a type row (data-tcc) with its summary: the number of tags and the devices of the
   type; only this part draws again at each input in the name */
function TypeHead({ j }) {
    const name = textOf(`device_types.${j}.name`), a = keyOf(`device_types.${j}.tags`).value, u = typeUsers(j);
    const sum = `${plur(Array.isArray(a) ? a.length : 0, "tag")} · used by ${u.join(", ") || "no device"}`;
    return <RowHead attr="data-tcc" i={j} body={`tbody-${j}`} title={name || `Type ${j + 1}`} open={openOf(j).value} sum={sum} />;
}

function TypeRow({ j }) {
    const u = typeUsers(j), open = openOf(j).value;
    return <div class="card" data-dt={j} id={`dt-${j}`}>
        <TypeHead j={j} />
        <div class={open ? "dbody" : "dbody hidden"} id={`tbody-${j}`}>
            <div class="grid"><Field path={`device_types.${j}.name`} label="Name" kind="str" ml={39} help="tname" /></div>
            <div class="used">{u.length ? `Used by ${plur(u.length, "device")}: ${u.join(", ")}` : "Used by no device"}</div>
            <Params j={j} />
            <TagTable base={`device_types.${j}`} />
            <div class="row" style="margin-top:10px">
                <button data-add-tag={`device_types.${j}`}>+ tag</button>
                <button data-del-dt={j} disabled={u.length > 0} aria-describedby={u.length ? `dtu-${j}` : undefined}>Remove type</button>
                {u.length > 0 && <span class="mut" id={`dtu-${j}`}>{`Used by ${plur(u.length, "device")}. Give them another type first.`}</span>}
            </div>
        </div>
    </div>;
}

/* #276: the parameters of the type @p j: a list of {name, type, default}, a maximum of PMAX. The
   field Default follows the type of the parameter; a type that the parser refuses shows as
   "(invalid value)" (q8 of #310), and its default is a text field */
function Params({ j }) {
    /* the list draws again only when the number of parameters changes */
    const b = `device_types.${j}.params`, n = useComputed(() => { const a = keyOf(b).value; return Array.isArray(a) ? a.length : 0; }).value, ns = notesOf(b).value;
    return <>
        <div class="sect"><span class="lbl">Parameters<Qi k="params" t="Parameters" /></span></div>
        <p class="snote">Fixed values of each device of the type, for example the manufacturer. The gateway sends them in the birth messages.</p>
        {n ? <div data-perr={b} tabIndex={-1} {...noteAttrs(ns, "pars")}>
            <div class="prow phd" aria-hidden="true"><span>Parameter</span><span>Type</span><span>Default</span><span /></div>
            {[...Array(n)].map((_, k) => <Param j={j} k={k} />)}
        </div> : <p style="font-size:13px;margin:6px 0 0" data-perr={b} tabIndex={-1} {...noteAttrs(ns, "mut")}>This type has no parameters.</p>}
        <Notes ns={ns} />
        <div class="row" style="margin-top:10px"><button data-add-par={j} disabled={n >= PMAX}>+ parameter</button><span class="cnt">{`${n} of ${PMAX}`}</span></div>
        <div class="sect">Tags</div>
    </>;
}
/* #379: the controls of a row have the name of the parameter in their names ("Type of Rated kW",
   "Remove the parameter Rated kW"), or its number while it has no name ("Type of parameter 2",
   "Remove the parameter 2"). The name field always has the number ("Name of parameter 2") */
function Param({ j, k }) {
    const p = (f) => `device_types.${j}.params.${k}.${f}`, [ty, known] = ptype(keyOf(p("type")).value);
    const { nm, of } = rowName(keyOf(p("name")).value, "parameter", k);
    return <div class="prow">
        <label><span class="pl">Parameter</span><Control path={p("name")} kind="str" ml={39} aria={`Name of parameter ${k + 1}`} lbl="Parameter" /></label>
        <label><span class="pl">Type</span><Control path={p("type")} kind="sel" opts={PTYPES} aria={`Type of ${of}`} lbl="Type" /></label>
        <label><span class="pl">Default</span><Control path={p("default")} kind={ty === "bool" ? "bool" : ty === "string" ? "str" : "num"} ml={ty === "string" ? 63 : undefined} aria={`Default of ${of}`} lbl="Default" anyType={!known} /></label>
        <button type="button" data-del-par={`${j}|${k}`} aria-label={`Remove the parameter ${nm ?? k + 1}`}>x</button>
    </div>;
}

function Types() {
    /* the card draws again only when the number of types changes */
    const n = useComputed(() => { const a = keyOf("device_types").value; return Array.isArray(a) ? a.length : 0; }).value;
    return <>
        {n ? <p class="mut" style="font-size:12.5px;margin:0 0 8px">A device type holds the tag list one time. Each device of the type uses these tags.</p>
            : <div class="empty">No device types. A device type holds the tag list one time for devices of the same model. A device can also have its own tags, with no type.</div>}
        {[...Array(n)].map((_, j) => <TypeRow j={j} />)}
    </>;
}

/** renderForms() (form.js): draw the card again from the document. Without types the card opens,
 *  if the user did not close it. */
export function renderTypes() {
    const ns = dtNames();
    opens = new Map();
    mount($("#f-dt"), <Types />);
    const c = $("#dt-card");
    if (!ns.length && ccSt.dtypes === undefined && c && !c.classList.contains("open")) ccApply(c, true);
}
