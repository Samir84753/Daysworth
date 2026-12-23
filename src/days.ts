// Today and Journal: a page for the day's words and photos, with its money beside it.
import { $, commit, draw, el, longDate, money, notice, openEditor, put, remove, roughly, settled, show, state, todayIso, undoable, views } from "./app";
import { bsDate } from "./bs";
import { addPeriods, dueUntil, type Due } from "./due";
import { toCents, total } from "./finance";
import { MOODS, accountOf, journalQuestion, monthView, partOf, type JournalDay, type Spend } from "./month";
import { findEntries, monthsSoFar } from "./patterns";
import { addPhoto, openPhoto, picture } from "./photos";
import { again, ready, weigh, type Wish } from "./wish";
import { reach, workTime } from "./worth";

/** A thin bar for how much of an amount is used. */
export function meter(used: number, of: number, label: string) {
  const width = of > 0 ? Math.min(100, Math.max(0, (used / of) * 100)) : used > 0 ? 100 : 0;
  return el("div", { className: "meter", role: "img", ariaLabel: label }, el("div", { style: `width: ${width}%` }));
}

// Money

/** The one choice in the log form: it sets both what kind of entry this is and where it belongs. */
function partOptions() {
  const { accounts, income, expenses, debts, goals } = state.data;
  const group = (label: string, kind: Spend["kind"], entries: { id: string; name: string }[]) =>
    entries.length ? [el("optgroup", { label }, ...entries.map((e) => el("option", { value: `${kind}:${e.id}` }, e.name)))] : [];
  return [
    ...group("Day-to-day", "spent", expenses.filter((e) => e.bill === false)),
    el("option", { value: "spent:" }, "Not in my plan"),
    ...group("Income in my plan", "received", income),
    el("option", { value: "received:" }, "Extra income"),
    ...group("Set aside for a goal", "saved", goals),
    ...(accounts.length > 1 ? group("Move to an account, or pay off a card", "moved", accounts.filter((a) => a.type !== "person")) : []),
    ...group("Lend to, or pay back", "moved", accounts.filter((a) => a.type === "person")),
    ...group("Fixed bills", "spent", expenses.filter((e) => e.bill !== false)),
    ...group("Debt payments", "spent", debts),
  ];
}
function readPart(value: string): Pick<Spend, "kind" | "part"> {
  const cut = value.indexOf(":");
  return { kind: value.slice(0, cut) as Spend["kind"], part: value.slice(cut + 1) || null };
}

const accountOptions = () => {
  const people = state.data.accounts.filter((a) => a.type === "person");
  const options = (list: typeof people) => list.map((a) => el("option", { value: a.id }, a.name));
  return [
    el("option", { value: "" }, "no account"), ...options(state.data.accounts.filter((a) => a.type !== "person")),
    ...(people.length ? [el("optgroup", { label: "People" }, ...options(people))] : []),
  ];
};
/** Keeps an account only where one applies: money set aside for a goal stays where it is. */
function withAccount(s: Spend, account: string): Spend {
  const { account: _, ...rest } = s;
  return account && s.kind !== "saved" ? { ...rest, account } : rest;
}
/** Says what is wrong with the account chosen, or nothing. */
const accountProblem = ({ kind, part, account }: Pick<Spend, "kind" | "part" | "account">) =>
  kind !== "moved" ? "" : !account ? "Choose the account the money left." : account === part ? "Choose two different accounts." : "";

/** The one used last. */
const usualAccount = () => state.data.spending.findLast((s) => s.account && !isPerson(s.account))?.account ?? state.data.accounts.find((a) => a.type !== "person")?.id ?? "";

