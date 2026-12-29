#!/usr/bin/env node
/**
 * Scaffold a new locale in one command.
 *
 * Usage:
 *   node ui/scripts/add-language.mjs <code> "<nativeName>"
 *
 * What it does:
 *   1. Guards: exits 1 (no changes) if the code is already in i18n/config.ts
 *      or ui/messages/<code>.json already exists.
 *   2. Copies the structure of ui/messages/en.json into ui/messages/<code>.json
 *      with every string value replaced by "" (empty string).
 *      Arrays keep their length; object keys are preserved exactly.
 *   3. Patches ui/i18n/config.ts — inserts a new entry at the end of the
 *      `locales` array, just before the `] as const` line.
 *   4. Runs `npm run i18n:check` (in the ui/ directory) and relays its output.
 *      The check will fail because all values are empty — that is expected.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const uiDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const messagesDir = join(uiDir, "messages");
const configPath = join(uiDir, "i18n", "config.ts");

// ---------------------------------------------------------------------------
// Args
// ---------------------------------------------------------------------------

const [, , code, nativeName] = process.argv;

if (!code || !nativeName) {
  console.error("Usage: node ui/scripts/add-language.mjs <code> \"<nativeName>\"");
  console.error("");
  console.error("  <code>        BCP 47 language code, e.g. no, de, fr");
  console.error("  <nativeName>  Language name in that language, e.g. \"Norsk\", \"Deutsch\"");
  console.error("");
  console.error("Examples:");
  console.error("  node ui/scripts/add-language.mjs no \"Norsk\"");
  console.error("  node ui/scripts/add-language.mjs de \"Deutsch\"");
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Guard: already in registry?
// ---------------------------------------------------------------------------

const configSrc = readFileSync(configPath, "utf8");
const block = configSrc.match(/export\s+const\s+locales\s*=\s*\[([\s\S]*?)\]\s*as\s+const/);
if (!block) {
  console.error(`ERROR: Could not find the "locales" array in ${configPath}`);
  process.exit(1);
}
const existingCodes = [...block[1].matchAll(/code\s*:\s*["']([^"']+)["']/g)].map((m) => m[1]);

if (existingCodes.includes(code)) {
  console.error(`ERROR: Language code "${code}" is already registered in i18n/config.ts — no changes made.`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Guard: messages file already exists?
// ---------------------------------------------------------------------------

const newMessagesPath = join(messagesDir, `${code}.json`);
if (existsSync(newMessagesPath)) {
  console.error(`ERROR: ui/messages/${code}.json already exists — no changes made.`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Build stub messages: same structure as en.json but all strings → ""
// ---------------------------------------------------------------------------

function emptyStrings(value) {
  if (typeof value === "string") return "";
  if (Array.isArray(value)) return value.map(emptyStrings);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = emptyStrings(v);
    return out;
  }
  return value;
}

const enMessages = JSON.parse(readFileSync(join(messagesDir, "en.json"), "utf8"));
const stubMessages = emptyStrings(enMessages);

// ---------------------------------------------------------------------------
// Write ui/messages/<code>.json
// ---------------------------------------------------------------------------

writeFileSync(newMessagesPath, JSON.stringify(stubMessages, null, 2) + "\n", "utf8");
console.log(`✔  Created ui/messages/${code}.json (all values are empty stubs).`);

// ---------------------------------------------------------------------------
// Patch ui/i18n/config.ts — insert new entry before "] as const"
// ---------------------------------------------------------------------------

const newEntry = `  { code: "${code}", nativeName: "${nativeName}" },`;
const patched = configSrc.replace(
  /([ \t]*\]\s*as\s+const)/,
  `${newEntry}\n$1`,
);

if (patched === configSrc) {
  console.error("ERROR: Could not patch i18n/config.ts — '] as const' pattern not found.");
  process.exit(1);
}

writeFileSync(configPath, patched, "utf8");
console.log(`✔  Added { code: "${code}", nativeName: "${nativeName}" } to i18n/config.ts.`);

// ---------------------------------------------------------------------------
// Run i18n:check — expected to fail because values are empty
// ---------------------------------------------------------------------------

console.log("");
console.log("Running npm run i18n:check …");
console.log("NOTE: The check WILL report empty-value errors — that is expected.");
console.log("      Fill in ui/messages/" + code + ".json with real translations, then re-run the check.");
console.log("");

const result = spawnSync("npm", ["run", "i18n:check"], {
  cwd: uiDir,
  stdio: "inherit",
  shell: true,
});

process.exit(result.status ?? 1);
