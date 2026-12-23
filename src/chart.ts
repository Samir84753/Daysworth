// Money over the coming days, drawn as lines. Point at it, or use the arrow keys, to read any day.
import { el, longDate, money, state } from "./app";
import type { Point } from "./ahead";

export interface Line { label: string; points: Point[]; quiet?: boolean }

const NS = "http://www.w3.org/2000/svg";
function svg(tag: string, props: Record<string, string | number>, text = "") {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(props)) node.setAttribute(key, String(value));
  node.textContent = text;
  return node;
}

export const short = (n: number) => new Intl.NumberFormat(undefined, {
  style: "currency", currency: state.data.currency, currencyDisplay: "narrowSymbol", notation: "compact", maximumFractionDigits: 1,
}).format(n);

/** Round numbers that cover the range, zero among them. */
function ticks(low: number, high: number) {
  const rough = (high - low || 1) / 4, size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * size).find((n) => n >= rough)!;
  return Array.from({ length: Math.ceil(high / step) - Math.floor(low / step) + 1 }, (_, i) => (Math.floor(low / step) + i) * step);
}

/** Lines share their days. The last one is drawn on top. */
export function moneyLines(lines: Line[], height = 280): HTMLElement {
  const days = lines[0].points;
  const all = lines.flatMap((l) => l.points.map((p) => p.money));
  const marks = ticks(Math.min(0, ...all), Math.max(0, ...all));
  const low = marks[0], high = marks.at(-1)!;
  const tip = el("div", { className: "tip", hidden: true });
  const box = el("div", { className: "chart" }, tip);
  let width = 0;

  const draw = () => {
    const edge = { left: 14 + 7 * Math.max(...marks.map((n) => short(n).length)), right: 14, top: 12, bottom: 26 };
    const x = (i: number) => edge.left + (i / (days.length - 1)) * (width - edge.left - edge.right);
    const y = (n: number) => edge.top + ((high - n) / (high - low)) * (height - edge.top - edge.bottom);
    const end = lines.map((l) => `${l.label}: ${money(Math.round(l.points.at(-1)!.money))}`).join(". ");
    const root = svg("svg", { width, height, role: "img", tabindex: 0, "aria-label": `Money at hand from today to ${longDate(days.at(-1)!.date, { dateStyle: "long" })}. At the end: ${end}.` });
    for (const n of marks) {
      root.append(svg("line", { x1: edge.left, x2: width - edge.right, y1: y(n), y2: y(n), class: n === 0 ? "zero" : "grid" }), svg("text", { x: edge.left - 10, y: y(n) + 4, "text-anchor": "end" }, short(n)));
    }
    // A label for as many months as fit, evenly apart.
    const starts = days.flatMap((d, i) => (d.date.endsWith("-01") ? [i] : []));
    const every = [1, 2, 3, 6, 12].find((n) => (starts.length / n) * 62 < width - edge.left) ?? 12;
    for (const i of starts.filter((i) => (Number(days[i].date.slice(5, 7)) - 1) % every === 0)) {
      const january = days[i].date.slice(5, 7) === "01";
      if (x(i) > width - 34) continue;
      root.append(svg("text", { x: x(i), y: height - 6 }, longDate(days[i].date, january ? { year: "numeric" } : { month: "short" })), svg("line", { x1: x(i), x2: x(i), y1: height - edge.bottom, y2: height - edge.bottom + 4, class: "zero" }));
    }
    for (const line of lines) {
      const path = line.points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p.money).toFixed(1)}`).join("");
      root.append(svg("path", { d: path, class: line.quiet ? "line quiet" : "line" }));
      // Below nothing is a different matter, so that stretch changes colour.
      if (low < 0) {
        const id = `under${crypto.randomUUID()}`, clip = svg("clipPath", { id });
        clip.append(svg("rect", { x: 0, y: y(0), width, height }));
        root.append(clip, svg("path", { d: path, class: line.quiet ? "line quiet" : "line under", "clip-path": `url(#${id})` }));
      }
    }
    const hair = svg("line", { y1: edge.top, y2: height - edge.bottom, class: "hair", visibility: "hidden" });
    const dots = lines.map((l) => svg("circle", { r: 4.5, class: l.quiet ? "point quiet" : "point", visibility: "hidden" }));
    root.append(hair, ...dots);

    let at = -1;
    const read = (i: number) => {
      at = Math.max(0, Math.min(days.length - 1, i));
      hair.setAttribute("x1", String(x(at)));
      hair.setAttribute("x2", String(x(at)));
      dots.forEach((dot, n) => { dot.setAttribute("cx", String(x(at))); dot.setAttribute("cy", String(y(lines[n].points[at].money))); });
      for (const n of [hair, ...dots]) n.setAttribute("visibility", "visible");
      tip.replaceChildren(el("strong", {}, longDate(days[at].date, { dateStyle: "medium" })), ...lines.toReversed().map((l) =>
        el("span", {}, el("i", { className: l.quiet ? "quiet" : "" }), `${l.label} `, el("b", {}, money(Math.round(l.points[at].money))))));
      tip.hidden = false;
      tip.style.left = `${Math.min(Math.max(0, x(at) + 14), width - tip.offsetWidth)}px`;
      if (x(at) + 14 + tip.offsetWidth > width) tip.style.left = `${Math.max(0, x(at) - 14 - tip.offsetWidth)}px`;
    };
    const leave = () => {
      tip.hidden = true;
      for (const n of [hair, ...dots]) n.setAttribute("visibility", "hidden");
      at = -1;
    };
    root.addEventListener("pointermove", (e) => read(Math.round(((e.clientX - root.getBoundingClientRect().left - edge.left) / (width - edge.left - edge.right)) * (days.length - 1))));
    root.addEventListener("pointerleave", leave);
    root.addEventListener("blur", leave);
    root.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: -7, ArrowRight: 7, Home: -Infinity, End: Infinity }[e.key];
      if (step === undefined) return;
      e.preventDefault();
      read(at < 0 ? 0 : at + step);
    });
    box.querySelector("svg")?.remove();
    box.prepend(root);
  };
  new ResizeObserver(([entry]) => {
    if (!entry.contentRect.width || Math.abs(entry.contentRect.width - width) < 1) return;
    width = entry.contentRect.width;
    draw();
  }).observe(box);
  box.style.minHeight = `${height}px`;

  // One line needs no key: the words around it say what it is.
  return lines.length < 2 ? box : el("div", {}, el("p", { className: "key" }, ...lines.toReversed().map((l) => el("span", {}, el("i", { className: l.quiet ? "quiet" : "" }), l.label))), box);
}

