// The Claude panel's session runs this before every prompt (a UserPromptSubmit hook: claudehost.ts sets it up).
// What it writes is put before the prompt: what the user is looking at in the app, as the host keeps it in the
// file FASTERISM_PAGE_FILE names. Nothing, if nothing is known; never a failure that would stop the prompt.
//
// It also keeps the id of the conversation the prompt is in (which /clear changes) where the host keeps it
// (FASTERISM_CONVERSATION_FILE): a host that replaces this one carries that conversation on.
import { readFileSync, writeFileSync } from "node:fs";

const { FASTERISM_PAGE_FILE: pageFile, FASTERISM_CONVERSATION_FILE: conversationFile } = process.env;

try {
  const input: unknown = JSON.parse(readFileSync(0, "utf8"));
  const conversation = typeof input === "object" && input !== null && "session_id" in input ? input.session_id : undefined;
  if (conversationFile !== undefined && typeof conversation === "string" && conversation !== "")
    writeFileSync(conversationFile, conversation);
} catch {
  // no input as hooks are given it: nothing to keep
}

let text = "";
try {
  text = pageFile === undefined ? "" : readFileSync(pageFile, "utf8");
} catch {
  // not written yet
}
if (text.trim() !== "") process.stdout.write(`${text}\n`);
