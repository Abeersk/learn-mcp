# Step 03 — NOTES

- **Live `/mcp` URL:** `https://learn-mcp-step-03.abeer-mcp-s1.workers.dev/mcp` (Worker `learn-mcp-step-03`, `https://learn-mcp-step-03.abeer-mcp-s1.workers.dev`; KV `NOTES` `ef818fb24f5844d2bce51489055b6fad`; version `257ec109-f480-4c93-8e99-f4f4a11f342f`). Deployed + smoke-tested; `README.md` unchanged.

## The `summarize_notes` prompt (step-03 requirement)

Implemented in `src/server.ts` via `server.registerPrompt("summarize_notes", …)`.

- **What it is.** One **user-picked canned workflow** (MCP *prompt*): name `summarize_notes`, title "Summarize notes", description "Summarize your saved notes; optional `tag` narrows which notes to include."
- **One optional `tag` argument.** Per MCP, **prompt arguments are string-only** (no numbers/booleans/objects). `argsSchema: z.object({ tag: z.string().trim().min(1).max(64).optional() })`. Omitted → summarize all notes; present → summarize only notes tagged/matching `tag`. No other arguments.
- **Messages tell the model to use the notes tools and resources.** `prompts/get` returns a single `messages[]` item, `role: "user"`, `content.type: "text"`, whose text says:
  - summarize saved notes (only tagged/matching `tag` if given; say so if none match);
  - **use the notes tools (`list_notes`, `get_note`) and read the `note://{id}` resources** for current contents; don't rely on memory;
  - produce a concise, theme-grouped summary; **cite `note://<id>`**; note recency; say if there are no matching notes; **don't invent notes or facts.**
- **No side effects.** The handler only *builds* a message; it doesn't create/delete notes or write KV. No `prompts/list_changed` (single static prompt; `prompts.listChanged: false`).
- **`tag` honesty.** The saved `Note` shape is `{ id, content, createdAt, updatedAt }`; **there is no `tag` field** and `create_note` stores no tags. `tag` is passed through *in the instruction* for the model to match against note content/`#tag`; there is **no server-side tag filtering** in this step. (Would require adding tagging, which step 3 does not.)
- **Verified.** `npm run typecheck` clean; `npm test` 6/6; runtime `prompts/list` shows `summarize_notes` with optional `tag`, `prompts/get` returns the `user` message, with/without `tag`, `tag` interpolated. Same data is reachable three ways (tools, `note://{id}` resources, this prompt). MCP **prompts are not deprecated**; client *support* varies (check MCP Inspector).

## Why MCP prompts are rarely used today

What the sources say (step-03 README; MCP 2026-07-28 spec; `build-mcp-server` skill; repo `AGENTS.md`):

- **Still in the spec, not deprecated.** `prompts` capability, `prompts/list`, `prompts/get`, `listChanged`, user-controlled invocation are all valid. Nothing here says prompts are going away.
- **But "rarely used."** Step 3's README: *"Prompts are still part of the MCP spec, but few servers use them today, and MCP's maintainers say they have mostly fallen out of use."* `AGENTS.md` (2026-07-28): *"Prompts are still in the spec but rarely used, so teach skills (step 10) for reusable procedures and keep prompts to step 3."* The `build-mcp-server` skill lists prompts but routes reusable procedures to **skills over MCP**.

Why the practical drift away (reasoning from those facts, not quoting a source):

