import { invoke } from "@tauri-apps/api/core";
import { $, commit, el, settled, show, state, todayIso, views } from "./app";
import { saveTyping } from "./days";
import { blocked, mayRemind } from "./desk";
import type { Data } from "./finance";

/** "model" is where the choice for that AI is kept, so switching AI never sends one AI's model to another. */
export const PROVIDER = {
  claude: { name: "Claude Code", model: "claudeModel", help: "Uses the Claude Code app and sign-in on this computer. Its tools are switched off, so it can only answer." },
  codex: { name: "Codex", model: "codexModel", help: "Uses the Codex app and sign-in on this computer. Its command tool is switched off and it runs read-only." },
  custom: { name: "your custom endpoint", model: "endpointModel", help: "Any service that offers the OpenAI chat format, including Ollama and LM Studio on this computer." },
} as const;

let attempt = 0;

/** Opens the AI's own sign-in in the browser, then calls done. Pressing it again starts over, in case the page was closed. */
export function signIn(provider: Data["provider"], done: () => void, className = "") {
  const label = `Sign in to ${PROVIDER[provider].name}`;
  const status = el("span", { className: "quiet", role: "status" });
  const button = el("button", { type: "button", className }, label);
  button.onclick = async () => {
    const mine = ++attempt;
    button.textContent = "Open the page again";
    status.textContent = "Finish signing in on the page in your browser, then come back here.";
    try {
      await invoke("sign_in", { provider });
      if (mine === attempt) done();
    } catch (e) {
      if (mine !== attempt) return;
      button.textContent = label;
      status.textContent = String(e);
    }
  };
  return [button, status];
}

const settings = $<HTMLFormElement>("#settings-form");
const control = (field: string) => settings.elements.namedItem(field) as HTMLInputElement;

const picked = () => control("provider").value as Data["provider"];

interface Model { id: string; name: string; about: string }
/** The last list each AI gave, shown while a fresh one loads. */
const known: Partial<Record<Data["provider"], Model[]>> = {};
let chosen = { claudeModel: "", codexModel: "", endpointModel: "" };
let listing = 0;

async function showSettings() {
  const { claudeModel, codexModel, endpointModel } = state.data;
  chosen = { claudeModel, codexModel, endpointModel };
  for (const field of ["currency", "provider", "endpointUrl"] as const) control(field).value = state.data[field];
  control("key").value = "";
  $("#settings-status").textContent = "";
  await showProvider();
}

/** Whether the AI picked in the list is signed in, with the button for it if not. */
async function showAccount(box: HTMLElement, list: { value: string }, signedIn: () => void) {
  const provider = list.value as Data["provider"];
  box.hidden = provider === "custom";
  if (provider === "custom") return;
  const say = (text: string) => box.replaceChildren(el("span", { className: "quiet", role: "status" }, text));
  say("Checking whether it is signed in…");
  try {
    const ok = await invoke<boolean>("signed_in", { provider });
    if (list.value !== provider) return;
    if (ok) say("Signed in.");
    else box.replaceChildren(...signIn(provider, signedIn));
  } catch (e) {
    if (list.value === provider) say(String(e));
  }
}

function drawModels(models: Model[], note = "") {
  const provider = picked();
  const custom = provider === "custom";
  const model = chosen[PROVIDER[provider].model];
  const listed = models.some((m) => m.id === model);
  const options = models.map((m) => el("option", { value: m.id }, m.name));
  // A service may offer more than it lists, and a chosen model may since have left the list.
  if (custom) options.unshift(el("option", { value: "" }, "Pick one, or type its name below"));
  else if (!listed) options.unshift(el("option", { value: model }, model || "Default"));
  const select = control("model");
  select.replaceChildren(...options);
  select.value = custom && !listed ? "" : model;
  $("#model-list").hidden = custom && !models.length;
  $("#model-name").hidden = !custom || listed;
  control("endpointModel").value = chosen.endpointModel;
  const help = note || (models.find((m) => m.id === model)?.about ?? "").replace(" · ", ": ");
  $("#model-help").textContent = help;
  $("#model-help").hidden = !help;
}

