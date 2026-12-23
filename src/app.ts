import { invoke } from "@tauri-apps/api/core";
import { emptyData, isoDate, type Data } from "./finance";

export const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Partial<Omit<HTMLElementTagNameMap[K], "style">> & { style?: string } = {}, ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props) as HTMLElementTagNameMap[K];
  node.append(...children);
  return node;
}

export const state = { data: structuredClone(emptyData), writable: false };

// Amounts out of sight, for when someone else can see the screen. Kept until they are shown again.
const root = document.documentElement;
export const amountsHidden = () => root.classList.contains("amounts-hidden");
export function hideAmounts(hide: boolean) {
  root.classList.toggle("amounts-hidden", hide);
  localStorage.setItem("amounts-hidden", hide ? "yes" : "");
}
hideAmounts(localStorage.getItem("amounts-hidden") === "yes");

/** Writes real amounts into something that is blurred as a whole while they are hidden, so they are right once it is not. */
export function inFull<T>(make: () => T): T {
  const hidden = amountsHidden();
  root.classList.remove("amounts-hidden");
  try {
    return make();
  } finally {
    root.classList.toggle("amounts-hidden", hidden);
  }
}

/** Every amount on screen goes through here. Hidden, only the currency is left, not even whether it is below zero. */
export function format(n: number, options: Intl.NumberFormatOptions = {}) {
  const text = new Intl.NumberFormat(undefined, { style: "currency", currency: state.data.currency, currencyDisplay: "narrowSymbol", ...options }).format(amountsHidden() ? 0 : n);
  return amountsHidden() ? text.replace(/\p{Nd}[\p{Nd}.,]*/u, "\u2022\u2022\u2022") : text;
}
/** Exact, but without ".00" on whole amounts. */
export const money = (n: number) => format(n, Number.isInteger(n) ? { maximumFractionDigits: 0 } : {});
/** For headlines: rounded down, so it never promises more than there is. */
export const roughly = (n: number) => format(Math.floor(n), { maximumFractionDigits: 0 });

export const longDate = (iso: string, options: Intl.DateTimeFormatOptions = { weekday: "long", month: "long", day: "numeric" }) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, options);
};
export const todayIso = () => isoDate(new Date());

export function notice(text: string) {
  $("#notice").textContent = text;
  $("#notice").hidden = !text;
}

// Screens

interface View {
  /** Runs when the user arrives, before the first draw. */
  open?: (arg?: string) => void;
  draw: () => void;
}
export const views: Record<string, View> = {};
let current = "today";

/** Drawn with every screen, such as the accounts beside them. */
export const beside: (() => void)[] = [];
export function draw() {
  for (const part of beside) part();
  views[current].draw();
}

export function show(screen: string, arg?: string) {
  current = screen;
  document.querySelectorAll<HTMLElement>("main > section").forEach((s) => (s.hidden = s.id !== screen));
  document.querySelectorAll<HTMLElement>("nav button").forEach((b) =>
    b.dataset.screen === screen ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"),
  );
  $("#undo").replaceChildren();
  $("main").scrollTo(0, 0);
  views[screen].open?.(arg);
  draw();
}

// Saving

let queue: Promise<unknown> = Promise.resolve();

/**
 * Saves a change, then shows it, so the screen never claims something that is not on disk.
 * Changes run one after another, each on the result of the one before, so none is lost.
 */
export function commit(change: (data: Data) => Data, redraw = true): Promise<boolean> {
  const run = queue.then(async () => {
    if (!state.writable) return false;
    const next = change(state.data);
    try {
      await invoke("save", { data: next });
    } catch (e) {
      notice(`${e} This change is not saved.`);
      return false;
    }
    notice("");
    state.data = next;
    if (redraw) draw();
    return true;
  });
  queue = run.catch(() => {});
  return run;
}
/** Resolves once every change made so far is on disk. */
export const settled = () => queue;

type List = "accounts" | "income" | "expenses" | "assets" | "debts" | "goals" | "wishes" | "spending";

/** Adds the entry, or replaces the one with the same id. */
export function put(list: List, entry: { id: string }) {
  return commit((data) => {
    const entries = data[list] as { id: string }[];
    const found = entries.some((e) => e.id === entry.id);
    return { ...data, [list]: found ? entries.map((e) => (e.id === entry.id ? entry : e)) : [...entries, entry] };
  });
}

/** Says what was just done, with a way back. */
export function undoable(text: string, back: () => Promise<boolean>) {
  const undo = el("button", { type: "button" }, "Undo");
  undo.onclick = async () => { if (await back()) $("#undo").replaceChildren(); };
  $("#undo").replaceChildren(`${text} `, undo);
}

export async function remove(list: List, id: string) {
  const entries = state.data[list] as { id: string; name: string }[];
  const index = entries.findIndex((e) => e.id === id);
  const entry = entries[index];
  const drop = (data: Data) => ({ ...data, [list]: (data[list] as { id: string }[]).filter((e) => e.id !== id) });
  if (!(await commit(drop))) return false;
  undoable(`Deleted ${entry.name}.`, () => commit((data) => ({ ...data, [list]: (data[list] as object[]).toSpliced(index, 0, entry) as never })));
  return true;
}

// The edit form

export interface Field {
  name: string;
  label: string;
  type: "text" | "number" | "date" | "select";
  options?: (HTMLOptionElement | HTMLOptGroupElement)[];
  optional?: boolean;
  min?: string;
  max?: string;
}
type Values = Record<string, string | number>;

export function openEditor(
  title: string, fields: Field[], values: Values, save: (values: Values) => Promise<boolean>, del?: () => Promise<boolean>,
) {
  const dialog = $<HTMLDialogElement>("#editor");
  const form = dialog.querySelector("form")!;
  const failed = () => {
    $("#editor-error").textContent = $("#notice").textContent;
    notice("");
  };
  $("#editor-title").textContent = title;
  $("#editor-error").textContent = "";
  $("#editor-fields").replaceChildren(
    ...fields.map((f) => {
      const value = String(values[f.name] ?? "");
      if (f.type === "select") {
        const select = el("select", { name: f.name }, ...f.options!);
        if (value) select.value = value;
        return el("label", {}, f.label, select);
      }
      const input = el("input", { name: f.name, type: f.type, required: !f.optional });
      if (f.type === "number") Object.assign(input, { min: f.min ?? "0", max: "1000000000000", step: "any" });
      if (f.type === "text") input.maxLength = 160;
      if (f.type === "date") Object.assign(input, { min: f.min ?? "", max: f.max ?? "" });
      input.value = value;
      return el("label", {}, f.label, input);
    }),
  );
  form.onsubmit = async (event) => {
    if ((event.submitter as HTMLButtonElement | null)?.value === "cancel") return;
    event.preventDefault();
    const entered = new FormData(form);
    const next: Values = {};
    for (const f of fields) {
      const value = String(entered.get(f.name)).trim();
      if (!value && !f.optional) {
        const input = form.elements.namedItem(f.name) as HTMLInputElement;
        input.value = "";
        input.reportValidity();
        return;
      }
      next[f.name] = f.type === "number" ? Number(value) : value;
    }
    if (await save(next)) dialog.close();
    else failed();
  };
  const deleteButton = $<HTMLButtonElement>("#editor-delete");
  deleteButton.hidden = !del;
  deleteButton.onclick = async () => ((await del!()) ? dialog.close() : failed());
  dialog.showModal();
}
