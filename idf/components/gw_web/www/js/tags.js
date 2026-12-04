// Issue #311: the listeners of the device and type cards and revealField() (#191). The tag table
// is the component of tags.jsx, and the card Devices is devices.jsx (#332).
import { $ } from "./core.js";
import { xbtn, xOpen, xPos } from "./help.js";
import { ccReveal } from "./cards.js";
import { closeDets, openDet, tblUpd } from "./tags.jsx";
import { closeDmores, openDmore } from "./devices.jsx";

/* #191 calls it before it focuses a field with an error: open the details row of the field */
export function revealField(el){const r=el&&el.closest?el.closest("tr.det"):null;
 if(r&&r.classList.contains("hidden"))openDet(r.previousElementSibling.querySelector("[data-more]").dataset.more);
 const d=el&&el.closest?el.closest(".dsub"):null;if(d&&d.classList.contains("hidden"))openDmore(d.id.slice(5));ccReveal(el)}
const detClick=e=>{const t=e.target.dataset||{};if(t.delTag||t.delDev||t.delDt)closeDets();if(t.delDev)closeDmores()};

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
$("#f-dev").addEventListener("click",detClick,true);$("#f-dt").addEventListener("click",detClick,true);
document.addEventListener("scroll",e=>{const w=e.target.parentElement;if(w&&w.classList.contains("tw"))tblUpd(w);if(xbtn())xPos()},true);
addEventListener("resize",()=>{tblUpd();if(xbtn())xOpen(xbtn(),false)});
}
