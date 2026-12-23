// The chat: the user says what happened, the AI sorts it into records, and the app checks and saves them.
import { $, beside, commit, draw, el, inFull, longDate, money, notice, show, state, todayIso, views } from "./app";
import { askAI, signedOut, type Message } from "./ask";
import { datesToCommon } from "./bs";
import { fullDay, place, refreshPage, saveDay, saveTyping } from "./days";
import { readLines } from "./file";
import { ADVISOR_PROMPT, advisorContext, type Account, type Data, type Said } from "./finance";
import { ideaCard } from "./future";
import { MOODS, type JournalDay, type Spend } from "./month";
import { ORGANISE_PROMPT, apply, fits, organise, readAnswer, readIdeas, atOnce, type Change } from "./organise";
import { addPhoto, copyOf } from "./photos";
import { detail, type Entry } from "./plan";
import { PROVIDER, signIn } from "./settings";
import type { Wish } from "./wish";
import { MOST_LINES, STATEMENT_PROMPT, addsUp, balanceFix, compare, hideNumbers, pieces, readRows, statementContext, type Statement } from "./statement";

/** What is kept. The oldest go first. */
const MOST_KEPT = 200, MOST_SENT = 20;
let messages: Said[] = [];
const keepChat = () => commit((data) => ({ ...data, chat: messages.slice(-MOST_KEPT).map((m) => ({ ...m })) }), false);
/** Tells the AI, next time, what became of something it said. */
const noteOn = (told: Said, note: string) => {
  told.note = [told.note, note].filter(Boolean).join(" ");
  if (messages.includes(told)) keepChat();
};
const say = (role: Said["role"], content: string, more: Partial<Said> = {}): Said => ({ role, content, date: todayIso(), ...more });

/** What the time was for a message: now, or the middle of the day it was written on the phone. */
const at = (day: string) => (day === todayIso() ? new Date() : new Date(`${day}T12:00`));

/** The latest messages up to this one, with what became of them. Answers that had the journal at hand stay here once it is no longer shared. */
function recent(data: Data, last: Said): Message[] {
  const some = messages.slice(0, messages.indexOf(last) + 1).slice(-MOST_SENT).filter((m) => data.shareJournal || !m.private);
  return some.slice(Math.max(0, some.findIndex((m) => m.role === "user"))).map(({ role, content, date, note }) => ({
    role, content: `${role === "user" && date !== last.date ? `(Sent on ${date}) ` : ""}${content}${note ? `\n\n(${note})` : ""}`,
  }));
}

type Role = "user" | "assistant" | "error" | "waiting";
const article = (role: Role, text: string, ...more: Node[]) =>
  el("article", { className: role }, el("h2", {}, { user: "You", assistant: "Reply", error: "No answer", waiting: "Reply" }[role]), el("p", {}, text), ...more);
function bubble(role: Role, text: string, ...more: Node[]) {
  const node = article(role, text, ...more);
  $("#thread").append(node);
  follow(node);
  return node;
}
/** Set while something from the phone is taken in. Nobody is waiting for it here, so the page stays where the user has it. */
let calm = false;
const follow = (node: HTMLElement) => { if (!calm) node.scrollIntoView({ block: "nearest" }); };

// Changes

const KIND = { accounts: "Account", income: "Income", assets: "Something you own", debts: "Debt", goals: "Goal" };

/** One record in words: what it is called, its amount if it is a payment, and the rest. */
const words = (list: Change["list"], item: NonNullable<Change["after"]>) => inFull(() => inWords(list, item));
function inWords(list: Change["list"], item: NonNullable<Change["after"]>): [name: string, amount: string, rest: string] {
  if (list === "journal") {
    const day = item as JournalDay;
    return [`Journal, ${fullDay(day.date)}`, day.mood ? MOODS[day.mood] : "", day.text];
  }
  if (list === "spending") {
    const s = item as Spend;
    return [s.name, (s.kind === "received" ? "+" : "") + money(s.amount), `${place(s)}, ${s.date === todayIso() ? "today" : longDate(s.date, { month: "long", day: "numeric" })}`];
  }
  if (list === "wishes") {
    const w = item as Wish;
    return [w.name, money(w.amount), w.dropped ? "Let go" : `Sleeping on it until ${longDate(w.until, { month: "long", day: "numeric" })}`];
  }
  const kind = list === "accounts" && (item as Account).type === "person" ? "Person" : list === "expenses" ? ((item as { bill?: boolean }).bill === false ? "Day-to-day" : "Fixed bill") : KIND[list];
  return [(item as Entry).name, "", `${kind}: ${detail(list, item as Entry)}`];
}

