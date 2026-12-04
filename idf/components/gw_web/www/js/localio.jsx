// Issue #331: the card Local I/O (#210 #211 #217 #218 #221) as Preact components. Its tables
// write local_io.di, do_failsafe, do_pulse_ms, rules (two columns of the DO table: one rule for
// each DO), fast_counters, run_hours and buzzer.alarms. At each change, lioWrite() writes these
// keys again from the document of the last draw of the form (refOf() of store.js) and the
// controls: a key changes only where a control differs from that document, so the form alone
// gives no change (#310, decision A1).
import { batch, computed, signal } from "@preact/signals";
import { $, cfg } from "./core.js";
import { get, INV, inv191, notesOf, refOf, typeNote, write } from "./store.js";
import { Field, mount, Noted, Qi, Select, withType } from "./ui.jsx";

const SAFE = ["off", "on", "hold"], MODE = ["follow", "invert", "toggle"];
const ALARMS = [["config_error", "Configuration rejected"], ["mqtt_down", "No MQTT session"], ["device_offline", "Device offline"]];
/* the defaults of gw_config.c for an absent key of Local I/O; MAX_FAST: the PCNT units */
const DEF = { deb: 20, pulse: 0, glitch: 1000 }, MAX_FAST = 4;
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const arr = (o, k) => (o && Array.isArray(o[k]) ? o[k] : []);
const lioObj = (v) => (v && typeof v === "object" ? v : {});

/* the values that the controls show for the document @p l (local_io): the first rule of a DO and
   the first fast counter of a DI */
function lioEff(l) {
    const di = arr(l, "di"), fs = arr(l, "do_failsafe"), pu = arr(l, "do_pulse_ms"), fc = arr(l, "fast_counters"), rh = arr(l, "run_hours"), ru = arr(l, "rules"), m = { di: [], dout: [] };
    for (let i = 0; i < 8; i++) {
        const d = isObj(di[i]) ? di[i] : {}, f = fc.find((x) => x && x.di === i + 1), r = ru.find((x) => x && x.do === i + 1);
        m.di.push({ invert: d.invert ?? false, deb: d.debounce_ms ?? DEF.deb, fast: !!f, glitch: f ? (f.glitch_ns ?? DEF.glitch) : DEF.glitch, rh: rh.includes(`DI/${i + 1}`) });
        m.dout.push({ safe: fs[i] ?? "off", pulse: pu[i] ?? DEF.pulse, rule: r ? r.di : 0, mode: r ? (r.mode ?? "follow") : "follow", rh: rh.includes(`DO/${i + 1}`) });
    }
    m.alarms = arr(lioObj(l.buzzer), "alarms");
    return m;
}

/* a channel number of the board, 1 to 8 */
const chOk = (v) => Number.isInteger(v) && v >= 1 && v <= 8;
/* the options of the selects: [value, text]; ok(v): the parser takes the value v */
const RULES = [["0", "none"], ...[...Array(8)].map((_, k) => [String(k + 1), `DI ${k + 1}`])];
const SEL = {
    safe: { opts: SAFE.map((x) => [x, x]) },
    rule: { opts: RULES, ok: (v) => v === 0 || chOk(v) },
    mode: { opts: MODE.map((x) => [x, x]) },
};
const selOk = (k, v) => (SEL[k].ok ? SEL[k].ok(v) : SEL[k].opts.some(([x]) => x === String(v)));

/* base: the values of the document at the draw of the form; st: the state of the controls (the
   text of a field, the value of a select or INV for "(invalid value)", the state of a checkbox) */
let base = lioEff({});
function stateOf(m) {
    const sel = (k, v) => (selOk(k, v) ? String(v) : INV);
    return {
        /* #373: an invert that is not true or false is null (the checkbox shows neither); A1: it stays */
        di: m.di.map((d) => ({ inv: typeof d.invert === "boolean" ? d.invert : null, deb: String(d.deb), cnt: d.fast ? "fast" : "deb", gl: String(d.glitch), rh: d.rh })),
        dout: m.dout.map((d) => ({ safe: sel("safe", d.safe), pulse: String(d.pulse), rule: sel("rule", d.rule), mode: sel("mode", d.mode), rh: d.rh })),
        al: ALARMS.map(([k]) => k).filter((k) => m.alarms.includes(k)),
    };
}
/* the value of the select @p k of DO @p i as the DOM gives it */
const st = signal(stateOf(base));
const selVal = (s, i, k) => (s.dout[i][k] === INV ? String(base.dout[i][k]) : s.dout[i][k]);
const ruleOn = (s, i) => selVal(s, i, "rule") !== "0";
/** The summary of the card (cards.js): the number of rules and of fast counters. */
export function lioCounts() {
    const s = st.value;
    return { rules: s.dout.filter((_, i) => ruleOn(s, i)).length, fast: s.di.filter((d) => d.cnt === "fast").length };
}

