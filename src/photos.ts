// Photos on a journal day. The finances file keeps only their names; the pictures sit in a folder beside it.
import { invoke } from "@tauri-apps/api/core";
import { $, commit, el, notice, settled } from "./app";

const LONGEST = 1600;
const opened = new Map<string, Promise<string>>();

function address(name: string) {
  const known = opened.get(name);
  if (known) return known;
  const url = invoke<ArrayBuffer>("photo", { name }).then((bytes) => URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" })));
  opened.set(name, url);
  url.catch(() => opened.delete(name));
  return url;
}

export function picture(name: string, alt: string) {
  const img = el("img", { alt });
  address(name).then((url) => (img.src = url), () => {
    img.alt = "This photo is missing from the app's folder.";
    img.className = "missing";
  });
  return img;
}

/** A smaller JPEG copy. Redrawing it also drops the location and camera details phones put in photos. */
export async function copyOf(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const img = el("img", { src: url });
    await img.decode();
    const scale = Math.min(1, LONGEST / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = el("canvas", { width: Math.round(img.naturalWidth * scale), height: Math.round(img.naturalHeight * scale) });
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    return new Uint8Array(await blob!.arrayBuffer());
  } catch {
    throw `${file.name} is not a photo this app can open.`;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Stores a copy, then hands its name to "keep". If that is not saved, the copy goes too. */
export async function addPhoto(file: File, keep: (name: string) => Promise<boolean>) {
  const name = await invoke<string>("add_photo", await copyOf(file));
  if (await keep(name)) return true;
  await invoke("remove_photo", { name });
  return false;
}

/** Shows one photo whole, with the choice to delete it. */
export function openPhoto(name: string, alt: string, date: string, changed: () => void) {
  const dialog = $<HTMLDialogElement>("#photo");
  dialog.querySelector("img")!.replaceWith(picture(name, alt));
  $("#photo-delete").onclick = async () => {
    const ok = await commit((data) => ({
      ...data,
      journal: data.journal
        .map((j) => (j.date === date ? { ...j, photos: j.photos?.filter((p) => p !== name) } : j))
        .filter((j) => j.mood || j.text.trim() || j.photos?.length || j.review),
    }), false);
    dialog.close();
    if (!ok) return;
    changed();
    await settled();
    await invoke("remove_photo", { name }).catch((e) => notice(String(e)));
  };
  dialog.showModal();
}