function changeRow({ list, before, after }: Change, tick?: HTMLInputElement) {
  const [name, amount, rest] = words(list, (after ?? before)!);
  const old = before && after && list !== "journal" ? words(list, before) : undefined;
  // Only what is different is worth repeating.
  const was = old && [old[0] !== name && old[0], old[1] !== amount && old[1], old[2] !== rest && old[2]].filter(Boolean).join(", ");
  return el("li", {}, el("label", {},
    ...(tick ? [tick] : []),
    el("span", {}, el("strong", {}, name), ...(rest ? [el("span", { className: "quiet" }, rest)] : []), ...(was ? [el("span", { className: "quiet" }, `Was: ${was}`)] : [])),
    el("span", { className: "amount" }, amount)));
}

/** Changes the data, once what is being typed is on disk, and shows the result. Returns what went wrong, if anything. */
async function write(change: (data: Data) => Data): Promise<string> {
  await saveTyping();
  const ok = await commit(change);
  const why = $("#notice").textContent;
  if (!ok) notice("");
  refreshPage();
  return ok ? "" : why || "Nothing can be changed right now.";
}

/** All or nothing: a record edited in the meantime is never overwritten. "instead" is taken back in the same step. */
async function save(changes: Change[], instead: Change[] = []): Promise<string> {
  let stale = false;
  const problem = await write((data) => {
    stale = !fits(data, instead, true);
    const without = stale ? data : apply(data, instead, true);
    stale ||= !fits(without, changes);
    return stale ? data : apply(without, changes);
  });
  return problem || (stale ? "Something here was edited in the meantime, so nothing was saved. Ask again to get a fresh list." : "");
}

const sorted = (changes: Change[], added: string, changed: string, removed: string) => [
  { title: added, changes: changes.filter((c) => !c.before) },
  { title: changed, changes: changes.filter((c) => c.before && c.after) },
  { title: removed, changes: changes.filter((c) => !c.after) },
].filter((g) => g.changes.length);

/** Changes that are saved, with a way back. */
function saved(changes: Change[], told: Said) {
  const status = el("span", { className: "quiet", role: "status" });
  const undo = el("button", { type: "button" }, "Undo");
  const box = el("div", { className: "changes" }, ...sorted(changes, "Added", "Changed", "Removed").flatMap((g) => [
    el("h3", {}, g.title), el("ul", {}, ...g.changes.map((c) => changeRow(c))),
  ]), el("div", { className: "actions" }, undo, status));
  const back = async () => {
    undo.disabled = true;
    // Each record goes back on its own, so one edited since does not hold up the rest.
    let kept: Change[] = [];
    const problem = await write((data) => {
      kept = changes.filter((c) => !fits(data, [c], true));
      return apply(data, changes.filter((c) => !kept.includes(c)), true);
    });
    undo.disabled = !problem;
    status.textContent = problem || (kept.length ? `Undone, except ${new Intl.ListFormat("en").format(kept.map((c) => words(c.list, (c.after ?? c.before)!)[0]))}, edited in the meantime.` : "Undone.");
    if (!problem) {
      box.classList.add("undone");
      undo.remove();
      noteOn(told, "The user undid these changes.");
    }
    return status.textContent!;
  };
  undo.onclick = back;
  return { box, back };
}

interface Group { title: string; changes: Change[]; on: boolean }