/** Also used for an entry that is not in the log yet: saving adds it. */
function editSpend(s: Spend, isNew = false) {
  // Falls back to "Not in my plan" when the line it belonged to was deleted.
  const options = partOptions();
  const value = `${s.kind}:${s.part ?? ""}`;
  const known = options.some((o) => o instanceof HTMLOptionElement ? o.value === value : [...o.children].some((c) => (c as HTMLOptionElement).value === value));
  openEditor(
    isNew ? "Log entry" : "Edit entry",
    [
      { name: "amount", label: "Amount", type: "number", min: "0.01" },
      { name: "name", label: "What was it?", type: "text" },
      { name: "part", label: "Part of the plan", type: "select", options },
      ...(state.data.accounts.length ? [{ name: "account", label: "Account", type: "select" as const, options: accountOptions(), optional: true }] : []),
      { name: "date", label: "Day", type: "date", max: todayIso() },
    ],
    { ...s, part: known ? value : s.kind === "received" ? "received:" : "spent:", account: accountOf(state.data, s) ? s.account : "" } as Record<string, string | number>,
    async (v) => {
      const next = withAccount({ ...s, ...v, ...readPart(String(v.part)) } as Spend, String(v.account ?? s.account ?? ""));
      const problem = accountProblem(next);
      if (problem) {
        notice(problem);
        return false;
      }
      if (next.kind !== "spent") delete next.worth;
      return put("spending", next);
    },
    isNew ? undefined : () => remove("spending", s.id),
  );
}

const isPerson = (id?: string | null) => state.data.accounts.some((a) => a.id === id && a.type === "person");

/** Where the money went and what it was part of. */
export function place(s: Spend) {
  const part = partOf(state.data, s), account = accountOf(state.data, s);
  if (s.kind === "moved" && isPerson(s.part)) return `To ${part}, from ${account ?? "an account since removed"}`;
  if (s.kind === "moved" && isPerson(s.account)) return `From ${account}, to ${part}`;
  if (s.kind === "spent" && isPerson(s.account)) return `${part}, paid by ${account}`;
  return s.kind === "saved" ? `Set aside for ${part}` : s.kind === "moved" ? `Moved from ${account ?? "an account since removed"} to ${part}` : account ? `${part}, ${account}` : part;
}

function spendRow(s: Spend) {
  const next = s.worth === undefined ? "yes" : s.worth === "yes" ? "no" : undefined;
  const verdict = s.worth === "yes" ? "Worth it" : s.worth === "no" ? "Not worth it" : "Worth it?";
  const sign = s.kind === "received" ? "+" : "";
  const work = s.kind === "spent" ? workTime(state.data, s.amount) : "";
  return el("li", {},
    el("button", { type: "button", className: "entry", title: `Edit ${s.name}`, disabled: !state.writable, onclick: () => editSpend(s) },
      el("strong", {}, s.name), el("span", { className: "amount" }, sign + money(s.amount))),
    el("span", { className: "quiet" }, `${place(s)}${work && `. ${work} of work`}`),
    ...(s.kind === "spent" ? [el("button", {
      type: "button", className: `plain worth ${s.worth ?? ""}`, disabled: !state.writable, ariaLabel: `${s.name}: ${verdict}. Change.`,
      onclick: () => put("spending", { ...s, worth: next } as Spend),
    }, verdict)] : []),
  );
}
const spendList = (entries: Spend[]) => el("ul", { className: "log" }, ...entries.map(spendRow));

// Words

const dayOf = (date: string): JournalDay => state.data.journal.find((j) => j.date === date) ?? { date, mood: 0, text: "" };

/** Quiet by default: redrawing would take the text box away from someone who is typing in it. */
export function saveDay(date: string, change: (day: JournalDay) => Partial<JournalDay>, redraw = false) {
  return commit((data) => {
    const old = data.journal.find((j) => j.date === date) ?? { date, mood: 0, text: "" };
    const day = { ...old, ...change(old) };
    const rest = data.journal.filter((j) => j.date !== date);
    return { ...data, journal: day.mood || day.text.trim() || day.photos?.length || day.review ? [...rest, day] : rest };
  }, redraw);
}

const moodDot = (mood: number) => el("span", { className: `dot mood-${mood}`, ariaHidden: "true" });

/** The year is said only when it is not this one. */
const dayTitle = (date: string, options: Intl.DateTimeFormatOptions) =>
  longDate(date, { ...options, year: date.slice(0, 4) === todayIso().slice(0, 4) ? undefined : "numeric" });
export const fullDay = (date: string) => dayTitle(date, { weekday: "long", month: "long", day: "numeric" });

const nepali = (date: string) => (state.data.bikramSambat ? bsDate(date) : "");

/** The page last opened. The chat can add to the same day, so it saves what is being typed first and shows the result after. */
let page: { save: () => Promise<unknown> | undefined; refresh: () => void } | undefined;
export const saveTyping = () => page?.save();
export const refreshPage = () => page?.refresh();

