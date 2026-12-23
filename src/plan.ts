import { $, beside, commit, el, longDate, money, openEditor, put, remove, show, state, todayIso, views, type Field } from "./app";
import { addPeriods, nextDue } from "./due";
import { accountBalance, debtOwed, goalPerMonth, openingFor, owedFor, paymentsLeft, savedFor, goalSaved, summarize, toCents, total, type Account, type Asset, type Debt, type Expense, type Flow, type Goal, type Per } from "./finance";
import { meter } from "./days";
import { monthView } from "./month";

export type Kind = "accounts" | "income" | "expenses" | "assets" | "debts" | "goals";
export type Entry = Account | Flow | Expense | Asset | Debt | Goal;

const PER: Record<Per, string> = { week: "week", fortnight: "2 weeks", month: "month", year: "year" };
const options = (values: Record<string, string>) => Object.entries(values).map(([value, text]) => el("option", { value }, text));

const name: Field = { name: "name", label: "Name", type: "text" };
const amount: Field = { name: "amount", label: "Amount", type: "number" };
// Built on each use: an option element can only be in one form at a time.
const next: Field = { name: "next", label: "Next due (optional)", type: "date", optional: true };
const per = (): Field => ({ name: "per", label: "Every", type: "select", options: options(PER) });

function fieldsFor(kind: Kind, isNew: boolean, person: boolean): Field[] {
  if (person) return [name, { name: "balance", label: "What they owe you now (below zero if you owe them)", type: "number", min: "-1000000000000" }];
  switch (kind) {
    case "accounts": return [
      name,
      { name: "type", label: "Type", type: "select", options: options({ bank: "Bank account or debit card", credit: "Credit card", cash: "Cash" }) },
      // An overdrawn account, or a card in credit, goes below zero.
      { name: "balance", label: "Balance now (for a credit card, what you owe)", type: "number", min: "-1000000000000" },
    ];
    case "income": return [name, amount, per(), next];
    case "expenses": return [name, amount, per(), {
      name: "bill", label: "How it counts", type: "select",
      options: options({ yes: "Fixed bill, counted without logging", no: "Day-to-day, logged as you go" }),
    }, { ...next, label: "Next due, for a fixed bill (optional)" }];
    case "assets": return [name, { ...amount, label: "Value today" }];
    case "debts": return [
      name,
      { name: "balance", label: "Amount owed now", type: "number" },
      { name: "rate", label: "Yearly interest (%)", type: "number" },
      { name: "payment", label: "Monthly payment", type: "number" },
      next,
    ];
    case "goals": return [
      name,
      { name: "target", label: "Target amount", type: "number" },
      { name: "saved", label: "Saved so far", type: "number" },
      { name: "by", label: "By", type: "date", min: isNew ? todayIso() : undefined },
      { name: "why", label: "Why it matters (optional)", type: "text", optional: true },
    ];
  }
}

const balanceText = (account: Account) => {
  const balance = accountBalance(account, state.data.spending);
  if (account.type === "person") return balance > 0 ? `owes you ${money(balance)}` : balance < 0 ? `you owe ${money(-balance)}` : "Settled";
  return balance < 0 ? `${money(-balance)} ${account.type === "credit" ? "owed" : "overdrawn"}` : money(balance);
};

/** The year is said only when the date is far off. */
const shortDate = (iso: string) => longDate(iso, { month: "short", day: "numeric", year: iso < addPeriods(todayIso(), "month", 10) ? undefined : "numeric" });

export function detail(kind: Kind, entry: Entry): string {
  switch (kind) {
    case "accounts":
      return balanceText(entry as Account);
    case "income":
    case "expenses": {
      const e = entry as Flow;
      const due = (e as Expense).bill === false ? null : nextDue(e, e.per, state.data.spending);
      return `${money(e.amount)} every ${PER[e.per]}${due ? `, next ${shortDate(due)}` : ""}`;
    }
    case "assets":
      return money((entry as Asset).amount);
    case "debts": {
      const e = entry as Debt;
      const owed = debtOwed(e, state.data.spending, todayIso());
      const left = paymentsLeft(owed, e.rate, e.payment);
      if (!left) return left === 0 ? "Paid off." : `${money(Math.round(owed))} at ${e.rate}%. ${money(e.payment)} a month does not cover the interest.`;
      const end = longDate(addPeriods(todayIso(), "month", left), { month: "long", year: "numeric" });
      return `${money(e.rate ? Math.round(owed) : owed)} left at ${e.rate}%, paying ${money(e.payment)} a month. Paid off around ${end}.`;
    }
    case "goals": {
      const e = entry as Goal;
      const saved = goalSaved(e, state.data.spending);
      const perMonth = goalPerMonth(e, new Date(), state.data.spending);
      const need = saved >= e.target ? "Reached." : perMonth === null ? "The date has passed." : `Needs ${money(perMonth)} a month.`;
      return `${money(saved)} of ${money(e.target)} by ${longDate(e.by, { dateStyle: "medium" })}. ${need}`;
    }
  }
}

