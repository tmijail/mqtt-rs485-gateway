// Issue #332: the tag table (#189) of a device and of a device type (#213) as a Preact component.
// A row has the frequent fields; "More (n)" opens a details row with the other fields (n = the
// fields with a value). The details row shows only the fields that apply to the type of the tag
// (#202, #221), the placeholders of Write min and Write max tell if the tag is writable (#196),
// and Bit width gives the bits. The table scrolls in its box on a narrow screen: the Tag column
// stays at the left, the details row stays in view, a shade shows more columns.
// + tag, x and the removal of a device or a type go to tagOps() of actions.jsx (data-add-tag,
// data-del-tag): the change, renderForms().
import { batch, useComputed } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";
import { AREA, TYPE, WO } from "./core.js";
import { keyOf, notesOf, shownOf, sig, textOf } from "./store.js";
import { Control, Field, Notes, noteAttrs, Qi, rowName } from "./ui.jsx";

const TCOL = [["name", "Tag", "tag"], ["area", "Area", "area"], ["address", "Address", "addr"], ["type", "Type", "type_t"], ["word_order", "Word order", "wo"], ["scale", "Scale", "scale"], ["units", "Units", "units"], ["writable", "Writable", "wr"]];
const TDET = [["offset", "Offset", "offs"], ["deadband", "Deadband", "db"], ["eng_low", "Eng. low", "englo"], ["eng_high", "Eng. high", "enghi"], ["write_min", "Write min", "wmin"], ["write_max", "Write max", "wmax"], ["bit_offset", "Bit offset", "bit"], ["bit_width", "Bit width", "bitw"], ["length", "Length (registers)", "len"], ["scan", "Scan", "scan"]];
/* the control of each key: {kind, opts, def (the default option of a sel), ml, ph} */
const TK = {
    name: { kind: "str", ml: 39 }, area: { kind: "sel", opts: AREA }, address: { kind: "int" }, type: { kind: "sel", opts: TYPE },
    word_order: { kind: "sel", opts: WO, def: "big" }, scale: { kind: "num" }, units: { kind: "str", ml: 15 }, writable: { kind: "bool" },
    offset: { kind: "num" }, deadband: { kind: "num" }, eng_low: { kind: "num" }, eng_high: { kind: "num" }, write_min: { kind: "num" }, write_max: { kind: "num" },
    bit_offset: { kind: "int", ph: "0-15" }, bit_width: { kind: "int", ph: "1-16" }, length: { kind: "int", ph: "1-16" }, scan: { kind: "sel", opts: ["fast", "slow"], def: "fast" },
};
/* the fields of the details row that apply to a tag (gw_config.c); a field with a value stays, so
   that its error shows. Bit offset and Bit width: a bool or uint16 tag in holding or input */
const TAPPLY = { offset: (t) => t.num, eng_low: (t) => t.num, eng_high: (t) => t.num, write_min: (t) => t.num, write_max: (t) => t.num,
    deadband: (t) => !t.blob, bit_offset: (t) => t.reg, bit_width: (t) => t.reg, length: (t) => t.blob, scan: () => true };
/* the first field of the second line of the details row */
const NL = ["bit_offset", "bit_width", "length", "scan"];

/* the open details rows: a signal for each key "<base>|<k>", so that More draws only its row (a
   removal of a tag, a device or a type closes them all) */
const detOpen = new Map();
const detOf = (key) => sig(detOpen, key, () => false);
/* the shade of the table of the row: the details row changes the width of the table */
function setDet(key, open) {
    detOf(key).value = open;
    const b = document.querySelector(`[data-more="${key}"]`);
    if (b) tblUpd(b.closest(".tw"));
}
/** Open the details row of the tag @p key ("<base>|<k>"); revealField() of tags.js calls it. */
export function openDet(key) { if (!detOf(key).value) setDet(key, true); }

/* what the control of the key @p f of the tag shows (shownOf() and textOf() of store.js) */
const shown = (p, f) => { const c = TK[f]; return c.kind === "sel" || c.kind === "bool" ? shownOf(p, c.kind, c.opts, c.def) : textOf(p); };

/** #191: the notes of the tag list (data-perr) after the table. A new draw of the table (a note
 *  changes its classes) updates its shade; after the mount, renderForms() updates all the
 *  tables at one time. */
export function TagTable({ base }) {
    /* the table draws again only when the number of tags changes, not at each change of a tag */
    const P = `${base}.tags`, n = useComputed(() => { const a = keyOf(P).value; return Array.isArray(a) ? a.length : 0; }).value, ns = notesOf(P).value, tw = useRef(null), drawn = useRef(false);
    useLayoutEffect(() => { if (drawn.current) tblUpd(tw.current); drawn.current = true; });
    return <>
        <p class="tnote hidden">Push the table to the side for more columns.</p>
        <div ref={tw} data-perr={P} tabIndex={-1} {...noteAttrs(ns, "tw")}>
            <div class="tbox"><table class="tags">
                <colgroup>{TCOL.map(() => <col />)}<col /></colgroup>
                <tbody>
                    <tr>{TCOL.map(([, l, h]) => <th><span class="lbl">{l}<Qi k={h} t={l} /></span></th>)}<th /></tr>
                    {[...Array(n)].map((_, k) => <TagRow base={base} k={k} />)}
                </tbody>
            </table></div>
            <div class="fade" aria-hidden="true" />
        </div>
        <Notes ns={ns} />
    </>;
}

