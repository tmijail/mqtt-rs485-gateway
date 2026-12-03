// Issue #312: the card Remote syslog as Preact components (Field of ui.jsx).
import { $, LEVEL } from "./core.js";
import { Field, mount } from "./ui.jsx";

const Syslog = () => <>
    <Field path="syslog.host" label="Host" kind="str" ml={127} ph="empty = off" help="slhost" />
    <Field path="syslog.port" label="Port (UDP)" kind="int" ph="514" />
    <Field path="syslog.level" label="Level" kind="sel" opts={LEVEL} def="info" help="sllvl" />
</>;

export const renderSyslog = () => mount($("#f-syslog"), <Syslog />);