const okIn = (k) => (x) => isObj(x) && chOk(x[k]), okDo = okIn("do"), okDi = okIn("di");
/* the run hours channels, in the order of the list that the form adds */
const CH = ["DI", "DO"].flatMap((g) => [...Array(8)].map((_, i) => `${g}/${i + 1}`));
/* the keys of the document that the tables write; buzzer.alarms is apart */
const KEYS = ["di", "do_failsafe", "do_pulse_ms", "rules", "fast_counters", "run_hours"];

/* write the keys of the tables from the reference document and the state @p s of the controls */
function lioWrite(s) { batch(() => {
    st.value = s;
    const l0 = lioObj(refOf("local_io")), e = base, l = structuredClone(l0);
    const num = (v) => (v.trim() === "" ? undefined : Number(v));
    const at = (k, i, fill) => { if (!Array.isArray(l[k])) l[k] = []; while (l[k].length <= i) l[k].push(fill()); return l[k]; };
    /* q9 of the decisions of #310: an empty field is the default of the parser (debounce 20 ms, pulse
       0, glitch filter 1000 ns). It adds no entry. On a key that the document has, it removes the key;
       a pulse is an item of a list by position, so it becomes 0.
       The form never changes a value alone: a field that still shows the stored value gives that value
       ("20" as a text, a number that is not valid, "yes" for invert) */
    const di0 = arr(l0, "di"), pu0 = arr(l0, "do_pulse_ms"), hasDeb = (i) => isObj(di0[i]) && "debounce_ms" in di0[i];
    /* #373: a field that the user typed in (@p typed) gives a number, also the text of a stored text again */
    const nv = (t, stored, empty, typed) => {
        if (!typed && t === String(stored)) return stored;
        const n = num(t);
        return n === undefined ? empty : Number.isNaN(n) ? t : n;   /* a typed text that is not a number stays a text */
    };
    const u = {
        di: s.di.map((d, i) => {
            const x = e.di[i];
            return { invert: d.inv === null ? x.invert : d.inv, deb: nv(d.deb, x.deb, hasDeb(i) ? undefined : DEF.deb, d.tk?.deb), fast: d.cnt === "fast", glitch: nv(d.gl, x.glitch, undefined, d.tk?.gl), rh: d.rh };
        }),
        dout: s.dout.map((d, i) => {
            const x = e.dout[i], sv = (k, f = (v) => v) => (d[k] === INV ? x[k] : f(d[k]));
            return { safe: sv("safe"), pulse: nv(d.pulse, x.pulse, pu0[i] === undefined ? DEF.pulse : undefined, d.tk?.pulse), rule: sv("rule", Number), mode: sv("mode"), rh: d.rh };
        }),
    };
    u.di.forEach((d, i) => {
        const x = e.di[i];
        if (d.invert === x.invert && d.deb === x.deb) return;
        const a = at("di", i, () => ({}));
        if (!a[i] || typeof a[i] !== "object") a[i] = {};
        if (d.invert !== x.invert) a[i].invert = d.invert;
        if (d.deb !== x.deb) { if (d.deb === undefined) delete a[i].debounce_ms; else a[i].debounce_ms = d.deb; }
    });
    u.dout.forEach((d, i) => {
        const x = e.dout[i];
        if (d.safe !== x.safe) at("do_failsafe", i, () => "off")[i] = d.safe;
        if (d.pulse !== x.pulse) at("do_pulse_ms", i, () => 0)[i] = d.pulse === undefined ? 0 : d.pulse;
    });
    /* a list of objects (rules, fast_counters) or of strings: the entries that stay keep their place */
    const list = (k, keep, add) => {
        const o = arr(l0, k), r = [];
        o.forEach((x) => { const y = keep(x); if (y !== null) r.push(y); });
        add(r);
        if (JSON.stringify(r) !== JSON.stringify(o)) { if (r.length) l[k] = r; else delete l[k]; }
    };
    /* the controls of a channel show its first rule or fast counter (lioEff): a second one stays as it is */
    const first = (k) => { const seen = new Set(); return (x) => !seen.has(x[k]) && !!seen.add(x[k]); }, fDo = first("do"), fDi = first("di");
    list("rules", (x) => {
        if (!okDo(x) || !fDo(x)) return x;
        const d = u.dout[x.do - 1];
        if (!d.rule) return null;
        return d.rule === x.di && d.mode === (x.mode ?? "follow") ? x : { ...x, di: d.rule, mode: d.mode };
    }, (r) => u.dout.forEach((d, i) => { if (d.rule && !r.some((x) => okDo(x) && x.do === i + 1)) r.push({ di: d.rule, do: i + 1, mode: d.mode }); }));
    /* an empty glitch filter removes the key (q9) */
    list("fast_counters", (x) => {
        if (!okDi(x) || !fDi(x)) return x;
        const d = u.di[x.di - 1];
        if (!d.fast) return null;
        if (d.glitch === undefined) { if (!("glitch_ns" in x)) return x; const y = { ...x }; delete y.glitch_ns; return y; }
        return d.glitch === (x.glitch_ns ?? DEF.glitch) ? x : { ...x, glitch_ns: d.glitch };
    }, (r) => u.di.forEach((d, i) => {
        if (d.fast && !r.some((x) => okDi(x) && x.di === i + 1)) r.push(d.glitch === undefined || d.glitch === DEF.glitch ? { di: i + 1 } : { di: i + 1, glitch_ns: d.glitch });
    }));
    const on = (c) => (c.startsWith("DI") ? u.di : u.dout)[+c.slice(3) - 1].rh;
    list("run_hours", (x) => (typeof x === "string" && CH.includes(x) && !on(x) ? null : x), (r) => CH.forEach((c) => { if (on(c) && !r.includes(c)) r.push(c); }));
    /* only a key that changed: a write refreshes the signals of the form */
    const put = (k, v) => { if (JSON.stringify(v) !== JSON.stringify(get(cfg, `local_io.${k}`))) write(`local_io.${k}`, v); };
    KEYS.forEach((k) => put(k, l[k]));
    const ao = e.alarms, ar = ao.filter((x) => typeof x !== "string" || s.al.includes(x) || !ALARMS.some(([k]) => k === x)).concat(s.al.filter((x) => !ao.includes(x)));
    put("buzzer.alarms", JSON.stringify(ar) === JSON.stringify(ao) ? structuredClone(refOf("local_io.buzzer.alarms")) : ar.length ? ar : undefined);
}); }
/* a change of the control @p k of the channel @p i of the table @p t ("di" or "dout") */
/* tk: the controls of the channel that the user changed (#373) */
const setCh = (t, i, k, v) => { const s = st.value; lioWrite({ ...s, [t]: s[t].map((c, j) => (j === i ? { ...c, [k]: v, tk: { ...c.tk, [k]: true } } : c)) }); };