/** Asks the picked AI which models it offers. The choice made so far stays, whatever comes back. */
async function showModels() {
  const mine = ++listing;
  const provider = picked();
  const custom = provider === "custom";
  const url = control("endpointUrl").value.trim();
  if (custom && !url) return drawModels([]);
  drawModels(known[provider] ?? [], known[provider] ? "" : "Loading the list of models…");
  let note = "";
  try {
    known[provider] = await invoke<Model[]>("models", { provider, url, key: control("key").value });
  } catch (e) {
    delete known[provider];
    note = custom ? `${e} You can type a model's name instead.` : "The list of models could not be loaded.";
  }
  if (mine === listing) drawModels(known[provider] ?? [], note);
}

async function showProvider() {
  const provider = picked();
  $("#provider-help").textContent = PROVIDER[provider].help;
  showAccount($("#account"), control("provider"), showProvider);
  $<HTMLFieldSetElement>("#endpoint").hidden = provider !== "custom";
  $<HTMLFieldSetElement>("#endpoint").disabled = provider !== "custom";
  const url = control("endpointUrl").value.trim();
  let saved = false;
  let status = "Leave the key empty if your service does not need one.";
  if (provider === "custom" && url) {
    try {
      saved = await invoke<boolean>("has_key", { url });
      if (saved) status = "A key for this address is in your system keychain.";
    } catch (e) {
      status = String(e);
    }
  }
  showModels();
  $("#key-status").textContent = status;
  $("#remove-key").hidden = !saved;
}

control("provider").onchange = showProvider;
control("endpointUrl").onchange = () => {
  delete known.custom;
  showProvider();
};
control("key").onchange = showModels;
control("model").onchange = () => {
  chosen[PROVIDER[picked()].model] = control("model").value;
  drawModels(known[picked()] ?? []);
};
control("endpointModel").oninput = () => { chosen.endpointModel = control("endpointModel").value.trim(); };
$("#remove-key").onclick = async () => {
  try {
    await invoke("set_key", { url: control("endpointUrl").value, key: "" });
    await showProvider();
  } catch (e) {
    $("#settings-status").textContent = String(e);
  }
};
// "Settings saved." must not stay next to a choice that is not saved yet.
settings.oninput = () => { $("#settings-status").textContent = ""; };
settings.onsubmit = async (event) => {
  event.preventDefault();
  const provider = picked();
  const url = control("endpointUrl").value.trim();
  const key = control("key").value;
  const status = $("#settings-status");
  try {
    if (provider === "custom") {
      // Checks the address too, so a bad one is caught here and not at the first question.
      await invoke("has_key", { url });
      if (key) await invoke("set_key", { url, key });
    }
  } catch (e) {
    status.textContent = String(e);
    return;
  }
  const next = { provider, currency: control("currency").value, endpointUrl: url, ...chosen };
  const saved = await commit((data) => ({ ...data, ...next }));
  if (saved) await showSettings();
  status.textContent = saved ? "Settings saved." : "Settings were not saved.";
};

// By name, so typing the first letters in the list finds it.
const names = new Intl.DisplayNames(undefined, { type: "currency" });
const currencies = Intl.supportedValuesOf("currency").map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name));
for (const list of document.querySelectorAll("select[name=currency]")) {
  list.append(...currencies.map(({ code, name }) => el("option", { value: code }, `${name} (${code})`)));
}

// The first start

const welcome = $<HTMLFormElement>("#welcome-form");
const choice = (field: string) => welcome.elements.namedItem(field) as HTMLSelectElement;
choice("provider").append(...[...(control("provider") as unknown as HTMLSelectElement).options].map((o) => el("option", { value: o.value }, o.text)));

function showChoice() {
  const provider = choice("provider").value as Data["provider"];
  $("#welcome-help").textContent = PROVIDER[provider].help + (provider === "custom" ? " You give its address on the next page." : "");
  showAccount($("#welcome-account"), choice("provider"), showChoice);
}
choice("provider").onchange = showChoice;
welcome.onsubmit = async (event) => {
  event.preventDefault();
  const provider = choice("provider").value as Data["provider"];
  if (!(await commit((data) => ({ ...data, provider, currency: choice("currency").value, bikramSambat: choice("currency").value === "NPR" })))) {
    $("#welcome-status").textContent = "Not saved. Try again.";
    return;
  }
  show(provider === "custom" ? "settings" : "advisor");
};