/** Changes that wait for a click, each with a tick. extra adds what depends on the ones picked. */
function waiting(groups: Group[], told: Said, problem = "", extra: (data: Data) => Change[] = () => []) {
  const rows = groups.flatMap((g) => g.changes.map((change) => ({ change, tick: el("input", { type: "checkbox", checked: g.on }) })));
  const status = el("span", { className: "bad", role: "status" }, problem);
  const yes = el("button", { type: "button", className: "primary" });
  const no = el("button", { type: "button" }, "Leave as it is");
  const box = el("div", { className: "changes" },
    ...groups.filter((g) => g.changes.length).flatMap((g) => [
      el("h3", {}, g.title), el("ul", {}, ...rows.filter((r) => g.changes.includes(r.change)).map((r) => changeRow(r.change, r.tick))),
    ]),
    el("div", { className: "actions" }, yes, no, status));
  const count = () => {
    const n = rows.filter((r) => r.tick.checked).length;
    yes.textContent = n === 1 ? "Save this change" : n ? `Save ${n} changes` : "Save changes";
    yes.disabled = !n;
  };
  box.onchange = count;
  count();
  yes.onclick = async () => {
    yes.disabled = no.disabled = true;
    const picked = rows.filter((r) => r.tick.checked).map((r) => r.change);
    const changes = [...picked, ...extra(apply(state.data, picked))];
    const problem = await save(changes);
    if (!problem) {
      noteOn(told, "The user saved these changes.");
      return box.replaceWith(saved(changes, told).box);
    }
    status.textContent = problem;
    yes.disabled = no.disabled = false;
  };
  no.onclick = () => {
    box.replaceWith(el("p", { className: "quiet" }, "Left as it was."));
    noteOn(told, "The user did not want these changes.");
  };
  return box;
}

// Asking

/** What quick add shows of an answer. "open" says that the rest needs the whole window. */
export interface Outcome {
  text: string; saved: [name: string, amount: string, rest: string][]; open: boolean; back?: () => Promise<string>;
  /** What the AI made of something that was filed at once. Nothing if the user got there first. */
  later?: Promise<Outcome | undefined>;
  /** There was no answer, so nothing came of it yet. */
  failed?: boolean;
}
/** How a message got here, when it was not typed in the chat. */
interface Way {
  /** What the AI is told about how to answer. */
  manner?: string;
  /** For the phone: the day it was written, and what tries it again. */
  day?: string;
  again?: () => void;
}
interface Photo { file: File; jpeg: Uint8Array<ArrayBuffer> }

/** Shows what went wrong. When it is only the sign-in, signing in carries on where it stopped. */
async function failed(provider: Data["provider"], error: string, again: () => void, justSignedIn = false) {
  // Right after signing in, the real reason is more use than being asked to sign in again.
  if (justSignedIn || !(await signedOut(provider, error))) return bubble("error", error);
  const node = bubble("error", `${PROVIDER[provider].name} is signed out on this computer. Sign in and it carries on by itself.`);
  node.append(el("div", { className: "actions" }, ...signIn(provider, () => {
    node.remove();
    if (state.data.provider === provider) again();
  }, "primary")));
  follow(node);
}

/** An entry filed before the AI had read the message, and what was said about it then. */
interface Guess { change: Change; told: Said }

/** Shows the answer in place of "node" and saves what it brings. Nothing comes back when it gives no reason to touch the guess. */
async function answered(node: HTMLElement, answer: string, asked: Data, day: string, photo?: Photo, guess?: Guess): Promise<Outcome | undefined> {
  await saveTyping();
  const { text, lines } = readAnswer(answer);
  const { ideas, rest } = readIdeas(lines, day);
  const instead = guess ? [guess.change] : [];
  const { changes, problems } = organise(rest, apply(state.data, instead, true), asked, day);
  if (guess && !changes.length && !ideas.length && (problems.length || !text.endsWith("?"))) return;
  const told = Object.assign(guess?.told ?? say("assistant", ""), { content: answer, note: undefined, ...(asked.shareJournal && { private: true }) });
  if (!guess) messages.push(told);
  // New things are saved at once and can be undone. Whatever touches an existing record waits.
  const now = changes.filter((c) => !c.before || c.list === "journal" || (c.list === "wishes" && c.after)), later = changes.filter((c) => !now.includes(c));
  // The same entry, read better: someone who has it open for editing still edits this one.
  const entries = now.filter((c) => c.list === "spending");
  const same = guess && entries.length === 1 ? entries[0] : undefined;
  if (same) Object.assign(same, { id: guess!.change.id, after: { ...same.after!, id: guess!.change.id } });
  const problem = same ? await save(now.map((c) => (c === same ? { ...c, before: guess!.change.after } : c))) : now.length || guess ? await save(now, instead) : "";
  if (problem) noteOn(told, `The app could not save this: ${problem}`);
  if (problems.length) noteOn(told, `The app left out: ${problems.join(" ")}`);
  const said = text || (ideas.length ? "Here is how that would go." : changes.length ? "Noted." : problems.length ? "That could not be added yet." : "There was no answer. Try saying it another way.");
  const reply = article("assistant", said);
  if (ideas.length) {
    // The same name is the same idea, thought through again.
    const names = new Set(ideas.map((i) => i.name.toLowerCase()));
    await commit((data) => ({ ...data, whatIfs: [...data.whatIfs.filter((i) => !names.has(i.name.toLowerCase())), ...ideas] }));
    reply.append(inFull(() => ideaCard(ideas)));
  }
  const done = !problem && now.length ? saved(now, told) : undefined;
  if (problem) reply.append(waiting([{ title: "Not saved yet", changes: now, on: true }], told, problem));
  if (done) reply.append(done.box);
  if (photo) reply.append(keepPhoto(photo, (now.find((c) => c.list === "spending")?.after as Spend | undefined)?.date ?? day));
  if (later.length) reply.append(waiting(sorted(later, "Add this?", "Change this?", "Remove this?").map((g) => ({ ...g, on: true })), told));
  if (problems.length) reply.append(el("p", { className: "bad" }, problems.join(" ")));
  if (!changes.length && !problems.length && !ideas.length) reply.append(keep(text));
  node.replaceWith(reply);
  // Nobody is waiting for this one, so it does not pull the page along.
  if (!guess) follow(reply);
  await keepChat();
  return { text: said, saved: done ? now.map((c) => words(c.list, c.after!)) : [], open: Boolean(problem || later.length || problems.length || ideas.length || text.trim().endsWith("?") || !done), back: done?.back };
}

