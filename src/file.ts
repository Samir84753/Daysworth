/// <reference types="vite/client" />
// Turns a statement file into lines of text, on this computer.
import { splitColumns } from "./statement";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

const starts = (bytes: Uint8Array, text: string) => new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes(text);

function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** password is asked for when a PDF is locked, and again when it was wrong. */
export async function readLines(file: File, password: (wrong: boolean) => Promise<string>): Promise<string[]> {
  if (file.size > 20_000_000) throw "This file is over 20 MB. Choose a statement for a shorter time.";
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Excel files, new and old.
  if ((bytes[0] === 0x50 && bytes[1] === 0x4b) || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) throw "This looks like an Excel file, which cannot be read here. Save it as CSV, or download the statement as a PDF.";
  const plain = () => decode(bytes).split(/\r\n?|\n/);
  const lines = (starts(bytes, "%PDF") ? await pdfLines(bytes, password) : /\.[ct]sv$/i.test(file.name) ? splitColumns(plain()) : plain()).map((l) => l.trimEnd()).filter((l) => l.trim());
  if (!lines.length) throw "There is no text in this file. A photo or scan of a statement cannot be read, so download the PDF or CSV from your bank.";
  return lines;
}

async function pdfLines(bytes: Uint8Array, password: (wrong: boolean) => Promise<string>): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: bytes });
  task.onPassword = async (answer: (password: string) => void, reason: number) => answer(await password(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD));
  try {
    const pdf = await task.promise;
    const lines: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      // Words that sit at the same height make a line, read from left to right with a gap between columns.
      const rows: { y: number; words: { x: number; end: number; text: string }[] }[] = [];
      for (const item of items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const [, , , , x, y] = item.transform as number[];
        const row = rows.find((r) => Math.abs(r.y - y) < 3) ?? rows[rows.push({ y, words: [] }) - 1];
        row.words.push({ x, end: x + item.width, text: item.str });
      }
      for (const { words } of rows.sort((a, b) => b.y - a.y)) {
        words.sort((a, b) => a.x - b.x);
        lines.push(words.map((w, i) => (i ? (w.x - words[i - 1].end > 6 ? "   " : w.x - words[i - 1].end > 1 ? " " : "") : "") + w.text).join(""));
      }
    }
    return lines;
  } catch (e) {
    throw `This PDF could not be opened. ${e instanceof Error ? e.message : e}`;
  } finally {
    await task.destroy();
  }
}
