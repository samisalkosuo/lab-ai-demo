# Carbon Design System Migration Plan

## Overview

Fully replace the current Tailwind CSS v4 + shadcn/ui + recharts stack in `ui/` with
Carbon Design System (`@carbon/react` v11), Carbon Charts (`@carbon/charts-react`), and
Carbon Icons (`@carbon/icons-react`). The result must:

- Use only local assets — no CDN, no Google Fonts
- Support light (`white`) and dark (`g100`) themes via Carbon's `<Theme>` wrapper
- Preserve all existing functionality: i18n (next-intl), NextAuth, API routes, PDF viewer, context providers
- Pass `npm run build`, `npm run lint`, and `npm run i18n:check` in `ui/`

The migration is broken into 7 independent sub-tasks that must be implemented in order.
Each sub-task ends in a green build before the next begins.

---

## Sub-Task 1 — Swap Dependencies

**Status:** [x] done

### Intent
Remove all Tailwind/shadcn/recharts packages and install Carbon. This is the foundation
that all other sub-tasks depend on. Nothing will render correctly until SCSS is wired up
in sub-task 2, so the app will be visually broken after this step — that is expected.

### Expected Outcomes
- `ui/package.json` contains `@carbon/react`, `@carbon/charts-react`, `@carbon/icons-react`,
  `@carbon/styles`, `sass`, `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono`
- Removed: `tailwindcss`, `@tailwindcss/postcss`, `shadcn`, `tw-animate-css`,
  `@base-ui/react`, `class-variance-authority`, `cn`, `lucide-react`, `recharts`
- `node_modules` updated (`npm install` run)
- `postcss.config.mjs` deleted (Tailwind-specific, no longer needed)
- `components.json` (shadcn config) deleted

### Todo List
1. Edit `ui/package.json`: remove Tailwind/shadcn/recharts packages, add Carbon packages
2. Delete `ui/postcss.config.mjs` and `ui/components.json`
3. Run `npm install` in `ui/`

### Relevant Context
- [`ui/package.json`](../ui/package.json) — current dependency list
- [`ui/postcss.config.mjs`](ui/postcss.config.mjs) — Tailwind PostCSS config to delete
- Carbon packages needed: `@carbon/react`, `@carbon/styles`, `@carbon/icons-react`,
  `@carbon/charts-react`, `sass`, `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono`
- `sass` goes in `devDependencies`; all `@carbon/*` and `@fontsource/*` in `dependencies`

---

## Sub-Task 2 — SCSS Foundation and Theme Wiring

**Status:** [x] done

### Intent
Replace `globals.css` (Tailwind-based) with `globals.scss` (Carbon-based). Wire IBM Plex
fonts locally. Add a `ThemeProvider` React context that stores the user's theme preference
(`white` or `g100`) and exposes a toggle. Wrap the root layout with `<Theme>` so Carbon
components receive the correct CSS custom properties (`--cds-*`) globally.

### Expected Outcomes
- `ui/app/globals.scss` exists and imports Carbon styles correctly:
  `@use '@carbon/react';` as the only required import for component styles
- `ui/app/globals.css` is deleted
- `ui/app/layout.tsx` uses `next/font/local` (or `@fontsource` imports) for IBM Plex Sans
  and IBM Plex Mono — no Google Fonts, no CDN
- A new `ui/lib/context/ThemeContext.tsx` provides `theme` state (`"white" | "g100"`)
  and a `toggleTheme()` function; persists selection to `localStorage`
- `ui/app/layout.tsx` wraps `<body>` with `<Theme theme={...}>` using the context value
- The app builds without errors (`npm run build` passes)
- PDF highlight CSS variables (`--pdf-chunk-highlight` etc.) are re-declared inside the
  SCSS file, conditioned on the Carbon theme attribute

### Todo List
1. Create `ui/app/globals.scss` with `@use '@carbon/react';` plus PDF highlight custom properties
2. Delete `ui/app/globals.css`
3. Update `ui/next.config.ts` if needed for SCSS (Next.js supports SCSS natively when `sass` is installed; no config change should be needed)
4. Create `ui/lib/context/ThemeContext.tsx` with `ThemeProvider` and `useTheme` hook
5. Update `ui/app/layout.tsx`: replace Geist font imports with `@fontsource/ibm-plex-sans`
   and `@fontsource/ibm-plex-mono`, wrap children with `ThemeProvider` and `<Theme>`
6. Add i18n key `header.toggleTheme` to all 5 message files (`en`, `fi`, `sv`, `no`, `da`)
7. Run `npm run build` and `npm run i18n:check`

### Relevant Context
- [`ui/app/layout.tsx`](../ui/app/layout.tsx) — root layout; Geist fonts defined here
- [`ui/app/globals.css`](ui/app/globals.css) — to be replaced
- Carbon SCSS rule: `@use '@carbon/react';` is the only required import (provides all
  component styles); token imports (`spacing`, `theme`, `type`) are optional additions