function keepPhoto({ file }: Photo, date: string) {
  const button = el("button", { type: "button", className: "keep" }, "Keep the photo in the journal");
  button.onclick = async () => {
    button.disabled = true;
    const ok = await addPhoto(file, (name) => saveDay(date, (day) => ({ photos: [...(day.photos ?? []), name] }))).catch(() => false);
    button.textContent = ok ? `Kept with ${fullDay(date)}` : "Keep the photo in the journal";
    button.disabled = ok;
  };
  return button;
}

function keep(text: string) {
  const button = el("button", { type: "button", className: "keep" }, "Save to today's journal");
  button.onclick = async () => {
    button.disabled = true;
    await saveTyping();
    const ok = await saveDay(todayIso(), (day) => ({ text: `${day.text}${day.text.trim() ? "\n\n" : ""}From the chat:\n${text}` }));
    refreshPage();
    button.textContent = ok ? "Saved to today's journal" : "Save to today's journal";
    button.disabled = ok;
  };
  return button;
}

const base64 = (bytes: Uint8Array<ArrayBuffer>) => new Promise<string>((done, wrong) => {
  const reader = new FileReader();
  reader.onload = () => done(String(reader.result).split(",")[1]);
  reader.onerror = wrong;
  reader.readAsDataURL(new Blob([bytes]));
});

/** A plain purchase does not wait for the AI. Not in the middle of a question from the chat. */
async function fileAtOnce(question: string, { manner, day = todayIso() }: Way): Promise<Outcome | undefined> {
  const last = messages.at(-1);
  if (last?.role === "assistant" && last.date === todayIso() && readAnswer(last.content).text.trim().endsWith("?")) return;
  const found = atOnce(question, state.data, day);
  if (!found || (await save([found.change]))) return;
  const { change, sure } = found;
  const asked = say("user", question, { date: day });
  const told = say("assistant", sure ? "Noted, same as last time." : "Noted.", { note: sure ? "The app filed this itself, the way it was filed before." : "The app filed this itself, as a guess." });
  messages.push(asked, told);
  bubble("user", question, ...from(day));
  const { box, back } = saved([change], told);
  const node = bubble("assistant", told.content, box);
  await keepChat();
  const outcome: Outcome = { text: told.content, saved: [words(change.list, change.after!)], open: false, back };
  if (!sure) {
    node.append(el("p", { className: "quiet sorting" }, `${PROVIDER[state.data.provider].name} is checking where it belongs.`));
    toRead++;
    outcome.later = sorting = sorting.then(() => readAgain(node, asked, { change, told }, manner)).finally(() => toRead--);
  }
  return outcome;
}

/** One after another, so ten quick entries do not start ten programs. */
let sorting: Promise<Outcome | undefined> = Promise.resolve(undefined), toRead = 0;

/**
 * Has the AI read what was filed as a guess, and puts its reading in the guess's place. Whatever the user did to the entry since stands.
 * shortcut: closing the app before the AI is done leaves the guess as it is, keep a list of open ones if that turns out to happen a lot.
 */