/** The page for one day: mood, photos and words, each saved as it changes. */
function dayPage(date: string, question: () => string, changed = () => {}): HTMLElement[] {
  const day = dayOf(date);
  const status = el("p", { className: "quiet", role: "status" });
  const report = (ok: boolean) => {
    status.textContent = ok ? "Saved on this computer" : "Not saved. Your words are still here; try again.";
    if (ok) changed();
  };

  const press = (mood: number) => moods.querySelectorAll("button").forEach((b, n) => (b.ariaPressed = String(n + 1 === mood)));
  const moods = el("div", { className: "moods", role: "group", ariaLabel: "How was the day?" });
  moods.append(...MOODS.slice(1).map((label, i) => {
    const button = el("button", { type: "button", ariaPressed: String(day.mood === i + 1), disabled: !state.writable }, moodDot(i + 1), label);
    button.onclick = async () => {
      const mood = button.ariaPressed === "true" ? 0 : i + 1;
      const ok = await saveDay(date, () => ({ mood }));
      if (ok) press(mood);
      report(ok);
    };
    return button;
  }));

  const photos = el("div", { className: "photos" });
  const drawPhotos = () => photos.replaceChildren(...(dayOf(date).photos ?? []).map((name, i) => {
    const alt = `Photo ${i + 1} from ${fullDay(date)}`;
    return el("button", { type: "button", title: "See the whole photo", onclick: () => openPhoto(name, alt, date, () => { drawPhotos(); report(true); }) }, picture(name, alt));
  }));
  drawPhotos();
  const file = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  file.onchange = async () => {
    status.textContent = "Adding…";
    try {
      for (const f of file.files!) {
        const ok = await addPhoto(f, (name) => saveDay(date, (d) => ({ photos: [...(d.photos ?? []), name] })));
        if (!ok) throw "The photo was not saved. Try again.";
        report(true);
      }
    } catch (e) {
      status.textContent = String(e);
    }
    file.value = "";
    drawPhotos();
  };

  const box = el("textarea", { className: "voice", value: day.text, placeholder: question(), ariaLabel: `Journal for ${fullDay(date)}`, disabled: !state.writable });
  let timer: number | undefined;
  const save = async () => {
    clearTimeout(timer);
    timer = undefined;
    const text = box.value;
    report(await saveDay(date, () => ({ text })));
  };
  box.oninput = () => {
    status.textContent = "Saving…";
    clearTimeout(timer);
    timer = window.setTimeout(save, 300);
  };
  box.onblur = () => {
    if (timer !== undefined) save();
  };
  page = {
    save: () => (timer === undefined ? undefined : save()),
    refresh: () => {
      box.value = dayOf(date).text;
      // It can name an amount, which may have been hidden since.
      box.placeholder = question();
      press(dayOf(date).mood);
    },
  };
  return [
    el("header", {}, el("div", {}, el("h1", {}, longDate(date, { weekday: "long" })), el("p", { className: "quiet" }, [dayTitle(date, { month: "long", day: "numeric" }), nepali(date)].filter(Boolean).join(", ")))),
    moods, photos, box,
    ...(day.review ? [el("section", { className: "review", ariaLabel: `Look back at ${longDate(date, { month: "long" })}` }, el("h2", {}, `Looking back at ${longDate(date, { month: "long" })}`), el("p", { className: "voice" }, day.review))] : []),
    el("footer", {},
      el("button", { type: "button", className: "plain", disabled: !state.writable, onclick: () => file.click() }, "Add a photo"), file,
      el("button", { type: "button", className: "plain", onclick: () => show("advisor", `What stands out about ${fullDay(date)}, and what could I do differently?`) }, "Talk about this day"),
      status),
  ];
}

// What comes round again

const asEntry = ({ date, kind, name, amount, id, account }: Due): Spend => ({ id: crypto.randomUUID(), date, kind, name, amount, part: id, ...(account && { account }) });