/* #191: the paths of the list items of Local I/O at the controls of their channel: a rule, a fast
   counter and an item of run_hours (q4 of #310; the last item of a channel wins). The fifth fast
   counter is an error of the list */
/* the lists of the last draw of the form or the last check: a note of a check keeps its control
   until the next check or draw, also when the form adds or removes an item (as the old readLio()) */
const lists = signal({});
/** renderLio() and a check (save290() of save.jsx): the paths of the errors from the lists of the document. */
export function lioMarks() { lists.value = { ru: get(cfg, "local_io.rules"), fc: get(cfg, "local_io.fast_counters"), rl: get(cfg, "local_io.run_hours") }; }
const marks = computed(() => {
    const { ru, fc, rl } = lists.value, m = { di: [], dout: [] };
    for (let i = 0; i < 8; i++) { m.di.push({}); m.dout.push({}); }
    if (Array.isArray(ru)) ru.forEach((x, k) => { if (okDo(x)) Object.assign(m.dout[x.do - 1], { rule: `local_io.rules.${k}`, mode: `local_io.rules.${k}.mode` }); });
    if (Array.isArray(fc)) fc.forEach((x, k) => { if (okDi(x)) Object.assign(m.di[x.di - 1], { cnt: k === MAX_FAST ? "local_io.fast_counters" : `local_io.fast_counters.${k}`, gl: `local_io.fast_counters.${k}.glitch_ns` }); });
    if (Array.isArray(rl)) rl.forEach((c, k) => { const r = typeof c === "string" && /^D([IO])\/([1-8])$/.exec(c); if (r) m[r[1] === "I" ? "di" : "dout"][r[2] - 1].rh = `local_io.run_hours.${k}`; });
    return m;
});

