// Issue #311: the entry point of the web UI. idf/tools/web/build_page.mjs bundles it with the
// other modules into one inline script of index.html. The init() of each module wires its
// elements; the calls keep the order of the listeners of the page before the modules.
// A new module: export its init() and call it below, after the init() of each module whose
// listeners must run first on the same element (listeners run in the order of registration).
// ESLint refuses code at the top level of a module other than main.js (eslint.config.mjs).
import { cfg } from "./core.js";
import { bind, init as initStore } from "./store.js";
import { mountExplainer } from "./ui.jsx";
import { init as initHelp } from "./help.js";
import { init as initCards } from "./cards.js";
import { init as initTags } from "./tags.js";
import { init as initLocalio } from "./localio.js";
import { init as initNetwork } from "./network.js";
import { readForms, renderForms, show } from "./form.js";
import { init as initSave, load } from "./save.js";
import { init as initStatus, poll } from "./status.js";
import { init as initFirmware } from "./firmware.js";
import { init as initMaintenance } from "./maintenance.js";
import { init as initLog } from "./log.js";
import { init as initActions } from "./actions.js";
import { init as initIp4 } from "./ip4.js";
import { init as initCerts } from "./certs.js";

initStore();
bind({ doc: () => cfg, read: readForms, render: renderForms });
mountExplainer();
initCards();
initHelp();
initTags();
initLocalio();
initNetwork();
initSave();
initStatus();
initMaintenance();
initFirmware();
initLog();
initActions();
initIp4();
initCerts();
show("status");load();poll();setInterval(poll,2000);