async function readAgain(node: HTMLElement, asked: Said, guess: Guess, manner = "", justSignedIn = false): Promise<Outcome | undefined> {
  const touched = () => !fits(state.data, [guess.change], true) || !messages.includes(asked);
  const rest = () => node.querySelector(".sorting")?.remove();
  if (touched()) return void rest();
  const { data } = state, before = apply(data, [guess.change], true);
  try {
    const answer = await askAI(data, `${ADVISOR_PROMPT}\n\n${ORGANISE_PROMPT}${manner}`, advisorContext(before, at(asked.date)), recent(data, asked));
    if (touched()) return void rest();
    const read = await answered(node, answer, before, asked.date, undefined, guess);
    if (!read) rest();
    return read;
  } catch (e) {
    rest();
    // It is logged either way. Only a sign-in is worth asking for.
    if (await signedOut(data.provider, String(e))) await failed(data.provider, String(e), () => readAgain(node, asked, guess, manner, true), justSignedIn);
    else node.append(el("p", { className: "quiet" }, `It stays as you typed it. ${e}`));
    return;
  }
}

let busy: Promise<Outcome> | undefined;
export const working = () => Boolean(busy || toRead);

/** Said under a message from the phone. */
let phone = false;
const from = (day: string) => (phone ? [el("p", { className: "quiet" }, `From your phone, ${day === todayIso() ? "today" : fullDay(day)}`)] : []);

async function exchange(question: string, photo: Photo | undefined, way: Way, justSignedIn: boolean): Promise<Outcome> {
  const { manner = "", day = todayIso(), again } = way;
  const box = $<HTMLTextAreaElement>("#question");
  const typed = !again && question === box.value.trim();
  if (typed) box.value = "";
  document.querySelectorAll("#thread .error").forEach((e) => e.remove());
  const known = photo ? undefined : await fileAtOnce(question, way);
  if (known) return known;

  const { data } = state;
  const shown = bubble("user", question, ...from(day), ...(photo ? [el("img", { alt: "The photo you sent", src: URL.createObjectURL(new Blob([photo.jpeg], { type: "image/jpeg" })) })] : []));
  const wait = bubble("waiting", `Waiting for ${PROVIDER[data.provider].name}…`);
  const asked = say("user", question, { date: day, ...(photo && { note: "A photo came with this message." }) });
  messages.push(asked);
  try {
    const answer = await askAI(data, `${ADVISOR_PROMPT}\n\n${ORGANISE_PROMPT}${manner}`, advisorContext(data, at(day)), recent(data, asked), photo && (await base64(photo.jpeg)));
    return (await answered(wait, answer, data, day, photo))!;
  } catch (e) {
    // Drop the unanswered question so it can be asked again without a duplicate.
    messages = messages.filter((m) => m !== asked);
    wait.remove();
    shown.remove();
    if (typed && !box.value) box.value = question;
    if (photo && !again && !attached) attach(photo);
    await failed(data.provider, String(e), again ?? (() => ask(question, photo, way, true)), justSignedIn);
    return { text: "That did not get an answer.", saved: [], open: true, failed: true };
  }
}

/** One thing at a time: each answer is worked out on the records the one before left. */
function ask(question: string, photo?: Photo, way: Way = {}, justSignedIn = false) {
  if (!question || busy) return;
  calm = phone = Boolean(way.again);
  // A photo that is waiting for its message goes on waiting.
  if (!phone) attach(undefined);
  const buttons = document.querySelectorAll<HTMLButtonElement>("#ask [type=submit], #ask [data-ask]");
  buttons.forEach((b) => (b.disabled = true));
  busy = exchange(question, photo, way, justSignedIn).finally(() => {
    busy = undefined;
    calm = phone = false;
    buttons.forEach((b) => (b.disabled = false));
  });
  return busy;
}

/** For whatever comes from outside the chat. It waits its turn. */
async function askNext(question: string, photo: Photo | undefined, way: Way): Promise<Outcome> {
  while (busy) await busy;
  return ask(question, photo, way)!;
}
export const quickAsk = (question: string) =>
  askNext(question, undefined, { manner: "\n\nThis message comes from a small box over another app. Reply in one or two short sentences, without lists." });