function dueRow(due: Due) {
  const account = state.data.accounts.find((a) => a.id === due.account)?.name;
  const day = longDate(due.date, { month: "long", day: "numeric" });
  const skip = () => commit((data) => ({
    ...data, [due.list]: (data[due.list] as { id: string }[]).map((e) => (e.id === due.id ? { ...e, next: addPeriods(due.date, due.per, 1) } : e)),
  }));
  return el("li", {},
    el("button", { type: "button", className: "entry", title: `Change ${due.name} before logging it`, disabled: !state.writable, onclick: () => editSpend(asEntry(due), true) },
      el("strong", {}, due.name), el("span", { className: "amount" }, (due.kind === "received" ? "+" : "") + money(due.amount))),
    el("span", { className: "quiet" }, account ? `${day}, ${account}` : day),
    el("span", { className: "answers" },
      el("button", { type: "button", className: "plain", disabled: !state.writable, ariaLabel: `Skip ${due.name} this time`, onclick: skip }, "Skip"),
      el("button", { type: "button", className: "plain", disabled: !state.writable, ariaLabel: `${due.name} ${due.kind === "received" ? "came in" : "is paid"}: log it`, onclick: () => put("spending", asEntry(due)) }, due.kind === "received" ? "Received" : "Paid")),
  );
}

function drawDue() {
  const today = todayIso();
  const all = dueUntil(state.data, addPeriods(today, "week", 2), today);
  const due = all.filter((d) => d.date <= today), soon = all.filter((d) => d.date > today);
  const logAll = () => commit((data) => ({ ...data, spending: [...data.spending, ...due.map(asEntry)] }));
  const listed = soon.slice(0, 4).map((d) => `${d.name} on ${longDate(d.date, { month: "long", day: "numeric" })}`);
  if (soon.length > 4) listed.push(`${soon.length - 4} more`);
  $("#due").hidden = !all.length;
  $("#due").replaceChildren(
    el("h2", {}, due.length ? "Due" : "Coming up"),
    ...(due.length ? [el("ul", { className: "log" }, ...due.map(dueRow))] : []),
    ...(due.length > 1 ? [el("button", { type: "button", disabled: !state.writable, onclick: logAll }, `Log all ${due.length}`)] : []),
    ...(soon.length ? [el("p", { className: "quiet" }, `${due.length ? "Coming up: " : ""}${new Intl.ListFormat("en").format(listed)}.`)] : []),
  );
}

// What they slept on

/** What to do about something they want. Buying it is an entry in the log, so deleting that brings the wish back. */
export function wishActions(wish: Wish, askAgain = false) {
  const change = async (next: Wish, said: string) => { if (await put("wishes", next)) undoable(said, () => put("wishes", wish)); };
  const button = (text: string, onclick: () => unknown) => el("button", { type: "button", className: "plain", disabled: !state.writable, onclick }, text);
  return el("div", { className: "actions" },
    button("I bought it", () => put("spending", asBought(wish))),
    ...(askAgain ? [button("Wait a week", () => { const next = again(wish, todayIso()); return change(next, `${wish.name} comes back on ${longDate(next.until)}.`); })] : []),
    button("Let it go", () => change({ ...wish, dropped: todayIso() }, `Let go of ${wish.name}. ${money(wish.amount)} stays with you.`)));
}
const asBought = ({ name, amount, part }: Wish): Spend => withAccount({ id: crypto.randomUUID(), date: todayIso(), kind: "spent", name, amount, part }, usualAccount());

/** What there is to weigh, a line for each. What is not known is left out. */
function weighed(wish: Wish): string[] {
  const { days, left, part, marked, lift, mood } = weigh(state.data, wish, new Date());
  const work = workTime(state.data, wish.amount), costs = days && `${days.toLocaleString()} ${days === 1 ? "day" : "days"} of living`;
  return [
    costs && work ? `Costs ${costs} and takes ${work} to earn.` : costs ? `Costs ${costs}.` : work ? `Takes ${work} to earn.` : "",
    left === null ? "" : left < 0 ? `Puts you ${money(-left)} over this month.` : `Leaves ${roughly(left)} for this month.`,
    marked ? `${marked.yes || "None"} of ${marked.count} things you marked under ${part} ${marked.yes === 1 ? "was" : "were"} worth it.${marked.regrets.length ? ` ${new Intl.ListFormat("en").format(marked.regrets)} ${marked.regrets.length === 1 ? "was" : "were"} not.` : ""}` : "",
    lift ? `Days with ${part} in them tend to feel ${lift.difference < 0 ? "worse" : "better"} than others.` : "",
    mood === 1 || mood === 2 ? `You first wanted it on a ${MOODS[mood].toLowerCase()} day.` : "",
  ].filter(Boolean);
}

