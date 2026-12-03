<!-- Issue #312: the card Remote syslog (#216 #221) with the component Field. renderServices()
     (network.js) mounts it into #f-syslog. -->
<script>
  import { LEVEL } from "./core.js";
  import Field from "./Field.svelte";
</script>

<Field path="syslog.host" label="Host" kind="str" x={{ ml: 127, ph: "empty = off", help: "slhost" }} />
<Field path="syslog.port" label="Port (UDP)" kind="int" x={{ ph: "514" }} />
<Field path="syslog.level" label="Level" kind="sel" opts={LEVEL} def="info" x={{ help: "sllvl" }} />