/** One column a month. The last one carries its number, and any other tells its own when pointed at. */
export function columns(title: string, values: number[], labels: string[], full: string[], height = 132): HTMLElement {
  const said = el("p", { className: "said" });
  const box = el("div", { className: "columns" }, said);
  const low = Math.min(0, ...values), high = Math.max(0, ...values), span = high - low || 1;
  const signed = (n: number) => (n < 0 ? `\u2212${money(-n)}` : money(n));
  const say = (i: number) => said.replaceChildren(el("b", {}, signed(Math.round(values[i]))), ` ${full[i]}`);
  let width = 0;
  const draw = () => {
    const slot = width / values.length, thick = Math.min(24, slot - 3), top = 4, bottom = 20;
    const y = (n: number) => top + ((high - n) / span) * (height - top - bottom);
    const root = svg("svg", { width, height, role: "img", "aria-label": `${title}: ${values.map((v, i) => `${full[i]} ${signed(Math.round(v))}`).join(", ")}` });
    root.append(svg("line", { x1: 0, x2: width, y1: y(0), y2: y(0), class: "zero" }));
    const bars = values.map((v, i) => {
      const x = i * slot + (slot - thick) / 2, long = Math.abs(y(v) - y(0)), r = Math.min(4, thick / 2, long), sign = v < 0 ? 1 : -1;
      const bar = svg("path", { class: v < 0 ? "bar under" : "bar", d: `M${x} ${y(0)}v${sign * (long - r)}q0 ${sign * r} ${r} ${sign * r}h${thick - 2 * r}q${r} 0 ${r} ${-sign * r}v${-sign * (long - r)}z` });
      // The whole strip answers, not just the column.
      const strip = svg("rect", { x: i * slot, y: 0, width: slot, height, class: "strip" });
      strip.addEventListener("pointerenter", () => { say(i); bars.forEach((b, n) => b.classList.toggle("dim", n !== i)); });
      root.append(bar, strip);
      if (slot > 24 || i % 2 === (values.length - 1) % 2) root.append(svg("text", { x: i * slot + slot / 2, y: height - 4, "text-anchor": "middle" }, slot > 24 ? labels[i] : labels[i].slice(0, 1)));
      return bar;
    });
    root.addEventListener("pointerleave", () => { say(values.length - 1); bars.forEach((b) => b.classList.remove("dim")); });
    box.querySelector("svg")?.remove();
    box.append(root);
  };
  say(values.length - 1);
  new ResizeObserver(([entry]) => {
    if (!entry.contentRect.width || Math.abs(entry.contentRect.width - width) < 1) return;
    width = entry.contentRect.width;
    draw();
  }).observe(box);
  return box;
}