function TagRow({ base, k }) {
    const p = (f) => `${base}.tags.${k}.${f}`, key = `${base}|${k}`, id = `det-${base.replace(".", "-")}-${k}`, open = detOf(key).value;
    const ty = shown(p("type"), "type"), ar = shown(p("area"), "area"), t = { blob: ty === "string" || ty === "bytes" };
    t.num = ty !== "bool" && !t.blob;
    t.reg = (ty === "bool" || ty === "uint16") && (ar === "holding" || ar === "input");
    /* the fields of the details row with a value; a select always shows one */
    const has = Object.fromEntries(TDET.map(([f]) => { const v = shown(p(f), f); return [f, typeof v === "string" && v.trim() !== ""]; }));
    const cnt = TDET.filter(([f]) => has[f]).length, ph = shown(p("writable"), "writable") !== false ? "no limit" : "writable only";
    /* #379: the controls of the row have the name of the tag in their names ("Address of Flow"), or its
       number while it has no name; the name field always has the number ("Name of tag 2") */
    const { nm, of } = rowName(keyOf(p("name")).value, "tag", k);
    let nl = false;
    const det = TDET.map(([f, l, h]) => {
        const on = TAPPLY[f](t) || has[f], first = on && !nl && NL.includes(f);
        if (first) nl = true;
        /* plain calls, not components: the row already draws again at each change of these values */
        return Field({ path: p(f), label: l, aria: `${l} of ${of}`, lbl: l, help: h, cls: [on ? "" : "hidden", first ? "nl" : ""].filter(Boolean).join(" "), ...TK[f],
            ph: f === "write_min" || f === "write_max" ? ph : TK[f].ph, children: f === "bit_width" && bitHint(p) });
    });
    return <>
        <tr>
            {TCOL.map(([f, l]) => { const c = TK[f]; return <td class={c.kind === "bool" ? "chk" : undefined}><Control path={p(f)} {...c} aria={f === "name" ? `Name of tag ${k + 1}` : `${l} of ${of}`} lbl={l} /></td>; })}
            <td>
                <button type="button" class="more" data-more={key} aria-label={`More${cnt ? ` (${cnt})` : ""} of ${of}`} aria-expanded={String(open)} aria-controls={id} onClick={() => setDet(key, !open)}>
                    {`${open ? "▾" : "▸"} More${cnt ? ` (${cnt})` : ""}`}
                </button>
                <button type="button" data-del-tag={key} aria-label={`Remove the tag ${nm ?? k + 1}`}>x</button>
            </td>
        </tr>
        <tr class={open ? "det" : "det hidden"} id={id}><td colSpan={9}><div class="dgrid">{det}</div></td></tr>
    </>;
}

/* #202: Bit width gives the bits and the values of the field */
function bitHint(p) {
    const o = textOf(p("bit_offset")).trim(), n = textOf(p("bit_width")).trim(), a = +o, b = +n;
    const ok = /^\d+$/.test(o) && /^\d+$/.test(n) && b >= 2 && b <= 16 && a + b <= 16;
    return <span class={ok ? "hint" : "hint hidden"} id={`h-i-${p("bit_width")}`}>{ok ? `Bits ${a} to ${a + b - 1}: values 0 to ${2 ** b - 1}` : ""}</span>;
}

/** The shade and the note of a table that scrolls in its box (all the tables without @p tw). */
export function tblUpd(tw) {
    /* the reads of all the tables first, then the writes. Two passes: a note that shows can add a
       scrollbar to the page, and the widths of the second pass see it */
    const ws = [...(tw ? [tw] : document.querySelectorAll(".tw"))], box = (w) => w.firstElementChild;
    ws.map((w) => box(w).scrollWidth > box(w).clientWidth + 1).forEach((s, i) => ws[i].previousElementSibling.classList.toggle("hidden", !s));
    ws.map((w) => { const b = box(w); return [b.scrollWidth, b.clientWidth, b.scrollLeft]; }).forEach(([sw, cw, sl], i) => {
        ws[i].classList.toggle("scr", sw > cw + 1 && sl + cw < sw - 1);
        ws[i].style.setProperty("--bw", cw + "px");
    });
}

/** A removal of a tag, a device or a type closes the details rows (tagOps() of actions.jsx). */
export function closeDets() { batch(() => detOpen.forEach((s) => { s.value = false; })); }