views.welcome = { open: showChoice, draw: () => {} };

// The app itself. Each of these counts as soon as it is changed.

const app = $<HTMLFormElement>("#app-form");
const set = (field: string) => app.elements.namedItem(field) as HTMLInputElement;
const tell = (text: string) => { $("#app-status").textContent = text; };
const mac = navigator.userAgent.includes("Mac");
const KEYS = { "Ctrl+Alt+D": "Control Option D", "Ctrl+Alt+Space": "Control Option Space", "Alt+Space": "Option Space", "Shift+Alt+Space": "Shift Option Space", "": "None" };
set("quickKeys").append(...Object.entries(KEYS).map(([value, text]) => el("option", { value }, mac ? text : text.replace("Control", "Ctrl").replace("Option", "Alt"))));
$("#lock-row").hidden = !mac;

let keysProblem = "";
export const useQuickKeys = () => invoke("quick_keys", { keys: state.data.quickKeys }).then(() => { keysProblem = ""; }, (e) => { keysProblem = String(e); });

function showApp() {
  const { theme, bikramSambat, workHours, quickKeys, remind, lock } = state.data;
  Object.assign(set("theme"), { value: theme });
  Object.assign(set("quickKeys"), { value: quickKeys });
  set("workHours").value = String(workHours);
  set("bikramSambat").checked = bikramSambat;
  set("remind").checked = remind;
  set("lock").checked = lock;
  $("#keys-help").textContent = keysProblem || "Opens a small box over any app. Type what happened, press Return and carry on. It is also in the menu bar, and keeps working while this window is closed.";
  $("#keys-help").classList.toggle("bad", Boolean(keysProblem));
  $("#remind-help").hidden = !remind || !blocked;
  $("#remind-help").textContent = blocked;
  // A damaged file is when restoring is needed most.
  app.querySelectorAll<HTMLInputElement>("input, select, button:not(#restore)").forEach((c) => (c.disabled = !state.writable));
}
const change = async (to: Partial<Data>) => {
  tell((await commit((data) => ({ ...data, ...to }))) ? "Saved." : "Not saved. Try again.");
  showApp();
};
app.onsubmit = (event) => event.preventDefault();
set("theme").onchange = async () => {
  const theme = set("theme").value as Data["theme"];
  await change({ theme });
  await invoke("theme", { name: state.data.theme });
};
set("quickKeys").onchange = async () => {
  await change({ quickKeys: set("quickKeys").value });
  await useQuickKeys();
  showApp();
};
set("workHours").onchange = () => (set("workHours").checkValidity() ? change({ workHours: Number(set("workHours").value) }) : set("workHours").reportValidity());
set("bikramSambat").onchange = () => change({ bikramSambat: set("bikramSambat").checked });
set("remind").onchange = async () => {
  await change({ remind: set("remind").checked });
  if (state.data.remind) await mayRemind();
  showApp();
};
set("lock").onchange = async () => {
  const lock = set("lock").checked;
  try {
    // Asked both ways: nobody else turns it off, and it is never on where it cannot be opened.
    await invoke("unlock", { reason: lock ? "turn on the lock" : "turn off the lock" });
    await change({ lock });
  } catch (e) {
    tell(String(e));
    showApp();
  }
};
$("#back-up").onclick = async () => {
  await saveTyping();
  await settled();
  try {
    const to = await invoke<string | null>("back_up", { name: `Daysworth ${todayIso()}.daysworth` });
    if (to) tell(`Saved as ${to}`);
  } catch (e) {
    tell(String(e));
  }
};
$("#restore").onclick = async () => {
  await saveTyping();
  await settled();
  try {
    // Starting over reads the restored records from the disk.
    if (await invoke<boolean>("restore")) location.reload();
  } catch (e) {
    tell(String(e));
  }
};

views.settings = {
  open() {
    showSettings();
    showApp();
    tell("");
  },
  draw: () => {},
};