const LONGEST = 2000;
/** Takes in one file from the phone, as if it had been said in the chat on that day. */
export async function phoneAsk(file: File, day: string, again: () => void): Promise<Outcome> {
  const way = { day, again, manner: "\n\nThis message was written on their phone, on the day given as today, and is only being read now. Reply in one or two short sentences." };
  try {
    if (isPhoto(file)) return await askNext("Here is a photo from my phone. If it shows a receipt, a bill or a payment, log it.", { file, jpeg: await copyOf(file) }, way);
    const text = (await file.text()).trim();
    if (text.length > LONGEST) throw `${file.name} is too long to be a message, so it was not read.`;
    return text ? await askNext(text, undefined, way) : { text: "", saved: [], open: false };
  } catch (e) {
    $("#thread").append(article("assistant", `${e} It is in the Done folder of the folder for your phone.`));
    return { text: String(e), saved: [], open: true };
  }
}

// A photo of a receipt waits in the box until the message is sent.
let attached: Photo | undefined;
function attach(photo: Photo | undefined) {
  attached = photo;
  $("#attached").hidden = !photo;
  $("#attached").replaceChildren(...(photo ? [
    el("img", { alt: "", src: URL.createObjectURL(new Blob([photo.jpeg], { type: "image/jpeg" })) }), el("span", { className: "quiet" }, "Send it as it is, or add a few words."),
    el("button", { type: "button", className: "plain", onclick: () => attach(undefined) }, "Remove"),
  ] : []));
}
const isPhoto = (file: File) => file.type.startsWith("image/") || /\.(jpe?g|png|heic|webp)$/i.test(file.name);
async function openPhoto(file: File) {
  if ($("#today").hidden && $("#advisor").hidden) show("advisor");
  try {
    attach({ file, jpeg: await copyOf(file) });
    $("#question").focus();
  } catch (e) {
    bubble("error", String(e));
  }
}

$("#ask").onsubmit = (event) => {
  event.preventDefault();
  ask($<HTMLTextAreaElement>("#question").value.trim() || (attached ? "Here is a receipt." : ""), attached);
};
$("#question").onpaste = (event) => {
  const photo = [...(event.clipboardData?.files ?? [])].find(isPhoto);
  if (!photo) return;
  event.preventDefault();
  openPhoto(photo);
};
$("#question").onkeydown = (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $<HTMLFormElement>("#ask").requestSubmit();
  }
};
document.querySelectorAll<HTMLButtonElement>("#ask [data-ask]").forEach((b) => (b.onclick = () => ask(b.dataset.ask!)));

// Bank statements

const file = $<HTMLInputElement>("#statement-file");
$("#statement").onclick = () => file.click();
const take = (picked: File) => (isPhoto(picked) ? openPhoto(picked) : openStatement(picked));
file.onchange = () => {
  const [picked] = file.files!;
  file.value = "";
  if (picked) take(picked);
};

// The same for a file dropped anywhere on the window. Left alone, the page would open the file in place of the app.
const mayDrop = () => state.writable && $("#welcome").hidden && !document.querySelector("dialog[open]");
let dragging: number | undefined;
window.addEventListener("dragover", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = mayDrop() ? "copy" : "none";
  $("#drop").hidden = !mayDrop();
  // It is said again and again while the file is over the window, so silence means that it left.
  clearTimeout(dragging);
  dragging = window.setTimeout(() => { $("#drop").hidden = true; }, 500);
});
window.addEventListener("drop", (event) => {
  const files = event.dataTransfer?.files;
  if (!files?.length) return;
  event.preventDefault();
  clearTimeout(dragging);
  $("#drop").hidden = true;
  if (!mayDrop()) return;
  take(files[0]);
  if (files.length > 1) notice(`Only ${files[0].name} was taken. Drop one file at a time.`);
});