function drawSlept() {
  const [wish, ...more] = ready(state.data, todayIso());
  $("#slept").hidden = !wish;
  if (!wish) return;
  const { slept } = weigh(state.data, wish, new Date());
  $("#slept").replaceChildren(
    el("h2", {}, slept ? `You slept on it for ${slept} ${slept === 1 ? "day" : "days"}` : "Do you still want it?"),
    el("div", { className: "log" }, el("button", { type: "button", className: "entry", title: `Change ${wish.name} before logging it`, disabled: !state.writable, onclick: () => editSpend(asBought(wish), true) },
      el("strong", {}, wish.name), el("span", { className: "amount" }, money(wish.amount)))),
    el("ul", {}, ...weighed(wish).map((line) => el("li", {}, line))),
    wishActions(wish, true),
    ...(more.length ? [el("p", { className: "quiet" }, `${more.length} more after this.`)] : []));
}

// Today

let shownDay = "";

/** The figure the app is named after. */
function drawReach() {
  const lasts = reach(state.data, new Date());
  $("#reach").hidden = !lasts;
  if (!lasts) return;
  const { days, cost, until, change } = lasts;
  const far = Number(until.slice(0, 4)) - Number(todayIso().slice(0, 4)) > 50;
  $("#reach").replaceChildren(
    el("h2", {}, "What you have would last"),
    el("p", { className: days ? "figure" : "figure over" }, far ? "50 years or more" : `${days.toLocaleString()} ${days === 1 ? "day" : "days"}`),
    el("p", { className: "quiet" }, [
      days && !far ? `Until ${dayTitle(until, { month: "long", day: "numeric" })}, at ${roughly(cost)} a day and with nothing coming in.` : `At ${roughly(cost)} a day, with nothing coming in.`,
      change && !far && `${Math.abs(change).toLocaleString()} ${Math.abs(change) === 1 ? "day" : "days"} ${change > 0 ? "more" : "less"} than a month ago.`,
    ].filter(Boolean).join(" ")),
    el("button", { type: "button", className: "plain", onclick: () => show("ahead") }, "See what is ahead"),
  );
}

/** In the first week of a month, offers to look back at the one that ended. */
function drawLookBack() {
  const months = monthsSoFar(state.data, new Date(), 2);
  const past = months.length === 2 ? months[0] : "";
  const offer = past && Number(todayIso().slice(8)) <= 7 && state.data.spending.filter((s) => s.date.startsWith(past)).length >= 5
    && !state.data.journal.some((j) => j.review && j.date.startsWith(past));
  const name = past && longDate(`${past}-01`, { month: "long" });
  $("#look-back").hidden = !offer;
  $("#look-back").replaceChildren(el("h2", {}, `${name} is over`), el("button", { type: "button", onclick: () => show("month", past) }, `Look back at ${name}`));
}

