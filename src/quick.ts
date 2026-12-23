// The small window that opens over any app. It only passes words along: the main window files them.
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { $, el } from "./app";
import type { Outcome } from "./chat";

const box = $("#answer"), input = $<HTMLInputElement>("input");
let asked = 0, up = false, timer: number | undefined;

const fit = () => requestAnimationFrame(() => invoke("quick_height", { height: $("main").offsetHeight + 24 }));
function say(...parts: (Node | string)[]) {
  box.hidden = !parts.length;
  box.replaceChildren(...parts);
  fit();
}
function hide() {
  clearTimeout(timer);
  up = false;
  invoke("quick_hide");
}
const button = (label: string, onclick: () => void, className = "") => el("button", { type: "button", className, onclick }, label);
const openMain = () => {
  hide();
  invoke("open_main");
};

listen("quick-open", () => {
  clearTimeout(timer);
  up = true;
  say();
  input.value = "";
  input.focus();
});
listen<{ id: number } & Outcome>("quick-answer", ({ payload: { id, text, saved, open } }) => {
  // Whoever has moved on hears of it only when something is left to do.
  if (!up) {
    if (open) invoke("remind", { title: "Quick add needs you", body: "Open the chat in Daysworth to finish it." }).catch(() => invoke("open_main"));
    return;
  }
  if (id !== asked) return;
  say(el("p", {}, text), ...(saved.length ? [el("ul", {}, ...saved.map(([name, amount, rest]) => el("li", {}, el("strong", {}, name), el("span", {}, amount), el("span", { className: "quiet" }, rest))))] : []),
    el("div", { className: "actions" }, ...(saved.length ? [button("Undo", () => emitTo("main", "quick-undo"))] : []), ...(open ? [button("Open in Daysworth", openMain, "primary")] : [])));
  if (!open) timer = window.setTimeout(hide, 3500);
});
listen<string>("quick-undone", ({ payload }) => {
  clearTimeout(timer);
  say(el("p", {}, payload));
  timer = window.setTimeout(hide, 1500);
});

$<HTMLFormElement>("form").onsubmit = (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  clearTimeout(timer);
  input.value = "";
  say(el("p", { className: "quiet" }, "Working on it. You can carry on, it finishes by itself."));
  emitTo("main", "quick-ask", { id: ++asked, text });
};
// Someone reading or typing keeps it open.
box.onpointerenter = input.oninput = () => clearTimeout(timer);
window.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
window.addEventListener("blur", () => { if (up) hide(); });
fit();
