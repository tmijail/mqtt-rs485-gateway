// Issue #311: the entry point of the web UI. idf/tools/web/build_page.mjs bundles it with the
// other modules into one inline script of index.html. The init() of each module wires its
// elements; the calls keep the order of the listeners of the page before the modules.
// A new module: export its init() and call it below, after the init() of each module whose
// listeners must run first on the same element (listeners run in the order of registration).
// ESLint refuses code at the top level of a module other than main.js (eslint.config.mjs).
import { init as initStore } from "./store.js";
import { mountExplainer } from "./ui.jsx";
import { init as initHelp } from "./help.js";
import { init as initCards } from "./cards.js";
import { init as initTags } from "./tags.js";
import { init as initLists } from "./lists.jsx";
import { show } from "./form.js";
import { init as initSave, load } from "./save.jsx";
import { init as initStatus, poll } from "./status.jsx";
import { init as initSecurity } from "./security.jsx";
import { init as initFirmware } from "./firmware.jsx";
import { init as initMaintenance } from "./maintenance.jsx";
import { init as initMbRead } from "./mbread.jsx";
import { init as initLog } from "./log.jsx";
import { init as initActions } from "./actions.jsx";
import { init as initIp4 } from "./ip4.js";
import { init as initFiles } from "./files.jsx";

initStore();
mountExplainer();
initCards();
initHelp();
initTags();
initLists();
initSave();
initStatus();
initSecurity();
initMaintenance();
initMbRead();
initFirmware();
initLog();
initActions();
initIp4();
initFiles();
show("status");load();poll();setInterval(poll,2000);