function edit(kind: Kind, one: string, start: Record<string, string | number>, entry?: Entry) {
  const goal = kind === "goals" ? (entry as Goal | undefined) : undefined;
  const values = { per: "month", ...start, ...entry } as Record<string, string | number>;
  if (kind === "expenses" && entry) values.bill = (entry as Expense).bill === false ? "no" : "yes";
  if (goal) values.saved = goalSaved(goal, state.data.spending);
  const debt = kind === "debts" ? (entry as Debt | undefined) : undefined;
  if (debt) values.balance = debtOwed(debt, state.data.spending, todayIso());
  if (entry && (debt || kind === "income" || values.bill === "yes")) values.next = nextDue(entry, debt ? "month" : (entry as Flow).per, state.data.spending) ?? "";
  const account = kind === "accounts" ? (entry as Account | undefined) : undefined;
  if (account) values.balance = accountBalance(account, state.data.spending) * (account.type === "credit" ? -1 : 1);
  openEditor(
    entry ? `Edit ${one}` : `Add ${one}`,
    fieldsFor(kind, !entry, values.type === "person"),
    values,
    (v) => {
      const next: Record<string, unknown> = { ...(values.type === "person" && { type: "person" }), ...v, id: entry?.id ?? crypto.randomUUID() };
      const { spending } = state.data;
      if (kind === "accounts") {
        next.opening = openingFor(Number(v.balance) * (v.type === "credit" ? -1 : 1), account, spending);
        delete next.balance;
      }
      if (kind === "expenses") next.bill = v.bill === "yes";
      if (!v.next) delete next.next;
      if (kind === "debts") Object.assign(next, owedFor(Number(v.balance), debt, spending, todayIso()));
      if (goal) next.saved = savedFor(Number(v.saved), goal, spending);
      return put(kind, next as { id: string });
    },
    entry && (() => remove(kind, entry.id)),
  );
}

const editAccount = (account: Account) => edit("accounts", account.type === "person" ? "person" : "account", { type: "bank" }, account);
const own = (a: Account) => a.type !== "person", person = (a: Account) => !own(a);

/** Every account with what is in it, down the side of every screen. */
function drawAccounts() {
  const { accounts, spending } = state.data;
  const row = (account: Account) =>
    el("button", { type: "button", title: `Edit ${account.name}`, disabled: !state.writable, onclick: () => editAccount(account) },
      el("span", {}, account.name), el("span", { className: accountBalance(account, spending) < 0 ? "owed" : "" }, balanceText(account)));
  // Someone you are square with needs no place here. They stay on the Plan page.
  const people = accounts.filter((a) => person(a) && accountBalance(a, spending));
  $("#people").hidden = !people.length;
  $("#people-list").replaceChildren(...people.map(row));
  $("#account-list").replaceChildren(
    ...accounts.filter(own).map(row),
    ...(accounts.some(own) ? [] : [el("p", { className: "quiet" }, "Tell the chat which bank accounts, cards and cash you have, and what is in each one now.")]),
    el("button", { type: "button", className: "plain", disabled: !state.writable, onclick: () => show("advisor", "Add an account: ") }, "Add account"),
  );
}

beside.push(drawAccounts);