async function openStatement(file: File) {
  show("advisor");
  const { provider } = state.data;
  const accounts = state.data.accounts.filter((a) => a.type !== "person");
  const node = bubble("assistant", `Opening ${file.name}…`);
  const text = node.querySelector("p")!;
  const box = el("div", {});
  const cancel = el("button", { type: "button", onclick: () => node.remove() }, "Cancel");
  node.append(box);
  if (!accounts.length) {
    text.textContent = "First tell me which account this statement is for and what is in it now. Then choose the file again.";
    return;
  }
  let lines: string[];
  try {
    lines = (await readLines(file, (wrong) => new Promise((answer) => {
      text.textContent = wrong ? "That password did not open the file. Try again." : `${file.name} is locked. Its password is used here to open it and is not kept or sent.`;
      const input = el("input", { type: "password", autocomplete: "off", required: true, ariaLabel: "Password of the file" });
      const form = el("form", { className: "actions" }, input, el("button", { type: "submit", className: "primary" }, "Open"), cancel);
      form.onsubmit = (event) => {
        event.preventDefault();
        box.replaceChildren();
        answer(input.value);
      };
      box.replaceChildren(form);
      input.focus();
    }))).map((line) => datesToCommon(hideNumbers(line)));
    if (lines.length > MOST_LINES) throw "This statement is too long to read in one go. Choose one for a shorter time.";
  } catch (e) {
    text.textContent = String(e);
    box.replaceChildren();
    return;
  }

  const whole = lines.join("\n").toLowerCase();
  const guess = accounts.length === 1 ? accounts[0] : accounts.find((a) => whole.includes(a.name.toLowerCase()));
  const select = el("select", { ariaLabel: "Account of this statement" }, el("option", { value: "" }, "Choose the account"), ...accounts.map((a) => el("option", { value: a.id }, a.name)));
  select.value = guess?.id ?? "";
  const go = el("button", { type: "button", className: "primary", disabled: !select.value }, "Check it");
  select.onchange = () => (go.disabled = !select.value);
  text.textContent = `Which account is ${file.name} for? Its text goes to ${PROVIDER[provider].name} to be read, with the names in your plan. Long numbers, such as account and card numbers, are taken out first. Nothing changes until you have seen what differs.`;
  box.replaceChildren(el("div", { className: "actions" }, select, go, cancel));
  go.onclick = () => {
    node.remove();
    checkStatement(file.name, lines, accounts.find((a) => a.id === select.value)!);
  };
  node.scrollIntoView({ block: "nearest" });
}

async function checkStatement(name: string, lines: string[], account: Account, justSignedIn = false) {
  const { data } = state;
  const parts = pieces(lines);
  const wait = bubble("waiting", "");
  let done = 0;
  const tell = () => (wait.querySelector("p")!.textContent = `${PROVIDER[data.provider].name} is reading ${name}${parts.length > 1 ? `, ${done} of ${parts.length} parts done` : ""}. This can take a minute or two.`);
  tell();
  try {
    const answers: string[] = [];
    let next = 0;
    // Three at a time, so a long statement neither takes forever nor starts a dozen programs at once.
    await Promise.all([1, 2, 3].map(async () => {
      while (next < parts.length) {
        const i = next++;
        answers[i] = await askAI(data, STATEMENT_PROMPT, statementContext(data, account), [{ role: "user", content: parts[i] }]);
        done++;
        tell();
      }
    }));
    await saveTyping();
    review(name, readRows(answers, lines.join("\n"), todayIso()), account.id);
    wait.remove();
  } catch (e) {
    wait.remove();
    await failed(data.provider, String(e), () => checkStatement(name, lines, account, true), justSignedIn);
  }
}

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

function review(name: string, statement: Statement, id: string) {
  const account = state.data.accounts.find((a) => a.id === id);
  if (!account) throw "That account was removed in the meantime.";
  const check = compare(statement, state.data, account);
  const { matched, missing, different, elsewhere, extra } = check;
  const sums = addsUp(statement, account);
  const day = (iso: string) => longDate(iso, { month: "long", day: "numeric", year: "numeric" });
  // A balance from a reading that does not add up is no basis for changing the account.
  const fix = (data: Data) => (sums === false ? [] : [balanceFix(data, id, statement, check)].filter((c) => c !== null));
  const off = fix(apply(state.data, [...missing, ...different, ...elsewhere]));

  const summary = [
    `${name} has ${many(statement.rows.length, "transaction", "transactions")} from ${day(statement.from)} to ${day(statement.to)}.`,
    matched === statement.rows.length ? "All of them match your log." : `${matched} match your log.`,
    missing.length && `${many(missing.length, "is", "are")} missing here.`,
    different.length && `${many(different.length, "has", "have")} a different amount.`,
    elsewhere.length && `${many(elsewhere.length, "is", "are")} logged on another account or on none.`,
    extra.length && `${many(extra.length, "entry of yours is", "entries of yours are")} not on the statement.`,
    statement.left && `${many(statement.left, "line", "lines")} could not be read with certainty and ${statement.left === 1 ? "was" : "were"} left out.`,
    sums === true && "They add up to the balance the bank printed.",
    sums === false && "They do not add up to the balance the bank printed, so something was misread or missed. Compare this list with the statement before you save it.",
  ].filter(Boolean).join(" ");
  const told = say("assistant", summary);
  messages.push(say("user", `Check the bank statement ${name} for ${account.name} against my log.`), told);
  keepChat();

  const reply = bubble("assistant", summary);
  const groups: Group[] = [
    { title: "Missing here", changes: missing, on: true },
    { title: "Different amount", changes: different, on: true },
    { title: "On another account", changes: elsewhere, on: true },
    { title: "Not on the statement. Tick to remove", changes: extra, on: false },
  ];
  const balance = off.length ? `The bank says ${inFull(() => money(statement.closing!))} ${account.type === "credit" ? "was owed" : "was in the account"} on ${day(statement.to)}.` : "";
  if (groups.some((g) => g.changes.length)) {
    if (balance) reply.append(el("p", { className: "quiet" }, `${balance} Saving also sets ${account.name} to match that.`));
    reply.append(waiting(groups, told, "", fix));
  } else if (balance) {
    reply.append(el("p", { className: "quiet" }, balance), waiting([{ title: `Set ${account.name} to match`, changes: off, on: true }], told));
  }
  reply.scrollIntoView({ block: "start" });
}