function drawToday() {
  drawReach();
  drawLookBack();
  drawSlept();
  const { data, writable } = state;
  const today = new Date();
  const v = monthView(data, todayIso().slice(0, 7), today);
  const lastDay = longDate(v.days.at(-1)!.date, { month: "long", day: "numeric" });
  const aside = [v.bills && "bills", v.debtPayments && "debt payments", v.goalNeed && "goals"].filter(Boolean) as string[];
  const asideText = aside.length ? ` Your ${new Intl.ListFormat("en").format(aside)} are already set aside.` : "";
  const whole = v.liveOn + v.received;
  $("#left").replaceChildren(...(!v.income && !v.received ? [
    el("h2", {}, "Start by telling me about your money"),
    el("p", { className: "quiet" }, "For example: I have 5,200 in my bank account and 60 in cash. My salary is 3,100 on the 1st, and rent is 1,350."),
  ] : [
    el("h2", {}, v.left < 0 ? "Over this month" : `Left in ${longDate(shownDay, { month: "long" })}`),
    el("p", { className: v.left < 0 ? "figure over" : "figure" }, v.left < 0 ? money(-v.left) : roughly(v.left)),
    meter(whole - v.left, whole, `${money(toCents(whole - v.left))} of ${money(whole)} used`),
    el("p", { className: "quiet" }, v.left < 0
      ? "Bills, debt payments, goals and spending add up to more than what comes in."
      : `About ${roughly(v.left / v.daysLeft)} a day until ${lastDay}.${asideText}`),
  ]));

  drawDue();
  const form = $<HTMLFormElement>("#log-form");
  const part = form.elements.namedItem("part") as HTMLSelectElement;
  const chosen = part.value;
  part.replaceChildren(...partOptions());
  if ([...part.options].some((o) => o.value === chosen)) part.value = chosen;
  const account = form.elements.namedItem("account") as HTMLSelectElement;
  // Starts on the account used last, then stays on whatever was picked.
  const chosenAccount = account.options.length > 1 ? account.value : usualAccount();
  account.replaceChildren(...accountOptions());
  account.value = data.accounts.some((a) => a.id === chosenAccount) ? chosenAccount : "";
  phrase();
  form.querySelectorAll<HTMLInputElement>("input, select, button").forEach((c) => (c.disabled = !writable));

  const log = data.spending.filter((s) => s.date === shownDay).reverse();
  const first = !data.spending.some((s) => s.date.startsWith(shownDay.slice(0, 7)));
  $("#today-log").replaceChildren(
    log.length ? spendList(log)
      : el("p", { className: "quiet" }, first && today.getDate() > 1
        ? "Nothing logged this month yet. Starting partway through? Say what you have already spent, as one amount."
        : "Nothing logged today."),
  );

  const lines = v.lines.filter((l) => !l.fixed);
  $("#envelopes").hidden = !lines.length;
  $("#envelope-list").replaceChildren(...lines.map((l) => {
    const left = toCents(l.planned - l.spent);
    return el("div", { className: left < 0 ? "envelope over" : "envelope" },
      el("div", {}, el("span", {}, l.name), el("span", {}, left < 0 ? `${money(-left)} over` : `${money(left)} left`)),
      meter(l.spent, l.planned, `${money(l.spent)} of ${money(l.planned)} spent`),
    );
  }));
}

views.today = {
  open() {
    shownDay = todayIso();
    const day = $<HTMLFormElement>("#log-form").elements.namedItem("date") as HTMLInputElement;
    day.max = shownDay;
    day.value = shownDay;
    $("#log-status").textContent = "";
    $("#today-day").replaceChildren(...dayPage(shownDay, () => journalQuestion(state.data, new Date(), money)));
  },
  draw: drawToday,
};

/** Names the two choices for each kind of entry. */
function phrase() {
  const fields = $<HTMLFormElement>("#log-form").elements;
  const account = fields.namedItem("account") as HTMLSelectElement;
  const { kind } = readPart((fields.namedItem("part") as HTMLSelectElement).value);
  const [part, using] = { spent: ["Part of plan", "Paid with"], received: ["Income", "Into"], saved: ["Goal", ""], moved: ["Moved to", "Out of"] }[kind];
  account.setCustomValidity("");
  $("#using").hidden = !using || !state.data.accounts.length;
  $("#say-using").textContent = using;
  $("#say-part").textContent = part;
}

/** Left open overnight, the page would otherwise file today's words under yesterday. */
window.addEventListener("focus", async () => {
  if (shownDay && shownDay !== todayIso() && !$("#today").hidden) {
    await settled();
    show("today");
  }
});

export function setUpLogForm() {
  const form = $<HTMLFormElement>("#log-form");
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  // The same shop usually belongs to the same part of the plan.
  field("name").onchange = () => {
    const name = field("name").value.trim().toLowerCase();
    const last = state.data.spending.findLast((s) => s.name.toLowerCase() === name);
    const value = last && `${last.kind}:${last.part ?? ""}`;
    if (value && [...(field("part") as unknown as HTMLSelectElement).options].some((o) => o.value === value)) field("part").value = value;
    if (last?.account && accountOf(state.data, last)) field("account").value = last.account;
    phrase();
  };
  field("part").onchange = field("account").onchange = phrase;
  form.onsubmit = async (event) => {
    event.preventDefault();
    const name = field("name").value.trim();
    if (!name) {
      field("name").value = "";
      field("name").reportValidity();
      return;
    }
    const date = field("date").value;
    const entry = withAccount({ id: crypto.randomUUID(), date, name, amount: Number(field("amount").value), ...readPart(field("part").value) }, field("account").value);
    const problem = accountProblem(entry);
    if (problem) {
      field("account").setCustomValidity(problem);
      field("account").reportValidity();
      return;
    }
    if (!(await put("spending", entry))) return;
    field("amount").value = field("name").value = "";
    field("date").value = todayIso();
    $("#log-status").textContent = date === shownDay ? "" : `Added to ${longDate(date)}.`;
    field("amount").focus();
  };
}