- Theme component import: `import { Theme } from '@carbon/react';`
- Theme values: `"white"` (light), `"g10"` (light alt), `"g90"` (dark alt), `"g100"` (dark)
- IBM Plex fonts via `@fontsource`: `import '@fontsource/ibm-plex-sans/400.css'` etc.
  in `globals.scss` or in `layout.tsx` — **never** from Google Fonts or CDN

---

## Sub-Task 3 — UIShell: Header and SideNav

**Status:** [x] done

### Intent
Replace the custom `Header.tsx` and `AppSidebar.tsx` with Carbon's UIShell components
(`Header`, `HeaderGlobalBar`, `HeaderGlobalAction`, `SideNav`, `SideNavItems`,
`SideNavLink`, `SideNavMenu`, `SideNavMenuItem`, `SkipToContent`, `Content`).
This is the most structurally impactful sub-task — Carbon's UIShell has strict composition
rules and requires `HeaderContainer` to coordinate the hamburger/sidenav open state.

The header must keep: app title, health badge, model selector, language switcher,
processing badge, and sign-out. A theme toggle button is added here.

The sidenav must keep: Overview link, collapsible Knowledge Bases section (dynamic,
loaded from API), Chat link, disabled Tools items with "Coming soon" label, System link,
version display at bottom.

### Expected Outcomes
- `ui/components/layout/Header.tsx` is fully rewritten using Carbon UIShell components
- `ui/components/layout/AppSidebar.tsx` is fully rewritten using Carbon SideNav components
- `ui/app/(main)/layout.tsx` is updated: `TooltipProvider` (shadcn-specific) removed;
  layout uses Carbon `Content` wrapper around `{children}`
- Hamburger menu button (`HeaderMenuButton`) toggles the `SideNav` on smaller screens
- Theme toggle button appears in `HeaderGlobalBar` using `HeaderGlobalAction`
- `SkipToContent` is present for accessibility
- Disabled nav items show a "Coming soon" tooltip via Carbon `Tooltip` component
- All user-visible strings come from i18n (`useTranslations`)
- `npm run build` and `npm run lint` pass

### Todo List
1. Rewrite `ui/components/layout/Header.tsx` with Carbon UIShell `Header`,
   `HeaderName`, `HeaderGlobalBar`, `HeaderGlobalAction`, `SkipToContent`; keep
   `HealthBadge`, `ProcessingBadge`, `ModelSelector`, `LanguageSwitcher` as child content
2. Rewrite `ui/components/layout/AppSidebar.tsx` with Carbon `SideNav`, `SideNavItems`,
   `SideNavLink`, `SideNavMenu`, `SideNavMenuItem`; wire knowledge-bases dynamic list
3. Update `ui/app/(main)/layout.tsx`: replace `TooltipProvider` with Carbon `Content`
   wrapper; wrap `Header` + `SideNav` inside `HeaderContainer`
4. Add `header.toggleTheme` usage in Header component
5. Run `npm run build` and `npm run lint`

### Relevant Context
- [`ui/components/layout/Header.tsx`](../ui/components/layout/Header.tsx)
- [`ui/components/layout/AppSidebar.tsx`](../ui/components/layout/AppSidebar.tsx)
- [`ui/app/(main)/layout.tsx`](../ui/app/(main)/layout.tsx)
- Carbon UIShell import: `import { Header, HeaderContainer, HeaderMenuButton, HeaderName, HeaderGlobalBar, HeaderGlobalAction, SideNav, SideNavItems, SideNavLink, SideNavMenu, SideNavMenuItem, HeaderSideNavItems, SkipToContent, Content } from '@carbon/react';`
- The Header is always `theme="g100"` (dark) per Carbon convention — wrap it in
  `<Theme theme="g100">` regardless of the user's content theme
- `HeaderContainer` provides `isSideNavExpanded` and `onClickSideNavExpand` via render prop
- Carbon `SideNavLink` accepts `renderIcon` prop (not children) for icons
- Carbon icons replace Lucide icons — verify each icon name via `code_search` with `asset_type:"icon"` at implementation time

---

## Sub-Task 4 — Replace `components/ui/` Primitives

**Status:** [x] done

### Intent
Delete all 12 shadcn/ui primitive files in `ui/components/ui/` and update every import
site across the codebase to use `@carbon/react` equivalents directly. No wrapper files
are created — Carbon components are imported at the point of use.

### Expected Outcomes
- `ui/components/ui/` directory is deleted entirely
- All imports of `@/components/ui/*` across the codebase are replaced with `@carbon/react`
- The `cn` utility and `class-variance-authority` imports are removed from all files
- `npm run build` and `npm run lint` pass

### Shadcn → Carbon Mapping