function group(kind: Kind, title: string, one: string, sum: string, note: string, empty: string, entries: Entry[], start: Record<string, string | number> = {}) {
  return el("section", { ariaLabel: title },
    el("header", {}, el("h2", {}, title), el("p", {}, sum, el("span", { className: "quiet" }, ` ${note}`))),
    entries.length
      ? el("ul", {}, ...entries.map((entry) => {
        const goal = kind === "goals" ? (entry as Goal) : undefined;
        const saved = goal ? goalSaved(goal, state.data.spending) : 0;
        return el("li", {},
          el("button", { type: "button", className: "entry", title: `Edit ${entry.name}`, disabled: !state.writable, onclick: () => edit(kind, one, start, entry) },
            el("strong", {}, entry.name), el("span", {}, detail(kind, entry))),
          ...(goal ? [meter(saved, goal.target, `${money(saved)} of ${money(goal.target)}`)] : []),
          ...(goal?.why ? [el("p", { className: "voice" }, goal.why)] : []));
      }))
      : el("p", { className: "quiet" }, empty),
  );
}
const fact = (label: string, value: number) => el("div", {}, el("dt", {}, label), el("dd", { className: value < 0 ? "over" : "" }, `${value < 0 ? "\u2212" : ""}${money(Math.abs(value))}`));

$("#plan-chat").onclick = () => show("advisor");

views.plan = {
  draw() {
    const { data } = state;
    const s = summarize(data, new Date());
    const v = monthView(data, todayIso().slice(0, 7), new Date());
    const inAccounts = total(data.accounts.filter(own).map((a) => accountBalance(a, data.spending)));
    const between = total(data.accounts.filter(person).map((a) => accountBalance(a, data.spending)));
    $("#plan-facts").replaceChildren(
      fact("Yours to live on each month", v.liveOn), fact("You own", s.assets), fact("You owe", s.debts), fact("Net worth", s.netWorth));

    const untyped = data.expenses.some((e) => e.bill === undefined);
    const bills = data.expenses.filter((e) => e.bill !== false);
    const flexible = data.expenses.filter((e) => e.bill === false);
    $("#plan-tip").replaceChildren(...(untyped ? [
      el("p", {}, "Your earlier expenses now count as fixed bills. Edit any you would rather log as you spend, such as food, and set it to day-to-day."),
      el("button", { type: "button", onclick: () => commit((d) => ({ ...d, expenses: d.expenses.map((e) => ({ ...e, bill: e.bill ?? true })) })) }, "Keep them as bills"),
    ] : []));
    $("#plan-groups").replaceChildren(
      group("accounts", "Accounts", "account", inAccounts < 0 ? `\u2212${money(-inAccounts)}` : money(inAccounts), "in all",
        "Bank accounts, cards and cash. Say what is in each one now, and it follows what you log.", data.accounts.filter(own), { type: "bank" }),
      group("income", "What comes in", "income", money(s.income), "a month", "Say what you earn and when it comes in, such as a salary on the 1st.", data.income),
      group("expenses", "Day-to-day", "spending", money(toCents(s.expenses - v.bills)), "a month",
        "Say how much you allow for food, eating out or transport.", flexible, { bill: "no" }),
      group("expenses", "Fixed bills", "bill", money(v.bills), "a month",
        "Say what you pay regularly and when, such as rent on the 3rd.", bills, { bill: "yes" }),
      group("goals", "Goals", "goal", money(v.goalNeed), "a month", "Say what you are saving for, how much, and by when.", data.goals, { saved: 0 }),
      group("debts", "Debts", "debt", money(v.debtPayments), "a month", "Say what you owe, the interest and what you pay each month. Each payment brings it down.", data.debts),
      group("accounts", "People", "person", money(Math.abs(between)), between < 0 ? "you owe in all" : "owed to you in all", "Say who owes you or whom you owe, such as: lent Ram 500.", data.accounts.filter(person), { type: "person" }),
      group("assets", "What else you own", "asset", money(total(data.assets.map((a) => a.amount))), "besides accounts", "Say what your investments, property or car are worth.", data.assets),
    );
    const byHand = (kind: Kind, label: string, one: string, start: Record<string, string | number> = {}) =>
      el("button", { type: "button", className: "plain", disabled: !state.writable, onclick: () => edit(kind, one, start) }, label);
    $("#plan-by-hand").replaceChildren(
      byHand("accounts", "Account", "account", { type: "bank" }), byHand("income", "Income", "income"), byHand("expenses", "Day-to-day", "spending", { bill: "no" }),
      byHand("expenses", "Fixed bill", "bill", { bill: "yes" }), byHand("goals", "Goal", "goal", { saved: 0 }), byHand("debts", "Debt", "debt"), byHand("accounts", "Person", "person", { type: "person" }), byHand("assets", "Something you own", "asset"));
  },
};