// Journal

let picked = "";
let shown = 60;

function drawJournal() {
  const { journal, spending } = state.data;
  const query = $<HTMLInputElement>("#search").value.trim().toLowerCase();
  const found = findEntries(state.data, query), foundOn = new Set(found.map((s) => s.date));
  const written = (day: JournalDay) => `${day.text}\n${day.review ?? ""}`.toLowerCase();
  const matches = (date: string) => !query || written(dayOf(date)).includes(query) || foundOn.has(date);
  const dates = [...new Set([...query ? [] : [picked], ...journal.map((j) => j.date), ...spending.map((s) => s.date)])].filter(matches).sort().reverse();
  let month = "";
  const spent = total(found.filter((s) => s.kind === "spent").map((s) => s.amount));
  const sum = !query || !dates.length ? [] : [el("p", { className: "quiet" }, [
    `${dates.length} ${dates.length === 1 ? "day" : "days"}`, found.length && `${found.length} ${found.length === 1 ? "entry" : "entries"}`, spent && `${money(spent)} spent`,
  ].filter(Boolean).join(", "))];
  $("#day-list").replaceChildren(
    ...sum,
    ...dates.slice(0, shown).flatMap((date) => {
      const day = dayOf(date);
      const log = spending.filter((s) => s.date === date);
      const cost = total(log.filter((s) => s.kind === "spent").map((s) => s.amount));
      const row = el("button", { type: "button", className: "day", ariaPressed: String(date === picked), title: fullDay(date), onclick: () => pick(date) },
        el("time", { dateTime: date }, String(Number(date.slice(8)))),
        el("span", { className: "first" }, day.text.trim() || log.map((s) => s.name).join(", ") || (day.photos?.length ? "A photo" : day.review ? "A look back at the month" : "Nothing written yet")),
        el("span", { className: "side" }, ...(cost ? [money(cost)] : []), ...(day.mood ? [el("span", { className: `dot mood-${day.mood}`, role: "img", ariaLabel: MOODS[day.mood] })] : [])));
      const heading = date.slice(0, 7) === month ? [] : [el("h2", {}, longDate(date, { month: "long", year: "numeric" }))];
      month = date.slice(0, 7);
      return [...heading, row];
    }),
    ...(dates.length > shown ? [el("button", { type: "button", className: "plain", onclick: () => { shown += 60; draw(); } }, "Show older days")] : []),
    ...(dates.length ? [] : [el("p", { className: "quiet" }, "No day mentions that.")]),
  );

  const log = spending.filter((s) => s.date === picked);
  const cost = total(log.filter((s) => s.kind === "spent").map((s) => s.amount));
  const work = workTime(state.data, cost);
  $("#day-money").replaceChildren(
    el("header", {}, el("h2", {}, cost ? `This day cost ${money(cost)}${work && `, or ${work} of work`}` : "Money that day"),
      el("button", { type: "button", className: "plain", disabled: !state.writable, onclick: () => show("advisor", `On ${fullDay(picked)}, `) }, "Add to this day")),
    log.length ? spendList(log) : el("p", { className: "quiet" }, "Nothing logged."),
  );
}

function pick(date: string) {
  picked = date;
  const question = () => date === todayIso() ? journalQuestion(state.data, new Date(), money) : "What do you want to remember?";
  $("#journal-day").replaceChildren(...dayPage(date, question, drawJournal));
  drawJournal();
}

views.journal = {
  /** Opens on the date given, or on the newest day with something in it. */
  open(date) {
    $<HTMLInputElement>("#search").value = "";
    $<HTMLInputElement>("#other-day").max = todayIso();
    shown = date ? Infinity : 60;
    pick(date ?? [...state.data.journal, ...state.data.spending].map((e) => e.date).sort().at(-1) ?? todayIso());
    if (date) requestAnimationFrame(() => $("#day-list [aria-pressed=true]")?.scrollIntoView({ block: "nearest" }));
  },
  draw: drawJournal,
};

export function setUpJournal() {
  $("#search").oninput = draw;
  $<HTMLFormElement>("#other-day-form").onsubmit = (event) => {
    event.preventDefault();
    show("journal", $<HTMLInputElement>("#other-day").value);
  };
}
