#!/usr/bin/env node
/**
 * Parity check for the message files in `ui/messages/`.
 *
 * - The set of language files must match the locale registry in `ui/i18n/config.ts`
 *   (a registered language without a file, or a file without a registry entry, fails).
 * - Every language file is compared with `en.json` (the reference) for
 *   missing keys, extra keys, empty values and mismatched ICU placeholders.
 *
 * Exit code 0 = OK, 1 = problems found.
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const uiDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const messagesDir = join(uiDir, "messages");
const configPath = join(uiDir, "i18n", "config.ts");
const REFERENCE = "en";

const problems = [];
const report = (msg) => problems.push(msg);

// --- Locale registry (parsed from i18n/config.ts) -----------------------------

function readRegistryCodes() {
  const src = readFileSync(configPath, "utf8");
  const block = src.match(/export\s+const\s+locales\s*=\s*\[([\s\S]*?)\]\s*as\s+const/);
  if (!block) {
    report(`Could not find the "locales" array in ${configPath}`);
    return [];
  }
  return [...block[1].matchAll(/code\s*:\s*["']([^"']+)["']/g)].map((m) => m[1]);
}

// --- Message files ------------------------------------------------------------

function readMessages(code) {
  const file = join(messagesDir, `${code}.json`);
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    report(`${code}.json: cannot read or parse (${e.message})`);
    return null;
  }
}

/** Flatten nested objects/arrays into { "a.b.0": "string" }. */
function flatten(value, prefix, out, code) {
  if (typeof value === "string") {
    out[prefix] = value;
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => flatten(v, `${prefix}.${i}`, out, code));
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      flatten(v, prefix ? `${prefix}.${k}` : k, out, code);
    }
  } else {
    report(`${code}.json: "${prefix}" is not a string, array or object`);
  }
  return out;
}

// --- ICU placeholders ---------------------------------------------------------

/**
 * Collect ICU argument names (with their type) from a message, e.g.
 * "{count, plural, one {# item} other {# items}}" -> ["count:plural"].
 * Nested arguments inside plural/select branches are included.
 */
function placeholders(message) {
  const found = new Set();

  // Scans from `i` until an unmatched "}" (when nested) or end of string.
  // Returns the index of that "}" (or message.length).
  function scan(i, nested) {
    while (i < message.length) {
      const ch = message[i];
      if (ch === "'") {
        // ICU quoting: '{' and '}' are literals; '' is a literal apostrophe.
        if (message[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (message[i + 1] === "{" || message[i + 1] === "}") {
          const end = message.indexOf("'", i + 2);
          i = end === -1 ? message.length : end + 1;
          continue;
        }
        i++;
        continue;
      }
      if (ch === "}") {
        if (nested) return i;
        i++;
        continue;
      }
      if (ch === "{") {
        i = argument(i + 1);
        continue;
      }
      i++;
    }
    return i;
  }

  // Parses an argument starting after "{"; returns the index after its closing "}".
  function argument(i) {
    let j = i;
    while (j < message.length && message[j] !== "," && message[j] !== "}") j++;
    const name = message.slice(i, j).trim();
    if (message[j] === "}") {
      found.add(name);
      return j + 1;
    }
    // "{name, type[, style]}"
    let k = j + 1;
    while (k < message.length && message[k] !== "," && message[k] !== "}") k++;
    const type = message.slice(j + 1, k).trim();
    found.add(`${name}:${type}`);
    if (message[k] === "}") return k + 1;
    if (type === "plural" || type === "selectordinal" || type === "select") {
      let p = k + 1;
      while (p < message.length) {
        while (p < message.length && /\s/.test(message[p])) p++;
        if (message[p] === "}") return p + 1;
        // selector (e.g. "one", "=0", "other", "offset:1") up to "{"
        while (p < message.length && message[p] !== "{" && message[p] !== "}") p++;
        if (message[p] === "{") {
          const close = scan(p + 1, true);
          p = close + 1;
        }
      }
      return p;
    }
    // number/date/time with a style: skip to the closing brace.
    const close = message.indexOf("}", k);
    return close === -1 ? message.length : close + 1;
  }

  scan(0, false);
  return [...found].sort();
}

// --- Main ---------------------------------------------------------------------

const registryCodes = readRegistryCodes();
const fileCodes = readdirSync(messagesDir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.slice(0, -".json".length));

for (const code of registryCodes) {
  if (!fileCodes.includes(code)) {
    report(`Language "${code}" is in i18n/config.ts but messages/${code}.json does not exist`);
  }
}
for (const code of fileCodes) {
  if (!registryCodes.includes(code)) {
    report(`messages/${code}.json exists but "${code}" is not in the locales registry in i18n/config.ts`);
  }
}
if (!registryCodes.includes(REFERENCE) || !fileCodes.includes(REFERENCE)) {
  report(`Reference language "${REFERENCE}" must be in the registry and have messages/${REFERENCE}.json`);
}

const refMessages = fileCodes.includes(REFERENCE) ? readMessages(REFERENCE) : null;
const ref = refMessages ? flatten(refMessages, "", {}, REFERENCE) : null;

if (ref) {
  for (const [key, value] of Object.entries(ref)) {
    if (value.trim() === "") report(`${REFERENCE}.json: empty value for "${key}"`);
  }

  for (const code of fileCodes.filter((c) => c !== REFERENCE)) {
    const messages = readMessages(code);
    if (!messages) continue;
    const flat = flatten(messages, "", {}, code);

    for (const key of Object.keys(ref)) {
      if (!(key in flat)) report(`${code}.json: missing key "${key}"`);
    }
    for (const key of Object.keys(flat)) {
      if (!(key in ref)) report(`${code}.json: extra key "${key}" (not in ${REFERENCE}.json)`);
    }
    for (const [key, value] of Object.entries(flat)) {
      if (!(key in ref)) continue;
      if (value.trim() === "") {
        report(`${code}.json: empty value for "${key}"`);
        continue;
      }
      const expected = placeholders(ref[key]);
      const actual = placeholders(value);
      if (expected.join("|") !== actual.join("|")) {
        report(
          `${code}.json: placeholders differ for "${key}" ` +
            `(expected {${expected.join(", ")}}, found {${actual.join(", ")}})`,
        );
      }
    }
  }
}

if (problems.length > 0) {
  console.error(`i18n check FAILED (${problems.length} problem${problems.length === 1 ? "" : "s"}):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

const keyCount = ref ? Object.keys(ref).length : 0;
console.log(
  `i18n check OK: ${fileCodes.length} languages (${fileCodes.join(", ")}), ${keyCount} keys each.`,
);
