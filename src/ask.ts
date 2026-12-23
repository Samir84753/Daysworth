// The one way to the AI the user picked.
import { invoke } from "@tauri-apps/api/core";
import type { Data } from "./finance";
import { PROVIDER } from "./settings";

export interface Message { role: "user" | "assistant"; content: string }

/** "picture" is a JPEG in base64. It goes with the last message. */
export const askAI = (data: Data, system: string, context: string, messages: Message[], picture?: string) =>
  invoke<string>("ask", { provider: data.provider, url: data.endpointUrl, model: data[PROVIDER[data.provider].model], system, context, messages, picture });

export async function signedOut(provider: Data["provider"], error: string) {
  if (provider === "custom") return false;
  // An expired sign-in can still count as signed in, so the words of the error matter too.
  return /log ?in|authenticat/i.test(error) || !(await invoke<boolean>("signed_in", { provider }).catch(() => true));
}