/* a control of a table: @p perr the path of its errors (undefined: none), with the notes after it;
   @p tn: the text of a stored value of a wrong type (#373), not at a hidden control */
function Cell({ perr, children: c, cls, tn, tn0 }) {
    return <Noted ns={withType(perr ? notesOf(perr).value : [], cls !== "hidden" && tn, `tn-${perr}`, tn0)} cls={cls} data-perr={perr}>{c}</Noted>;
}
/* #373: the note of the stored value @p b of the field @p k of channel @p i of table @p t, while the user did not change the field */
const fieldNote = (t, i, k, b) => (st.value[t][i].tk?.[k] ? null : typeNote(b, "int"));
/* the stored value of the item of the path @p perr in the document of the last draw (refOf) */
const refAt = (perr) => (perr ? get(refOf("local_io"), perr.replace(/^local_io\./, "")) : undefined);
function Sel({ t, i, k, perr, aria, cls }) {
    const v = st.value[t][i][k], b = base[t][i][k], bad = !selOk(k, b);
    return <Cell perr={perr} cls={cls}>
        <Select data-lio={k} aria-label={aria} onChange={(ev) => setCh(t, i, k, inv191(ev.target) ? INV : ev.target.value)}
            inv={bad && { value: String(b), sel: v === INV }} opts={SEL[k].opts.map(([x, txt]) => [x, txt, v === x])} />
    </Cell>;
}
const Txt = ({ t, i, k, perr, aria, cls, b }) => (
    <Cell perr={perr} cls={cls} tn={fieldNote(t, i, k, b)} tn0={!(st.value[t][i].tk?.[k] && Number.isNaN(Number(st.value[t][i][k]))) && typeNote(b, "int")}><input data-lio={k} aria-label={aria} value={st.value[t][i][k]} onInput={(ev) => setCh(t, i, k, ev.target.value)} /></Cell>
);
/* a checkbox; null: a stored invert of a wrong type (stateOf), neither on nor off (#373) */
function Chk({ t, i, k, perr, aria }) {
    const v = st.value[t][i][k];
    return <Cell perr={perr} tn={v === null && typeNote(base[t][i].invert, "bool")} tn0={typeNote(base[t][i].invert, "bool")}><input type="checkbox" data-lio={k} aria-label={aria} checked={v === true} indeterminate={v === null} onChange={(ev) => setCh(t, i, k, ev.target.checked)} /></Cell>;
}
const Th = ({ l, h, c }) => <th class={c ? "chk" : undefined}><span class="lbl">{l}<Qi k={h} t={l} /></span></th>;
const Cols = ({ w }) => <colgroup>{w.map((x) => <col style={`width:${x}px`} />)}<col /></colgroup>;

