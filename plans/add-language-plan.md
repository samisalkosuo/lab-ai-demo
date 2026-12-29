# Plan: add-language script + Norwegian demo

## Overview

Create a reusable `ui/scripts/add-language.mjs` CLI script that scaffolds a new locale in one command.
Then use it immediately to add Norwegian (`no` / "Norsk") as a working demonstration.

The script handles the two mechanical parts of the 3-step process documented in
`ui/messages/README.md`:

1. Create `ui/messages/<code>.json` (copy of `en.json` with English values as stubs)
2. Patch `ui/i18n/config.ts` to add the locale entry

The third step (`npm run i18n:check`) is run by the script automatically after scaffolding.

---

## Sub-Task 1 — Write `ui/scripts/add-language.mjs`

**Intent**  
A single-command scaffold tool so any developer can add a new language without touching
files manually. It does nothing clever — it only automates the steps already documented.

**Expected Outcomes**
- `node ui/scripts/add-language.mjs <code> "<nativeName>"` succeeds for a valid, new code.
- The script creates `ui/messages/<code>.json` with every key from `en.json` present and values
  set to **empty strings** (`""`), so `i18n:check` will fail until a translator fills them in.
  This is intentional: empty values signal clearly what still needs translation.
- The script appends `{ code: "<code>", nativeName: "<nativeName>" }` to the `locales` array
  in `ui/i18n/config.ts`.
- The script runs `npm run i18n:check` and prints the result.
- If the language already exists (in `config.ts` or as a file), the script exits with an error
  and makes no changes.
- Usage/help is printed if called with wrong argument count.

**Todo List**
- [ ] Write `ui/scripts/add-language.mjs` (Node ESM, no extra dependencies)
  - Parse `<code>` and `<nativeName>` from `process.argv`
  - Guard: exit 1 if language already in registry or file already exists
  - Copy `en.json` structure into `messages/<code>.json` with all string values replaced by `""` (empty)
  - Patch `config.ts`: insert new locale entry before the closing `] as const`
  - Spawn `npm run i18n:check` and relay its output/exit code

**Relevant Context**
- `ui/i18n/config.ts` — locales array format: `{ code: "sv", nativeName: "Svenska" }`
- `ui/messages/en.json` — reference file; its structure must be preserved exactly
- `ui/scripts/check-i18n.mjs` — existing script in same directory; same Node ESM style
- `ui/package.json` scripts section — `i18n:check` key

**Status:** `[x] done`

---

## Sub-Task 2 — Add Norwegian (`no` / "Norsk") with real translations

**Intent**
Demonstrate the script works end-to-end and deliver a complete, correctly translated
Norwegian Bokmål locale. Language code is `no`, native name `"Norsk"`.

The script produces empty-value stubs; this sub-task fills them with real Norwegian Bokmål
translations and validates with `npm run i18n:check`.

**Expected Outcomes**
- `ui/messages/no.json` exists with all keys translated into Norwegian Bokmål.
- `ui/i18n/config.ts` contains `{ code: "no", nativeName: "Norsk" }`.
- `npm run i18n:check` passes (0 problems).
- All ICU placeholders (`{value}`, `{count, plural, …}`, etc.) are preserved exactly.
- Array items (`suggestedQuestions.*`) have the same count as `en.json`.

**Todo List**
- [x] Run `node ui/scripts/add-language.mjs no "Norsk"` to scaffold the file and register the locale
- [x] Replace the empty stub values in `no.json` with Norwegian Bokmål translations
  - Translate every string value; keep keys, ICU placeholders, and array lengths identical
  - Do not translate technical terms: LLM, RAG, Top-K, provider/model names
  - Language names in `languageSwitcher` keys are not in the message file (they live in config.ts)
- [x] Run `npm run i18n:check` and confirm it passes

**Relevant Context**
- `ui/messages/en.json` — full source content already read (413 lines)
- `ui/messages/fi.json` and `ui/messages/sv.json` — reference translations for tone/style
- Norwegian Bokmål (`no`): plural categories are `one` and `other` (same as English) — no extra categories needed
- `ui/i18n/config.ts` — locale already added by the script in this sub-task

**Status:** `[x] done`
