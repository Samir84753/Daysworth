import { invoke } from "@tauri-apps/api/core";
import { $, amountsHidden, draw, hideAmounts, notice, show, state, views } from "./app";
import { openChat } from "./chat";
import { refreshPage, saveTyping, setUpJournal, setUpLogForm } from "./days";
import { backUpToday, readPhone, remind, setUpDesk } from "./desk";
import type { Data } from "./finance";
import "./future";
import "./overview";
import "./plan";
import { useQuickKeys } from "./settings";
import "./year";

document.querySelectorAll<HTMLElement>("nav button").forEach((b) => (b.onclick = () => show(b.dataset.screen!)));
setUpLogForm();
setUpJournal();

/** Opens the records, or the page that asks for the owner first. */
async function open(): Promise<boolean> {
  let kept: Partial<Data> | null;
  try {
    kept = await invoke<Partial<Data> | null>("load");
  } catch (e) {
    if (e === "locked") {
      show("locked");
      return false;
    }
    notice(`${e} Nothing can be changed until this is fixed, so the file stays as it is. A copy from the last time it opened is next to it, named finances.backup.json. Restore that or repair the file, then reopen the app.`);
    show("today");
    return false;
  }
  // Anything a file from an earlier version lacks keeps its default. Nepali dates are on for whoever counts in rupees of Nepal.
  Object.assign(state.data, { bikramSambat: kept?.currency === "NPR" }, kept);
  state.writable = true;
  openChat();
  show(kept ? "today" : "welcome");
  remind();
  backUpToday();
  readPhone();
  useQuickKeys();
  return true;
}

let asking: Promise<boolean> | undefined;
const unlock = () => (asking ??= invoke("unlock", { reason: "open your money and journal" }).then(open, (e) => {
  $("#lock-status").textContent = String(e);
  return false;
}).finally(() => { asking = undefined; }));
$("#unlock").onclick = unlock;
views.locked = {
  /** Asks by itself, but only someone who is looking. */
  open: () => (document.hasFocus() ? void unlock() : window.addEventListener("focus", unlock, { once: true })),
  draw() {},
};

const eye = $("#eye");
function drawEye() {
  const label = `${amountsHidden() ? "Show" : "Hide"} amounts (${navigator.userAgent.includes("Mac") ? "Command Shift H" : "Ctrl Shift H"})`;
  Object.assign(eye, { title: label, ariaLabel: label });
}
async function toggleAmounts() {
  await saveTyping();
  hideAmounts(!amountsHidden());
  drawEye();
  refreshPage();
  draw();
}
eye.onclick = toggleAmounts;
drawEye();

window.addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  if (!(e.metaKey || e.ctrlKey) || !state.writable || !$("#welcome").hidden) return;
  if (key === "h" && e.shiftKey) {
    e.preventDefault();
    toggleAmounts();
  } else if (key === "f" && !e.shiftKey) {
    e.preventDefault();
    show("journal");
    $("#search").focus();
  }
});

setUpDesk(unlock);
await open();
