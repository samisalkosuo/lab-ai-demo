# Metadata table styling plan

## Overview

The Metadata tab on the document detail page (Content Metadata, File Metadata, System Fields) looks crowded: no row spacing, labels wrap into the next row, and there are no borders or label column.

**Root cause:** `ui/components/documents/MetadataTable.tsx` uses Tailwind-style utility classes (`px-4 py-2`, `w-40`, `bg-muted/30`, `rounded-md border`, `text-muted-foreground`, `text-sm`). Tailwind is not a dependency of `ui/` (not in `ui/package.json`) and no SCSS defines these classes, so they have no effect.

**Approach (chosen by user):** Bordered card per section. Label/value rows are separated by thin dividers. Labels sit in a fixed-width left column. Use a CSS module with Carbon tokens, matching the existing `DocumentDetail.module.scss` and `DocumentCard.module.scss` pattern.

**Scope:** Styling only. `MetadataTable` props, label lookup, value formatting and section structure stay unchanged. No new user-visible text, so no i18n key changes are needed (AGENTS.md i18n rules are still respected).

**Non-goals:** Changing which fields are shown, changing translations, changing other tabs.

## Sub-tasks

### 1. Restyle MetadataTable with a CSS module

- **Intent:** Replace the non-functional utility classes with real styles so rows have comfortable spacing and a clear label/value structure.
- **Expected outcomes:**
  - Each section renders as a bordered card (1px `--cds-border-subtle`, small radius, `--cds-layer-01` background).
  - Each row has vertical padding of about `--cds-spacing-04`/`--cds-spacing-05` and horizontal padding of `--cds-spacing-05`. Rows are separated by a thin divider, with none after the last row.
  - Labels sit in a fixed-width column (about 12–14rem), `--cds-text-secondary`, smaller size, vertically aligned to the top of the value.
  - Values use `--cds-text-primary`, a comfortable line-height (about 1.5) and `overflow-wrap: anywhere` so long values (UUIDs, filenames, timestamps) wrap without breaking the layout.
  - Long values like Summary read well across several lines.
  - On narrow widths, labels stack above values.
  - Works in light and dark themes (tokens only, no hard-coded colors).
- **Todo list:**
  1. Create `MetadataTable.module.scss` with classes for the card, row, label and value.
  2. Replace the `<table>`/Tailwind markup in `MetadataTable.tsx` with a semantic structure. A `<dl>` with `<dt>`/`<dd>` rows, or a `<table>` with `<th scope="row">`, both keep accessibility. Use `styles.*` classes.
  3. Keep `labelFor`, `formatValue`, `priorityKeys` ordering and the empty-state message. Style the empty state with the module too, since `text-sm text-muted-foreground` is also a no-op.
  4. Add a narrow-viewport media query (about `max-width: 672px`, Carbon `md`) that stacks the label above the value.
- **Relevant context:**
  - `ui/components/documents/MetadataTable.tsx` (only consumer is `DocumentDetail.tsx`)
  - `ui/components/documents/DocumentDetail.module.scss` and `DocumentCard.module.scss` for token and naming conventions
- **Status:** [x] done

### 2. Improve section spacing and headings in DocumentDetail

- **Intent:** Give the three sections clearer separation and heading hierarchy, replacing inline styles on the Metadata tab.
- **Expected outcomes:**
  - A larger gap between sections (about `--cds-spacing-07`) and a heading-to-card gap of about `--cds-spacing-04`.
  - Section headings use a clearer Carbon type style (for example `cds--productive-heading-02`, or a class in `DocumentDetail.module.scss`) instead of the inline `marginBottom: "0.5rem"`.
  - Wrapper layout moves from inline styles to classes in `DocumentDetail.module.scss`.
  - The tab content has some top padding so the content isn't tight under the tab bar.
- **Todo list:**
  1. Add `metadataSections` and `metadataSection` / `metadataHeading` classes to `DocumentDetail.module.scss`.
  2. In the Metadata `TabPanel` of `DocumentDetail.tsx` (around lines 497–533), replace the inline `style` props with the new classes. The three `t(...)` headings and conditionals stay as they are.
  3. Optionally cap the card max-width (about 60–70rem) for readability on very wide screens. Confirm visually.
- **Relevant context:** `ui/components/documents/DocumentDetail.tsx` lines ~497–533. Keys `documents.contentMetadata`, `fileMetadata` and `systemFields` already exist.
- **Status:** [x] done

### 3. Verify

- **Intent:** Confirm the visual result and that project checks pass.
- **Expected outcomes:**
  - Metadata tab checked for a document with many fields (traffic incident) and one with few fields. Checked in the light and dark themes, and at a narrow window width.
  - No hardcoded UI text added.
- **Todo list:**
  1. Run `npm run lint` in `ui/` (no new problems).
  2. Run `npm run build` in `ui/` (passes).
  3. Run `npm run i18n:check` in `ui/` (passes, no message changes expected).
  4. Check the Metadata tab visually and adjust spacing values if needed.
- **Relevant context:** AGENTS.md "Before finishing any UI change" checklist.
- **Status:** [x] done
