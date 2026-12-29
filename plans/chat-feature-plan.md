# Chat Feature Plan

## Top-Level Overview

Add a **Chat** section to the left navigation sidebar, positioned between Documents and Tools. The Chat page behaves like a standalone ChatGPT-style interface: the user types messages, sees a conversation thread with alternating user/assistant bubbles, and the assistant responds via the configured LLM backend.

The new Chat feature can be pointed at a **different LLM provider** than the existing document capability. This requires refactoring the provider factory and config so each feature (Chat, Documents) reads its own prefixed environment variables (e.g. `CHAT_LLM_PROVIDER`, `DOCUMENTS_LLM_PROVIDER`), while still falling back to the current unprefixed variables so existing deployments are not broken.

**Scope:**
- Refactor `lib/config.ts` to export per-feature LLM config blocks alongside the existing global vars (for backward compatibility)
- Refactor `lib/llm/index.ts`: replace the global singleton with a `getLLMProvider(feature)` factory that accepts a feature name and returns a separately-instantiated provider per feature
- Refactor each provider class (`ollama.ts`, `watsonx.ts`, `openai.ts`) to accept config via constructor arguments instead of reading module-level imports at instantiation time
- Add a `Chat` nav entry in `AppSidebar.tsx` between Documents and Tools
- Create a new Next.js page at `/chat`
- Create a new BFF API route `POST /api/chat` that calls `getLLMProvider("chat")`

**Non-goals:**
- Conversation persistence (history lives in React state only)
- Multiple chat sessions / conversation management
- Streaming responses (non-streaming for initial implementation)
- Document-grounded RAG (general-purpose chat only)
- Changing existing document API routes — they keep using `getLLMProvider("documents")`

---

## Env Variable Design

Each feature has a prefixed set of variables. If a prefixed variable is absent the unprefixed value is used as the fallback, so existing `.env` files continue to work unchanged.

| Feature | Provider selector | Ollama URL | Ollama model | watsonx model | OpenAI model |
|---|---|---|---|---|---|
| **Documents** (existing) | `DOCUMENTS_LLM_PROVIDER` → fallback `LLM_PROVIDER` | `DOCUMENTS_OLLAMA_URL` → `OLLAMA_URL` | `DOCUMENTS_OLLAMA_CHAT_MODEL` → `OLLAMA_CHAT_MODEL` | `DOCUMENTS_WATSONX_MODEL_ID` → `WATSONX_MODEL_ID` | `DOCUMENTS_OPENAI_MODEL` → `OPENAI_MODEL` |
| **Chat** (new) | `CHAT_LLM_PROVIDER` → fallback `LLM_PROVIDER` | `CHAT_OLLAMA_URL` → `OLLAMA_URL` | `CHAT_OLLAMA_CHAT_MODEL` → `OLLAMA_CHAT_MODEL` | `CHAT_WATSONX_MODEL_ID` → `WATSONX_MODEL_ID` | `CHAT_OPENAI_MODEL` → `OPENAI_MODEL` |

Credentials that are shared across all providers and features (API keys, project IDs, auth strings) are **not prefixed** — there is no security benefit in duplicating keys per feature.

---

## Sub-Task 1 — Refactor config.ts: per-feature LLM config blocks

**Intent:** Export a typed config-reader function that resolves per-feature values with fallback to the global values. This keeps all env-var logic in one place and makes it easy to add more features later.

**Expected Outcomes:**
- `lib/config.ts` exports a new function `getLLMConfig(feature: LLMFeature)` that returns a `LLMConfig` object
- `LLMFeature` is a union type: `"chat" | "documents"`
- `LLMConfig` contains: `provider`, and per-provider settings (`ollamaUrl`, `ollamaModel`, `watsonxModelId`, `openAiModel`)
- Shared credentials (API keys, auth, project/URL) remain as top-level exports, unchanged
- Existing top-level exports (`LLM_PROVIDER`, `OLLAMA_URL`, etc.) are retained for backward compatibility

