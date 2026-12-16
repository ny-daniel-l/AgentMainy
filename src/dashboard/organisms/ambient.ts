// Ambient glow behind the HUD (#53): brighter and a little bigger the more
// agents are working (0 → 4+). One fixed layer; only its opacity/transform
// change (GPU-composited), so the page never repaints for it. Shown by
// styles/ambient.css in the HUD look only; still under reduced motion.
import { h } from "../atoms/h";
import { counts, onSessions } from "../services/sessions";

const layer = h("div", { class: "am-ambient", "aria-hidden": "true" });
document.body.prepend(layer);

function update() {
  const activity = Math.min(counts().working / 4, 1);
  layer.style.setProperty("--am-activity", activity.toFixed(2)); // on the layer, not body: no restyle of the page
  layer.classList.toggle("busy", activity > 0);
}
update();
onSessions(update);
