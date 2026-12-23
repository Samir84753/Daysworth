// What goes on while the window is closed or behind others: quick add, bill reminders and the lock.
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { $, settled, state, todayIso } from "./app";
import { quickAsk, working, type Outcome } from "./chat";
import { saveTyping } from "./days";
import { dueUntil } from "./due";
import { isoDate } from "./finance";

/** "unlock" opens the records if they are locked, and says whether they are open now. */
export function setUpDesk(unlock: () => Promise<boolean>) {
  let last: Outcome | undefined;
  listen<{ id: number; text: string }>("quick-ask", async ({ payload: { id, text } }) => {
    const answer = async (): Promise<Outcome> => {
      if (!state.writable && !(await unlock())) return { text: "Your records are not open.", saved: [], open: true };
      if (!$("#welcome").hidden) return { text: "Open Daysworth and choose your currency first.", saved: [], open: true };
      return quickAsk(text);
    };
    last = await answer();
    emitTo("quick", "quick-answer", { id, text: last.text, saved: last.saved, open: last.open });
  });
  listen("quick-undo", async () => emitTo("quick", "quick-undone", await last?.back?.()));

  setInterval(remind, 30 * 60_000);

  let left = 0;
  const lock = async () => {
    if (!left || !state.data.lock || !state.writable || working() || Date.now() - left < LOCK_AFTER) return;
    await saveTyping();
    await settled();
    await invoke("lock");
    // Starting over leaves nothing of the records on the page.
    location.reload();
  };
  window.addEventListener("blur", () => { left = Date.now(); });
  window.addEventListener("focus", async () => {
    await lock();
    left = 0;
  });
  setInterval(lock, 20_000);
}
const LOCK_AFTER = 5 * 60_000;

/** Why reminders cannot be shown, or nothing. */
export let blocked = "";
/** The first time, macOS asks the user. */
export const mayRemind = async () => { blocked = await invoke("may_remind").then(() => "", String); };

/** Names what is due today or tomorrow, once each. No amounts: a notice can show on a locked screen. */
export async function remind() {
  const now = new Date();
  if (!state.writable || !state.data.remind || now.getHours() < 8 || now.getHours() > 21) return;
  const today = todayIso(), tomorrow = isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const told: string[] = JSON.parse(localStorage.getItem("reminded") ?? "[]");
  const due = dueUntil(state.data, tomorrow, today).filter((d) => d.kind === "spent" && d.date >= today && !told.includes(`${d.date} ${d.id}`));
  if (!due.length) return;
  // Only once there is something to say, and while the user is here to answer.
  await mayRemind();
  // Today's page says what is coming up, and macOS shows no notice from the app in front.
  if (blocked || document.hasFocus()) return;
  const say = (date: string, when: string) => {
    const names = due.filter((d) => d.date === date).map((d) => d.name);
    return names.length ? `${new Intl.ListFormat("en").format(names)} ${names.length === 1 ? "is" : "are"} due ${when}.` : "";
  };
  await invoke("remind", { title: "Daysworth", body: [say(today, "today"), say(tomorrow, "tomorrow")].filter(Boolean).join(" ") }).then(
    () => localStorage.setItem("reminded", JSON.stringify([...told.filter((t) => t >= today), ...due.map((d) => `${d.date} ${d.id}`)])), () => {});
}