// The two places it shows

const share = $<HTMLInputElement>("#share-journal");
share.onchange = () => commit((data) => ({ ...data, shareJournal: share.checked }));
$("#whole-chat").onclick = () => show("advisor");

beside.push(() => {
  const home = $("#today").hidden ? $("#advisor") : $("#today-chat");
  if ($("#chat").parentElement !== home) home.append($("#chat"));
  $("#clear-chat").hidden = !state.data.chat.length;
  const { shareJournal, provider } = state.data;
  share.checked = shareJournal;
  share.disabled = !state.writable;
  $("#privacy").textContent = `Goes to ${PROVIDER[provider].name} with your accounts, plan and last 90 days of spending${shareJournal ? ", and your moods and journal from the last 30 days" : ". Your journal stays here"}. `
    + "Advice here is general guidance from an AI, not a licensed adviser.";
});

/** Shows what was said before, once the records are open. */
export function openChat(most = 30) {
  messages = state.data.chat.map((m) => ({ ...m }));
  const start = Math.max(0, messages.length - most);
  $("#thread").replaceChildren();
  if (start) $("#thread").append(el("button", { type: "button", className: "plain earlier", onclick: () => openChat(most + 60) }, "Show earlier messages"));
  let date = "";
  for (const m of messages.slice(start)) {
    if (m.date !== date) $("#thread").append(el("p", { className: "when quiet" }, fullDay(m.date)));
    date = m.date;
    bubble(m.role, m.role === "assistant" ? readAnswer(m.content).text || "Noted." : m.content).classList.add("earlier");
  }
}

$("#clear-chat").onclick = async () => {
  const before = messages;
  messages = [];
  if (!(await keepChat())) return void (messages = before);
  openChat();
  draw();
  const undo = el("button", { type: "button" }, "Undo");
  undo.onclick = async () => {
    messages = before;
    if (!(await keepChat())) return;
    openChat();
    draw();
    $("#undo").replaceChildren();
  };
  $("#undo").replaceChildren("Conversation cleared. ", undo);
};

const GREETING = `Let's set up your money. Tell me about any of these, all at once or one by one:

- Your bank accounts, cards and cash, and what is in each one now
- What you earn and when it comes in
- What you pay regularly, such as rent
- What you owe
- What you are saving for

For example: I have 52,000 in my bank account and 3,000 in cash. My salary is 80,000 on the 1st, and rent is 20,000 on the 3rd.`;

/** The way to begin, said in the chat. */
export const greet = (first = "") => { bubble("assistant", first + GREETING).querySelector("h2")!.textContent = "To begin"; };

views.advisor = {
  /** With words, has them ready to finish or send. */
  open(text) {
    const box = $<HTMLTextAreaElement>("#question");
    if (text) box.value = text;
    const { accounts, income, expenses, spending } = state.data;
    if (![accounts, income, expenses, spending].some((list) => list.length) && !$("#thread").children.length) {
      greet();
    }
    requestAnimationFrame(() => {
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
      $("#thread").lastElementChild?.scrollIntoView({ block: "nearest" });
    });
  },
  draw() {},
};
