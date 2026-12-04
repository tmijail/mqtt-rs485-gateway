// Issue #311: the confirmation before the web interface goes off. The cards of the network, MQTT
// and the services are components: fieldcards.jsx (#328), lists.jsx (#329), files.jsx (#330).
import { WEBOFF } from "./core.js";
import { ask } from "./dialog.jsx";
import { base191 } from "./save.jsx";

/* #221: the confirmation before a save that turns off the web interface (#193; on a phone a
   sheet). The warnings at the fields are in fieldcards.jsx (#328) */
export function webOff(b){const w=JSON.parse(b).web||{};if(w.enabled!==false||(base191&&base191.web&&base191.web.enabled===false))return Promise.resolve(true);
 return ask({title:"Turn off the web interface?",action:"Save and restart",danger:true,fact:"Web interface · Enabled: off",
  body:<><ul><li>After the restart, this page and the REST API do not answer.</li><li>MQTT, Modbus and the other services continue.</li></ul><p style="margin:0 0 4px"><b>To turn on the web interface again:</b></p><ol style="margin:0 0 10px;padding-left:20px"><li>Push the BOOT button of the gateway for 2 to 10 s, until you hear 1 beep. The web server and the access point start.</li><li>Open the web UI, on the network or on the access point.</li><li>In the card Web interface, turn on Enabled. Then select Save and restart.</li></ol><p style="font-size:13px"><a href={WEBOFF} target="_blank" rel="noopener">How to turn on the web interface again</a> <span class="mut">(the documentation site, needs internet)</span></p></>})}