**Todo List:**
1. Add `LLMFeature` union type (`"chat" | "documents"`) to `lib/config.ts`
2. Add `LLMConfig` interface with fields: `provider: LLMProviderName`, `ollamaUrl: string`, `ollamaModel: string`, `ollamaAuth: string`, `watsonxModelId: string`, `openAiModel: string`
3. Add helper `prefixed(prefix, name, fallback)` that tries `${prefix}_${name}` first, falls back to the unprefixed value
4. Implement `getLLMConfig(feature: LLMFeature): LLMConfig` using the `prefixed` helper:
   - prefix = `feature.toUpperCase()` (e.g. `"CHAT"`, `"DOCUMENTS"`)
   - resolves `provider`, `ollamaUrl`, `ollamaModel`, `ollamaAuth`, `watsonxModelId`, `openAiModel`
5. Leave all existing const exports in place

**Relevant Context:**
- File: `ui/lib/config.ts`
- `optional(name, fallback)` helper already exists — `prefixed` is a thin extension of the same pattern

**Status:** [ ] pending

---

## Sub-Task 2 — Refactor provider classes to accept config via constructor

**Intent:** Each provider class currently reads module-level `import`ed constants at construction time. Change each constructor to accept an explicit config object so the factory can instantiate two independent instances (one for chat, one for documents) with different settings.

**Expected Outcomes:**
- `OllamaProvider`, `WatsonxProvider`, `OpenAIProvider` each accept an optional config argument in their constructor
- When a config argument is supplied it is used; otherwise the class falls back to the existing module-level imports (backward compatibility for any direct instantiation in tests or future routes)
- No functional change to the provider logic — only constructor signature changes

**Todo List:**
1. In `lib/llm/ollama.ts`: add optional constructor parameter `config?: { baseUrl?: string; model?: string; auth?: string }`, use provided values over the imported constants
2. In `lib/llm/watsonx.ts`: add optional constructor parameter `config?: { modelId?: string }`, use provided value over the imported constant
3. In `lib/llm/openai.ts`: add optional constructor parameter `config?: { model?: string }`, use provided value over the imported constant

**Relevant Context:**
- Files: `ui/lib/llm/ollama.ts`, `ui/lib/llm/watsonx.ts`, `ui/lib/llm/openai.ts`
- Each class already stores config in `private readonly` fields set in the constructor — minimal change needed

**Status:** [ ] pending

---

## Sub-Task 3 — Refactor LLM factory: per-feature instances

**Intent:** Replace the global single-instance cache in `lib/llm/index.ts` with a per-feature cache. `getLLMProvider(feature)` reads the feature's resolved config and instantiates the right provider class with that config.

**Expected Outcomes:**
- `getLLMProvider()` (no argument) continues to work, defaulting to `"documents"` feature, so existing callers are not broken
- `getLLMProvider("chat")` returns a provider instance configured from `CHAT_*` env vars
- `getLLMProvider("documents")` returns a provider instance configured from `DOCUMENTS_*` env vars
- Each feature's instance is cached independently (a `Map<LLMFeature, LLMProvider>`)

**Todo List:**
1. Replace `let _instance` with `const _instances = new Map<LLMFeature, LLMProvider>()`
2. Update function signature: `getLLMProvider(feature: LLMFeature = "documents"): LLMProvider`
3. Call `getLLMConfig(feature)` to get resolved config values
4. Instantiate the correct provider class, passing config values to the constructor
5. Store in `_instances` by feature key and return

**Relevant Context:**
- File: `ui/lib/llm/index.ts`
- `getLLMConfig` and `LLMFeature` type come from Sub-Task 1
- Provider classes with config-accepting constructors come from Sub-Task 2

**Status:** [ ] pending

---

## Sub-Task 4 — Add BFF Chat API Route

**Intent:** Expose a `POST /api/chat` endpoint that accepts a message history array and returns the LLM response using the Chat-specific provider instance. All LLM provider details remain server-side.

**Expected Outcomes:**
- `POST /api/chat` accepts `{ messages: ChatMessage[] }` JSON body
- Calls `getLLMProvider("chat").chat(messages)` on the server
- Returns `{ content: string; model?: string }` on success
- Returns `{ error: string }` with status 400 for bad input, 500 for provider errors

