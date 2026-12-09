// Issue #445 (refs #413): the card "Security of the connections" of the Status tab, below the card
// "Network and MQTT" (decision (d) of 2026-12-09). One row for each TLS connection, from the
// object tls of GET /api/status: the MQTT broker, the last firmware download by URL and the
// connection of this browser (decision (a)). The explainer of the card (helptext.js, sec) gives
// the meaning of the marks and the link to the documentation (decisions (b) and (c)).
import { effect } from "@preact/signals";
import { $ } from "./core.js";
import { goCard } from "./form.js";
import { lines, mount } from "./ui.jsx";
import { stat } from "./status.jsx";

const NONE = "—";
/* the mark of a curve of 256 bits: amber text below the value (revision 2 of the prototype) */
const Mark = ({ on }) => on && <div class="warn mk">256-bit curve</div>;
/* a value of the last handshake; null: not known */
const Val = ({ l, v, mark, sub }) => <td data-l={l}>{v ?? NONE}<Mark on={mark} />{sub && <div class="mut mk">{sub}</div>}</td>;
const Cert = ({ c, sub }) => <Val l="Server certificate" v={c && `${c.key} · ${c.sig}`} mark={c && c.key_256} sub={c && sub} />;
/* the cells of a connection that has no values now (not connected, no download) */
const Gap = ({ t }) => <td colspan="3" class="gap">{t}</td>;
const Trust = ({ t }) => <td data-l="Trust anchor">{lines(t)}</td>;
/* decision (e): a connection without TLS, and the link to the card that turns it on */
/* @p on: the configuration has TLS on already (web.https without a certificate): no link */
const NoTls = ({ what, cc, card, on }) => <td colspan="4" class="gap"><span class="warn">No TLS: the connection is not encrypted</span>
    {!on && <><br />{`Turn on ${what} in `}<a href={`#c-${cc}`} onClick={(e) => goCard(e, cc)}>{`Configuration › ${card}`}</a>.</>}</td>;
const Row = ({ name, sub, children }) => <tr><th scope="row">{name}{sub && <div class="mut mk">{sub}</div>}</th>{children}</tr>;

function Security({ s }) {
    const t = s.tls;
    if (!t) return null;
    const m = t.mqtt, o = t.ota, w = t.web;
    /* a handshake without a key agreement (a TLS 1.2 resumption): the text proposed in #445 */
    const kx = (r) => <Val l="Key exchange" v={r.group ?? (r.no_kx ? "None: resumed session" : null)} mark={r.group_256} />;
    return <table><tbody>
        <tr class="hd"><th>Connection</th><th>TLS version</th><th>Key exchange</th><th>Server certificate</th><th>Trust anchor</th></tr>
        <Row name="MQTT broker" sub={`${m.host.includes(":") ? `[${m.host}]` : m.host}:${m.port}`}>
            {!m.enabled ? <NoTls what="TLS" cc="mqtt" card="MQTT" />
                : <>{!s.mqtt.connected ? <Gap t="Not connected" /> : <><Val l="TLS version" v={m.version} />{kx(m)}<Cert c={m.cert} /></>}
                    <Trust t={[m.ca_file || "Public root CAs"]} /></>}
        </Row>
        <Row name="Firmware download">
            {!o.started ? <Gap t="No download since the restart" /> : <><Val l="TLS version" v={o.version} />{kx(o)}<Cert c={o.cert} /></>}
            <Trust t={[o.ca_file || "Public root CAs", ...(o.ca_from_mqtt ? [<span class="mut mk">The CA file of MQTT</span>] : [])]} />
        </Row>
        <Row name="Web UI" sub={w.https && "The connection of this browser"}>
            {!w.https ? <NoTls what="HTTPS" cc="web" card="Web interface" on={w.https_config} />
                : <><Val l="TLS version" v={w.version} />{kx(w)}<Cert c={w.cert} sub={w.by_gateway && "Self-signed by the gateway"} />
                    <Trust t={[NONE, <span class="mut mk">Your browser examines this certificate.</span>]} /></>}
        </Row>
    </tbody></table>;
}

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
const Card = () => stat.value && <Security s={stat.value} />;
export function init() {
    mount($("#st-sec"), <Card />);
    /* the answer of a mode other than normal has no tls: no MQTT client and no download run */
    effect(() => { const s = stat.value; $("#sec-card").classList.toggle("hidden", !s || !s.tls); });
}
