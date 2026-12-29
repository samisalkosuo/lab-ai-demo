# Hide Upload Document button for built-in knowledge bases — Plan

## Overview
The "Upload Document" button on a knowledge base page must not appear for the 5 built-in KBs (building-inspection, doctor-visit, project-update, social-services-visit, traffic-incident). UI-only change; no server-side guard (confirmed with user).

Root cause: [`DocumentsWithChat.tsx`](../ui/components/documents/DocumentsWithChat.tsx:143) already hides the button and the upload dialog when `config.isSeeded` is true. But the static `KNOWLEDGE_BASES` array in [`types.ts`](../ui/lib/knowledge-bases/types.ts:58) never sets `isSeeded`. Only DB-loaded KBs get it, via `knowledgeBaseConfigFromApi`. The `[slug]/page.tsx` route resolves built-in KBs from the static array first, so `isSeeded` is undefined for them.

## Sub-Tasks

### 1. Mark built-in KBs as seeded
- **Intent**: Make the existing `isSeeded` check take effect for built-in KBs.
- **Expected Outcomes**: No Upload Document button or dialog on the 5 built-in KB pages. Custom KBs still show them. No i18n changes needed, because no text is added or removed.
- **Todo List**:
  1. In `KNOWLEDGE_BASES`, add `isSeeded: true` to each of the 5 entries.
  2. Run `npm run build` and `npm run lint` in `ui/`. `npm run i18n:check` is not affected but may be run.
  3. Manually check that a built-in KB (e.g. Building Inspections) has no Upload button, and that a custom KB still has one.
- **Relevant Context**: [`ui/lib/knowledge-bases/types.ts`](../ui/lib/knowledge-bases/types.ts:58) (`KNOWLEDGE_BASES`, doc comment on `isSeeded` at line 51), [`DocumentsWithChat.tsx`](../ui/components/documents/DocumentsWithChat.tsx:143). `isSeeded` is read only there.
- **Status**: [x] done