**Todo List:**
1. Create file `ui/app/api/chat/route.ts`
2. Parse `messages` from request body; return 400 if missing or not an array
3. Call `getLLMProvider("chat").chat(messages)` and return JSON response
4. Wrap in try/catch, return 500 with `{ error }` on failure

**Relevant Context:**
- Pattern to follow: `ui/app/api/llm/test/route.ts`
- After Sub-Task 3, `getLLMProvider("chat")` is available
- Types: `ChatMessage` from `ui/lib/llm/types.ts`

**Status:** [ ] pending

---

## Sub-Task 5 — Build the ChatPage Component

**Intent:** Create a `/chat` page with a full-page chat interface. Messages from the user and assistant are displayed as a scrollable conversation thread. A text input at the bottom sends new messages.

**Expected Outcomes:**
- `/chat` route renders the chat UI
- User sees their own messages and the assistant's replies in a threaded view
- Sending a message appends a user bubble immediately, then shows a loading indicator while waiting, then shows the assistant reply
- Input is cleared and disabled while a request is in-flight
- Conversation history accumulates in component state and is sent with each new message so the LLM has context
- Page uses the same layout conventions as other pages

**Todo List:**
1. Create `ui/app/chat/page.tsx` — thin server component that renders the client component
2. Create `ui/components/chat/ChatPage.tsx` — `"use client"` component
3. State: `messages: { role, content }[]`, `input: string`, `loading: boolean`
4. On submit: push user message → call `POST /api/chat` with full history → push assistant reply
5. Auto-scroll the message list to bottom on new message (use `useEffect` + a ref on the list container)
6. Style user bubbles right-aligned, assistant bubbles left-aligned (Tailwind utility classes, consistent with existing colour tokens)
7. Add a loading placeholder bubble (skeleton or spinner) while awaiting response
8. Disable input + send button while `loading === true`
9. Show an inline error message if the API call fails (do not crash the page)

**Relevant Context:**
- Existing shadcn components available: `Button`, `Input`, `ScrollArea`, `Skeleton`, `Badge`
- Tailwind colour tokens in use: `bg-accent`, `text-muted-foreground`, `bg-background`, `border`
- Layout reference: `ui/app/documents/[type]/page.tsx` for page wrapper conventions
- `fetch("/api/chat", { method: "POST", body: JSON.stringify({ messages }) })` from client

**Status:** [ ] pending

---

## Sub-Task 6 — Add Chat to the Sidebar Navigation

**Intent:** Insert a `Chat` nav item between the Documents section and the Tools section in `AppSidebar.tsx`.

**Expected Outcomes:**
- Sidebar order: Overview → Documents → **Chat** → Tools
- Chat item uses a `MessageSquare` icon and links to `/chat`
- Item highlights correctly when `/chat` is the active route
- A `Separator` appears between Chat and Tools

**Todo List:**
1. Open `ui/components/layout/AppSidebar.tsx`
2. Import `MessageSquare` from `lucide-react`
3. After the Documents section's closing `<Separator>` (line 115) and before the Tools section (line 117), add a new `<div>` block with a single `NavItem`: `href="/chat"`, `icon=<MessageSquare>`, `label="Chat"`
4. Add a `Separator` between the Chat block and the Tools section

**Relevant Context:**
- File: `ui/components/layout/AppSidebar.tsx` lines 115–142
- `NavItem` already handles active state via `usePathname()`

**Status:** [ ] pending

---

## Implementation Notes

- Sub-Tasks 1 → 2 → 3 must be completed in order (each builds on the previous)
- Sub-Tasks 4, 5, 6 can be done in any order after Sub-Task 3 is complete
- All new code is TypeScript with the same conventions as existing files
- The `/chat` page is a client-side component (`"use client"`) since it manages interactive state
- The BFF route (`/api/chat`) runs server-side only — LLM providers and API keys are never exposed to the browser
- Shared credentials (API keys, WATSONX_URL, OLLAMA_AUTH, etc.) are intentionally **not** duplicated with per-feature prefixes
- Existing document routes and their `getLLMProvider()` calls continue to work unchanged after the refactor because the default feature is `"documents"` and falls back to the unprefixed env vars