function Di() {
    const s = st.value, mk = marks.value.di;
    return <>
        <Cols w={[64, 90, 150, 190, 170, 110]} />
        <tbody>
            <tr><th>DI</th><Th l="Invert" h="inv" c /><Th l="Debounce (ms)" h="deb" /><Th l="Counter" h="cnt" /><Th l="Glitch filter (ns)" h="glitch" /><Th l="Run hours" h="rh" c /><th /></tr>
            {s.di.map((d, i) => {
                const n = `DI ${i + 1}`, p = { t: "di", i }, fast = d.cnt === "fast";
                return <tr data-i={i}>
                    <td class="ch">{n}</td>
                    <td class="chk"><Chk {...p} k="inv" perr={`local_io.di.${i}.invert`} aria={`${n} · Invert`} /></td>
                    <td><Txt {...p} k="deb" b={base.di[i].deb} perr={`local_io.di.${i}.debounce_ms`} aria={`${n} · Debounce (ms)`} /></td>
                    <td><Cell perr={mk[i].cnt}>
                        <select data-lio="cnt" aria-label={`${n} · Counter`} onChange={(ev) => setCh("di", i, "cnt", ev.target.value)}>
                            <option value="deb" selected={!fast}>debounced</option><option value="fast" selected={fast}>fast (PCNT)</option>
                        </select>
                    </Cell></td>
                    <td><span class={fast ? "mut hidden" : "mut"}>—</span><Txt {...p} k="gl" b={refAt(mk[i].gl)} perr={mk[i].gl} aria={`${n} · Glitch filter (ns)`} cls={fast ? "" : "hidden"} /></td>
                    <td class="chk"><Chk {...p} k="rh" perr={mk[i].rh} aria={`${n} · Run hours`} /></td><td />
                </tr>;
            })}
        </tbody>
    </>;
}
function Do() {
    const s = st.value, mk = marks.value.dout;
    return <>
        <Cols w={[64, 190, 130, 130, 130, 110]} />
        <tbody>
            <tr><th>DO</th><Th l="Safe state" h="safe" /><Th l="Pulse (ms)" h="pulse" /><Th l="Local rule" h="rule" /><Th l="Mode" h="mode" /><Th l="Run hours" h="rhdo" c /><th /></tr>
            {s.dout.map((_, i) => {
                const n = `DO ${i + 1}`, p = { t: "dout", i }, on = ruleOn(s, i);
                return <tr data-i={i}>
                    <td class="ch">{n}</td>
                    <td style="white-space:normal"><Sel {...p} k="safe" perr={`local_io.do_failsafe.${i}`} aria={`${n} · Safe state`} /></td>
                    <td><Txt {...p} k="pulse" b={base.dout[i].pulse} perr={`local_io.do_pulse_ms.${i}`} aria={`${n} · Pulse (ms)`} /></td>
                    <td><Sel {...p} k="rule" perr={mk[i].rule} aria={`${n} · Local rule`} /></td>
                    <td><span class={on ? "mut hidden" : "mut"}>—</span><Sel {...p} k="mode" perr={mk[i].mode} aria={`${n} · Mode`} cls={on ? "" : "hidden"} /></td>
                    <td class="chk"><Chk {...p} k="rh" perr={mk[i].rh} aria={`${n} · Run hours`} /></td><td />
                </tr>;
            })}
        </tbody>
    </>;
}
const FastN = () => `Fast counters: ${lioCounts().fast} of ${MAX_FAST} (PCNT units)`;
function Buzzer() {
    const s = st.value, P = "local_io.buzzer.alarms", ns = notesOf(P).value;
    return <>
        <Noted ns={ns} cls="fld"><fieldset style="grid-column:span 2" data-perr={P} tabIndex={-1}>
            <legend class="lbl">Alarms <Qi k="alarms" t="Alarms" /></legend>
            <div class="row" style="gap:6px 18px;margin-top:6px">
                {ALARMS.map(([k, t]) => <label class="cb"><input type="checkbox" data-lio-al={k} checked={s.al.includes(k)}
                    onChange={(ev) => lioWrite({ ...s, al: ALARMS.map(([x]) => x).filter((x) => (x === k ? ev.target.checked : s.al.includes(x))) })} />{` ${t}`}</label>)}
            </div>
        </fieldset></Noted>
        <Field path="local_io.buzzer.alarm_after_s" label="Alarm after (s)" kind="int" help="aafter" />
    </>;
}

/** renderForms() (form.js): draw the card again from the document. */
export function renderLio() {
    base = lioEff(lioObj(refOf("local_io")));
    st.value = stateOf(base);
    lioMarks();
    mount($("#f-lio"), <>
        <Field path="local_io.failsafe_s" label="Safe state after (s)" kind="int" help="fs" />
        <Field path="local_io.counter_save_s" label="Counter save interval (s)" kind="int" help="csave" />
    </>);
    mount($("#lio-fastn"), <FastN />);
    mount($("#lio-di"), <Di />);
    mount($("#lio-do"), <Do />);
    mount($("#f-bz"), <Buzzer />);
}