| Removed (shadcn) | Carbon replacement |
|---|---|
| `Button` | `Button` from `@carbon/react` |
| `Badge` | `Tag` from `@carbon/react` |
| `Card`, `CardHeader`, `CardContent`, `CardTitle` | `Tile` or plain `div` with Carbon spacing tokens |
| `Dialog`, `DialogContent`, `DialogHeader` | `Modal` from `@carbon/react` |
| `Input` | `TextInput` from `@carbon/react` |
| `Select`, `SelectTrigger`, `SelectContent` | `Select`, `SelectItem` from `@carbon/react` |
| `Separator` | `Divider` via SCSS or `hr` with Carbon styling |
| `Skeleton` | `SkeletonText` / `SkeletonPlaceholder` from `@carbon/react` |
| `ScrollArea` | Native `overflow-y: auto` with Carbon spacing |
| `Table`, `TableHead`, `TableRow`, `TableCell` | `DataTable` from `@carbon/react` |
| `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent` | `Tabs`, `TabList`, `Tab`, `TabPanels`, `TabPanel` from `@carbon/react` |
| `Tooltip`, `TooltipContent`, `TooltipTrigger` | `Tooltip` / `IconButton` with `label` from `@carbon/react` |

### Todo List
1. Delete `ui/components/ui/` directory
2. For each file that imports from `@/components/ui/*`, replace with the Carbon equivalent above
3. Remove `cn` and `cva` utility usage; replace with Carbon class names or SCSS
4. Update `ui/lib/utils.ts` — remove `cn` re-export if it exists
5. Run `npm run build` and `npm run lint`

### Relevant Context
- Files that use shadcn components (from codebase exploration):
  - `ui/components/layout/AppSidebar.tsx` — Badge, Separator, Tooltip (already replaced in sub-task 3)
  - `ui/components/layout/Header.tsx` — Tooltip (already replaced in sub-task 3)
  - `ui/components/layout/LanguageSwitcher.tsx` — Select, Tooltip
  - `ui/components/layout/ModelSelector.tsx` — Select, Tooltip
  - `ui/components/documents/` — multiple files use Card, Table, Tabs, Input, Badge, Button
  - `ui/components/knowledge-bases/` — Dialog, Input, Button
  - `ui/components/chat/` — Button, Input, ScrollArea
  - `ui/components/charts/` — Card (charts wrap in Tile)
- Always query `code_search` with the Carbon component name before writing imports

---

## Sub-Task 5 — Login Page

**Status:** [x] done

### Intent
Rewrite the login page (`ui/app/login/page.tsx`) using Carbon form components. The login
page is currently outside the main authenticated layout so it needs its own `<Theme>`
wrapper for light mode.

### Expected Outcomes
- `ui/app/login/page.tsx` uses Carbon `TextInput`, `PasswordInput`, `Button`, and `Form`
- The page is wrapped in `<Theme theme="white">` 
- All labels and error messages come from i18n
- `npm run build` passes

### Todo List
1. Read the current `ui/app/login/page.tsx` to understand its form structure and state
2. Rewrite using `Form`, `TextInput`, `PasswordInput`, `Button` from `@carbon/react`
3. Wrap the page in `<Theme theme="white">`
4. Confirm all i18n keys exist in all 5 message files
5. Run `npm run build`

### Relevant Context
- [`ui/app/login/page.tsx`](../ui/app/login/page.tsx) — current login implementation
- [`ui/messages/en.json`](../ui/messages/en.json) — existing `login.*` keys
- Carbon `PasswordInput` has a built-in show/hide toggle — no custom implementation needed

---

## Sub-Task 6 — Replace Charts (recharts → Carbon Charts)

**Status:** [x] done

### Intent
Replace the three Recharts-based chart components with Carbon Charts equivalents.
Carbon Charts (`@carbon/charts-react`) handles light/dark theming automatically when
inside a `<Theme>` wrapper. The data format and options API are completely different from
Recharts and must be rebuilt from Carbon Charts schemas.

### Expected Outcomes
- `ui/components/charts/BarChartCard.tsx` uses `SimpleBarChart` or `GroupedBarChart` from `@carbon/charts-react`
- `ui/components/charts/AreaChartCard.tsx` uses `AreaChart` from `@carbon/charts-react`
- `ui/components/charts/PieChartCard.tsx` uses `PieChart` or `DonutChart` from `@carbon/charts-react`
- `ui/components/charts/StatCard.tsx` updated to use Carbon `Tile` instead of shadcn `Card`
- Carbon Charts styles are imported once in `globals.scss` (not per-component)
- Charts respond to the active Carbon theme (no hardcoded colors)
- `npm run build` passes

### Todo List
1. Add Carbon Charts styles import to `globals.scss`:
   `@use '@carbon/charts/styles';` (after `@use '@carbon/react';`)
