import { invoke } from "@tauri-apps/api/core";
import { $, notice, show, state, views } from "./app";
import { openChat } from "./chat";
import { setUpJournal, setUpLogForm } from "./days";
import { remind, setUpDesk } from "./desk";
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

window.addEventListener("keydown", (e) => {
  if (e.key !== "f" || !(e.metaKey || e.ctrlKey) || !state.writable || !$("#welcome").hidden) return;
  e.preventDefault();
  show("journal");
  $("#search").focus();
});

setUpDesk(unlock);
await open();
