// What goes on while the window is closed or behind others: quick add, bill reminders and the lock.
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { $, notice, settled, state, todayIso } from "./app";
import { phoneAsk, quickAsk, working, type Outcome } from "./chat";
import { saveTyping } from "./days";
import { dueUntil } from "./due";
import { isoDate } from "./finance";
import { sentOn } from "./phone";
import { ready } from "./wish";

/** "unlock" opens the records if they are locked, and says whether they are open now. */
export function setUpDesk(unlock: () => Promise<boolean>) {
  let last: Outcome | undefined;
  listen<{ id: number; text: string }>("quick-ask", async ({ payload: { id, text } }) => {
    const answer = async (): Promise<Outcome> => {
      if (!state.writable && !(await unlock())) return { text: "Your records are not open.", saved: [], open: true };
      if (!$("#welcome").hidden) return { text: "Open Daysworth and choose your currency first.", saved: [], open: true };
      return quickAsk(text);
    };
    const tell = ({ text, saved, open }: Outcome) => emitTo("quick", "quick-answer", { id, text, saved, open });
    const first = last = await answer();
    tell(first);
    const read = await first.later;
    if (!read) return;
    if (last === first) last = read;
    // The box said it was noted. It hears of the AI's reading only when something is left to do.
    if (read.open) tell(read);
  });
  listen("quick-undo", async () => emitTo("quick", "quick-undone", await last?.back?.()));

  setInterval(() => { remind(); backUpToday(); }, 30 * 60_000);
  setInterval(readPhone, 20_000);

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

/** The day of the last copy, for the folder in use, or nothing. */
export const lastCopy = () => { const [day, folder] = JSON.parse(localStorage.getItem("copied") ?? "[]"); return folder === state.data.backupFolder ? (day as string) : ""; };

/** One copy a day of everything, into the folder the user chose. A copy that fails is said out loud, or it would be missed when it is needed. */
export async function backUpToday() {
  const { backupFolder } = state.data;
  if (!state.writable || !backupFolder || lastCopy() === todayIso()) return;
  await settled();
  try {
    await invoke("back_up_daily", { folder: backupFolder, weekday: new Date().toLocaleDateString("en", { weekday: "long" }) });
    localStorage.setItem("copied", JSON.stringify([todayIso(), backupFolder]));
  } catch (e) {
    notice(`Today's backup was not made. ${e} You can choose another folder in Settings.`);
  }
}

/** Why the folder for the phone cannot be read, or nothing. And how many files in it are not for the app. */
export let phoneProblem = "", phoneOthers = 0;
let reading = false, restUntil = 0;

/**
 * Takes in what the phone has left in the folder, one after another, and puts each aside once it is in.
 * What gets no answer stays there and is tried again later, or at once with "now".
 */
export async function readPhone(now = false) {
  const { phoneFolder: folder } = state.data;
  if (!folder || !state.writable || !$("#welcome").hidden || reading || (!now && Date.now() < restUntil)) return;
  reading = true;
  const rest = (minutes: number) => { restUntil = Date.now() + minutes * 60_000; };
  const tell = () => document.hasFocus() || invoke("remind", { title: "From your phone", body: "Something you sent needs you. Open the chat in Daysworth to finish it." }).catch(() => {});
  // Those that could not be put aside. They are in the records, so they are not read again.
  const stuck = (): string[] => JSON.parse(localStorage.getItem("phone-stuck") ?? "[]");
  try {
    const { sent, others } = await invoke<{ sent: { name: string; modified: number }[]; others: number }>("phone_look", { folder });
    phoneProblem = "";
    phoneOthers = others;
    for (const { name, modified } of sent.filter((s) => !stuck().includes(s.name))) {
      if (!state.writable || state.data.phoneFolder !== folder) return;
      const file = new File([await invoke<ArrayBuffer>("phone_read", { folder, name })], name);
      const outcome = await phoneAsk(file, sentOn(name, modified, new Date()), () => readPhone(true));
      if (outcome.failed) return rest(10);
      if (outcome.open) tell();
      outcome.later?.then((read) => { if (read?.open) tell(); });
      try {
        await invoke("phone_done", { folder, name });
      } catch (e) {
        localStorage.setItem("phone-stuck", JSON.stringify([...stuck(), name]));
        throw `${e} It is in your records, and will not be added twice.`;
      }
    }
  } catch (e) {
    phoneProblem = String(e);
    notice(`${e} You can choose the folder again in Settings.`);
    rest(30);
  } finally {
    reading = false;
  }
}

/** Why reminders cannot be shown, or nothing. */
export let blocked = "";
/** The first time, macOS asks the user. */
export const mayRemind = async () => { blocked = await invoke("may_remind").then(() => "", String); };

/** Names what is due today or tomorrow, and what they slept on, once each. No amounts: a notice can show on a locked screen. */
export async function remind() {
  const now = new Date();
  if (!state.writable || !state.data.remind || now.getHours() < 8 || now.getHours() > 21) return;
  const today = todayIso(), tomorrow = isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const told: string[] = JSON.parse(localStorage.getItem("reminded") ?? "[]");
  const all = [
    ...dueUntil(state.data, tomorrow, today).filter((d) => d.kind === "spent" && d.date >= today),
    ...ready(state.data, today).map(({ id, name, until }) => ({ id, name, date: until, kind: "wish" as const })),
  ].map((d) => ({ ...d, key: `${d.date} ${d.id}` }));
  const due = all.filter((d) => !told.includes(d.key));
  if (!due.length) return;
  // Only once there is something to say, and while the user is here to answer.
  await mayRemind();
  // Today's page says what is coming up, and macOS shows no notice from the app in front.
  if (blocked || document.hasFocus()) return;
  const say = (some: typeof due, words: (names: string, one: boolean) => string) =>
    some.length ? words(new Intl.ListFormat("en").format(some.map((d) => d.name)), some.length === 1) : "";
  const dueOn = (date: string, when: string) => say(due.filter((d) => d.kind === "spent" && d.date === date), (names, one) => `${names} ${one ? "is" : "are"} due ${when}.`);
  const slept = say(due.filter((d) => d.kind === "wish"), (names, one) => `You slept on ${names}. Do you still want ${one ? "it" : "them"}?`);
  await invoke("remind", { title: "Daysworth", body: [dueOn(today, "today"), dueOn(tomorrow, "tomorrow"), slept].filter(Boolean).join(" ") }).then(
    () => localStorage.setItem("reminded", JSON.stringify(all.map((d) => d.key))), () => {});
}