2. Read current `AreaChartCard.tsx` and `PieChartCard.tsx` to understand their data contracts
3. Use `get_charts` MCP tool (mode:`schema` then mode:`full`) for each chart type before writing code
4. Rewrite `BarChartCard.tsx`, `AreaChartCard.tsx`, `PieChartCard.tsx` using Carbon Charts components
5. Update `StatCard.tsx` to use Carbon `Tile`
6. Run `npm run build`

### Relevant Context
- [`ui/components/charts/BarChartCard.tsx`](../ui/components/charts/BarChartCard.tsx)
- [`ui/components/charts/AreaChartCard.tsx`](../ui/components/charts/AreaChartCard.tsx)
- [`ui/components/charts/PieChartCard.tsx`](../ui/components/charts/PieChartCard.tsx)
- [`ui/components/charts/StatCard.tsx`](../ui/components/charts/StatCard.tsx)
- Carbon Charts rule: **always use `get_charts` tool, never `code_search`**
- Carbon Charts styles import must be `@use '@carbon/charts/styles';` — not a CSS file in JS
- `SimpleBarChart` for the existing single-series bar chart (maps cleanest to current data shape)

---

## Sub-Task 7 — Final Validation and Cleanup

**Status:** [x] done

### Intent
Perform a full end-to-end validation pass. Catch any remaining raw Tailwind classes,
hardcoded colors, shadcn remnants, Lucide icon imports, or i18n gaps. Ensure PDF viewer
highlights work in both themes. Confirm build, lint, and i18n check all pass cleanly.

### Expected Outcomes
- `npm run build` exits 0
- `npm run lint` exits 0 with no new warnings
- `npm run i18n:check` exits 0 (all 5 language files have identical key sets)
- No imports from `lucide-react`, `recharts`, `shadcn`, `@base-ui/react`, `tailwindcss`, or `cn`
- No hardcoded hex colors in JSX (all colors via Carbon tokens or `--cds-*` variables)
- PDF viewer highlights work in both `white` and `g100` themes
- Theme toggle in header correctly switches between light and dark across all pages
- Dark mode (`g100`): Header uses `g100`, content area uses `g100`
- Light mode (`white`): Header uses `g100` (Carbon convention), content uses `white`

### Todo List
1. Run `grep` across `ui/` for any remaining imports from removed packages
   (`lucide-react`, `recharts`, `shadcn`, `@base-ui/react`, `tw-animate-css`, `cn`)
2. Run `grep` for hardcoded hex colors (`#`) in `.tsx` and `.ts` files (chart colors etc.)
3. Run `mcp__carbon-mcp__code_audit` on the key layout and component files
4. Verify PDF highlight variables are correctly scoped in `globals.scss`
5. Run `npm run build`, `npm run lint`, `npm run i18n:check` and confirm all pass
6. Smoke-test the running app: login, navigate sidebar, open a document, view charts,
   open a modal dialog, toggle theme

### Relevant Context
- PDF highlight CSS: `--pdf-chunk-highlight`, `--pdf-search-hit`, `--pdf-search-hit-active`
  must be re-declared under `.cds--g100` (dark) and `:root` or `.cds--white` (light)
  to work with Carbon theme classes instead of the old `.dark` selector
- Carbon theme classes applied to the wrapping element: `cds--white`, `cds--g10`,
  `cds--g90`, `cds--g100` — use these selectors for theme-scoped custom properties

---

## Preserved (No Changes Required)

The following are **out of scope** and must not be modified:

| Area | Files |
|---|---|
| API routes | `ui/app/api/**` |
| Authentication | `ui/auth.ts`, `ui/auth.config.ts` |
| Context providers (logic only) | `ui/lib/context/ModelContext.tsx`, `IngestionContext.tsx`, `SessionUserContext.tsx` |
| i18n config and middleware | `ui/i18n/config.ts`, `ui/middleware.ts` |
| Library utilities | `ui/lib/**` (except `utils.ts` cleanup) |
| PDF viewer logic | `ui/components/documents/PdfViewer.tsx`, `PdfViewerLazy.tsx` |
| Next.js config | `ui/next.config.ts` (unless SCSS requires a change) |
| Scripts | `ui/scripts/` |

---

## Implementation Notes

- **Sub-task ordering is mandatory** — each sub-task assumes the previous one is complete
- **At the start of each sub-task**, re-read the plan file for full context
- **Carbon icon names cannot be assumed** — always call `code_search` with
  `filters: { asset_type: "icon" }` before any icon import
- **Carbon Charts** — always use the `get_charts` MCP tool; never `code_search` for charts
- **IBM Products** — not used in this migration; stick to `@carbon/react` only
- **No inline styles** — use Carbon SCSS tokens or `--cds-*` CSS custom properties
- **After each sub-task** — update the Status field in this plan file from `[ ] pending` to `[x] done`