1. **User must explicitly pick.** A prompt does nothing until the *person* chooses it from a slash menu / picker. Models don't reach for it; users often don't discover it. Working agent flows favor the model assembling context itself.
2. **Shape is limited.** One canned `messages[]`, **string-only arguments**, no progressive disclosure, no extra files, no orchestration logic, no per-company variation — enough for a tiny template, weak for real "how to do the job well" know-how. (Messages *can* embed `resource_link`/`resource`, but that's still one-shot.)
3. **Client support varies.** Rendering prompts (slash commands, arg filling, where listed) differs across Claude / ChatGPT / MCP Inspector; can't rely on it everywhere.
4. **Reusable procedures moved on.** What people actually wanted from prompts — a repeatable workflow — is now better served by **skills served over MCP** (step 10), which the model loads on demand.

So step 3 keeps `summarize_notes` deliberately **small**; step 10 covers the modern approach.

## Prompt vs. a skill served over MCP (step 10)

Step-10 reference: **Skills over MCP** (`io.modelcontextprotocol/skills`, Beta extension; `skills/list`, `skills/get`, skill files read with `resources/read`, `skill://` resources; client checks/approves before loading; `cacheScope: "private"`; per-company; versioned next to the tools; nothing for the user to install). Prompt is still in step 3's minimal form.

### Who picks it

- **`summarize_notes` (prompt):** **the user.** Explicitly selected (slash command / menu); user supplies `tag`. The model isn't required to invoke it. *(Server authors the content; user controls when it runs.)*
- **Skill (step 10):** **the model.** After **one client approval** (client checks the skill; may ask the user; re-approves when content changes), the model **decides when it applies and loads it** for the task. Not re-picked per use; not a manual user trigger. Server authors/serves it (and can serve shared + per-company variants; user didn't install it separately).

### When it loads

- **Prompt:** only **when the user invokes it**; injected as a `messages[]` into the conversation at that moment; nothing sits in context otherwise.
- **Skill:** **progressive disclosure** — short metadata (name/description) up front; **full instructions (+ optional files) loaded only when needed**; loaded **on demand when the task matches**, not always occupying context; can orchestrate several tools and longer procedures; version changes can trigger re-approval. Keeps context small and behavior consistent.

### Why it works better across clients

Caveat first: nothing is magic — **client support varies and Skills over MCP is rolling out** (Beta; check the client-support matrix; Claude vs ChatGPT differ; some clients won't show prompts *or* skills; MCP Inspector is the fallback). With that caveat:

- **Standardized payload + delivery.** Skill = packaged know-how delivered over **standard MCP** (`skills/list`/`skills/get` + `resources/read` on `skill://` resources), vs. a per-client prompt rendering (slash naming, string-only arg filling, what's shown) that differs per app.
- **No reliance on each client's prompt UI.** User needn't pick a slash command; the model uses the skill when relevant, once approved.
- **Not installed separately.** Skill lives on the server next to the tools; **update server → update skill**; every connected client gets the same playbook; nothing for users to sync.
- **Richer than one message.** Instructions + optional files + multi-tool orchestration + conditional steps vs. one canned `user` message.
- **Versioned + cache-correct.** Skill versions; approval re-checked on change; per-company content served with `cacheScope: "private"` so no shared cache leaks across companies (later steps).
- **Context-friendly.** Progressive disclosure avoids bloating every prompt/model context.

### Bottom line

- **Prompt** = user-picked, single canned message template, string-only args, no side effects, spec-fine but **rarely used**; keep it minimal (`summarize_notes`).
- **Skill (step 10)** = server-served reusable *procedure*, **model loads on demand** after client approval, **progressive disclosure**, richer + versioned + per-company, **better across clients** (subject to rolling-out support). Reusable "how to do X well" belongs in a skill, not a prompt.

## Tool, resource, or prompt? (review of the whole server)

**Review scope.** Everything in `src/server.ts` + `src/index.ts`, plus `src/badly-designed-note.ts`, `wrangler.jsonc`, `package.json`. Facts below are read from the code; "suggestions" are clearly marked.

**The rule being applied** (MCP 2026-07-28; `build-mcp-server` `resources-and-prompts.md`; this step's README):

- **Tool = model-controlled.** The model discovers (`tools/list`) and invokes (`tools/call`); it picks arguments; **may have side effects**; host *should* keep a human in the loop (deny/confirm), especially destructive. Tool results may even embed resources. **Use for actions + model-driven parameterized fetch.**
- **Resource = application/host-controlled (read-only).** Data at a stable **URI**; host decides what to attach; user can pick; `resources/list` / `resources/templates/list` / `resources/read`; no side effects. **Use for browsable context.** A read-only tool is a portable fallback, not a replacement.
- **Prompt = user-controlled.** Server-authored canned message template; **user explicitly selects**; string-only args; **no side effects**; returns `messages[]`. **Use for a repeatable workflow a person triggers.** (Prompts aren't deprecated, just rarely used; reusable procedures → skills, step 10.)
- **Not a primitive:** capabilities, notifications (`list_changed`), subscriptions, infrastructure.

### Per-feature classification

| # | Feature (as built) | Kind | Why this kind, not the others |
| --- | --- | --- | --- |
| 1 | `list_notes` | **Tool** (read-only) | Model-called; it picks `order`/`limit`/`cursor`; returns a computed page + `nextCursor`; `readOnlyHint`. Same underlying data as `resources/list`, but a **model-controlled, paginated, parameterized** read and a portable fallback. No side effects, so not excluded on safety grounds, but it's model-driven, not host-attached. |
| 2 | `get_note` | **Tool** (read-only) | Model-called by exact `id`; `readOnlyHint`. Same note text as `note://{id}` reading, but **model picks when/what** vs host/user attaching. Not a mutation. |
| 3 | `create_note` | **Tool** (write, not destructive) | **Side effect** (`kv.put`); model-invoked; `readOnlyHint:false`, `destructiveHint:false`, `idempotentHint:false`; human-in-loop. **Cannot be a resource** (resources are read-only) **or a prompt** (prompts have no side effects). Emits `notifications/resources/list_changed`. |
| 4 | `delete_note` | **Tool** (write, destructive) | **Side effect** (`kv.delete`); `destructiveHint:true`, host should confirm; recoverable `isError`. **Cannot be a resource or prompt.** Emits `notifications/resources/list_changed`. |
| 5 | `note://{id}` resource **template** (`ResourceTemplate`, `note://{id}`, `list`, read callback) | **Resource template** | One RFC 6570 registration covers every note; `list` feeds `resources/list`; read-only; `mimeType: text/plain`. Not a tool (not called; no model-chosen params; no side effects); not a prompt. |
| 6 | per-note **`note://<id>` resources** | **Resource** (read-only) | Stable URI per note; **host/user attaches**; `resources/read` returns `contents[0].text = note.content`, `text/plain`, `uri` echoed; `-32602` if missing, never empty `contents`; listed stable-ordered by `listNoteResources`. Read-only data → resource; mutation stays tools. |
| 7 | `summarize_notes` | **Prompt** | **User-picked canned workflow**; single `user` text message; **no side effects**; **optional string-only `tag`**; message *points the model at* `list_notes`/`get_note` + `note://{id}` resources. Not a tool (not model-invoked, returns messages not data); not a resource (not read-only data at a URI). |
| 8 | `notifications/resources/list_changed` on `create_note` + `delete_note` (success only) | **Notification** (not a primitive) | Advisory push tied to the **resource list**; `resources.listChanged: true`; emitted via `handler.notify.resourcesChanged()`; only to clients with an **open `subscriptions/listen` stream (`resourcesListChanged`) on this handler**; safe no-op otherwise; list/read always reflect current KV. |
| 9 | `resources.listChanged`, `prompts.listChanged:false`, `tools` (auto `listChanged`), `resources.subscribe` not enabled | **Capabilities** (not primitives) | Declare what the server will emit; no per-resource `subscribe`/`notifications/resources/updated`, no `prompts/list_changed` (prompt is static). |
| 10 | `registerBadlyDesignedNote` in `src/badly-designed-note.ts` (`note`, no title/description/schema/annotations/output, `.passthrough()`, silent ok) | **Not exposed** — **would-be tool**, teaching artifact | **NOT registered in `createServer()`**, not called, not shipped. Shown only to contrast with well-designed `create_note`. **Nothing to move**; don't wire it up. |
| 11 | Workers KV `NOTES` (`note:<id>`, `noteKey`, `readAllNotes`, `notesKv`, `NOTE_KEY_PREFIX`) | **Not an MCP feature** | Backing store; source of truth; `env.NOTES`. |
| 12 | `Note`, `NOTE_OUTPUT`, `NOTE_ID`, `ORDER`, `MAX_*`, `noteUri`, `noteTitle`, `extractNoteId`, `listNoteResources`, `summarizeNotesMessage`, `toolError`, `READ_ONLY`/`CREATE_NOTE`/`DELETE_NOTE`, `NOTE_URI_*`, `NOTE_MIME_TYPE`, `NOTE_RESOURCE_NAME`, `SUMMARIZE_NOTES_PROMPT`, `SERVER_NAME/VERSION` | **Not MCP features** | Helpers / schemas / config / annotations. |
| 13 | `createServer`, `createMcpHandler`, `/mcp`, `handler`, `notify`/`notifier`, `ServerNotifier`, `env` | **Not MCP primitives** | Transport + wiring; stateless per-request `McpServer`; handler-level notification controls. |
| 14 | `wrangler.jsonc`, `package.json`, `tsconfig.json`, `vitest.config.ts`, `worker-configuration.d.ts`, KV binding, `compatibility_date`, `learn-mcp-step-03`, `/mcp` route | **Not MCP features** | Build / deploy / infra. |

### Bottom line

- **Nothing is in the wrong primitive.** Tools = side effects + model-driven; read-only tools correctly coexist with read-only resources; resource = read-only context at a URI; prompt = user-picked canned message with no side effects.
- **Tools ↔ resource overlap is intentional.** `list_notes`/`get_note` and `resources/list` + `note://{id}` read the same KV data; bootcamp says *same data reachable all three ways*; keep tools as a portable fallback. (Only `create_note`/`delete_note` are uniquely tools.)
- **No prompt↔tool confusion.** `summarize_notes` instructs the model to *use* tools/resources; it doesn't do the work itself.

### Suggestions — what should move?

**Verdict: nothing strictly has to move; nothing is misclassified.** Optional improvements, clearly separated from facts:

1. **`summarize_notes` (prompt) → a skill served over MCP in step 10.** Reusable procedure; bootcamp + MCP maintainers say reusable procedures belong in **skills**, not prompts; model loads on demand; progressive disclosure; better across clients. **Step 3 intentionally keeps it a minimal prompt; not broken.** Keep both if you like (prompt now, skill later).
2. **Consider dropping `get_note` / `list_notes` *only* if every target client reliably surfaces resources.** Currently `resources/read` + `resources/list` already expose the same data read-only. **Recommended: keep them** (model-controlled + works everywhere; tool-as-fallback). 
3. **`tag` argument needs data-model support to filter server-side.** `Note` has no `tag`. Suggest (not required for step 3): add `tag(s)` to `Note` + `create_note`, or define `#tag` convention; then `summarize_notes` could still just instruct, or `resources/list` could filter. **Not a wrong primitive — just missing data.** Don't invent tag data in the prompt.
4. **No `subscribe`/`notifications/resources/updated` needed.** `list_changed` suffices; per-resource live updates would be an *added* notification on the same **resource**, not a move. 
5. **`prompts.listChanged` not needed** (one static prompt). 
6. **`badly-designed-note.ts` isn't shipped.** Keep unregistered, or move it out of `src/` to a `docs/`-style example — it's already "not a feature". 

## References

- This step's README (step-03-resources-and-prompts); MCP 2026-07-28 **Prompts** + **Resources** + **Tools**.
- `.claude/skills/build-mcp-server/references/resources-and-prompts.md`.
- Step 10 `step-10-skills-over-mcp/README.md`; [MCP Skills over MCP](https://modelcontextprotocol.io/extensions/skills/overview); client matrix.
- `AGENTS.md` (2026-07-28: prompts still in spec, rarely used; skills for reusable procedures; `NOTES.md` for learner notes).
