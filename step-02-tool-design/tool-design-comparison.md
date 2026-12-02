# Badly designed vs. well-designed tool

Same action, two definitions. The bad one is a **teaching artifact** in `src/badly-designed-note.ts` (`registerBadlyDesignedNote`); it is **not** registered in `createServer()` and ships nothing. The good one is `create_note` in `src/server.ts`.

We pick `create_note` because it's a real write tool; the same contrast applies to any tool.

## Side by side

| Aspect | Bad: `note` (`src/badly-designed-note.ts`) | Good: `create_note` (`src/server.ts`) |
|---|---|---|
| **Name** | `note` — vague; unclear whether it reads/creates/edits/deletes; not verb+noun; collides with the `Note` type. | `create_note` — verb+noun, one clear action, distinct from `list_notes`/`get_note`/`delete_note`. |
| **Title** | none. | `"Create note"`. |
| **Description** | none. The model has nothing to read to decide when to call it. | Clear contract: what it does; when to use it ("save / remember / add / record a note"); what it doesn't do (no overwrite); what it returns (created note + id); constraints (content required, 1–4000); disambiguated from reads/deletes. |
| **Input schema** | `z.object({}).passthrough()` — nothing required; no types; no string limits; unknown keys allowed; no `.describe()`; handler ignores args. | `content`: `z.string().trim().min(1).max(4000)`, required, `.describe(...)`; object with no extra keys; invalid → `isError`, nothing created. |
| **Output** | no `outputSchema`; returns bare `"ok"`. No `structuredContent`. Model can't reference what it made. | `outputSchema` `{ note }`; `structuredContent` + short text `"Created note <id>."`; returns `id`, `content`, `createdAt`, `updatedAt`. |
| **Annotations** | none → host assumes **worst case**; can't safely auto-approve; not a declared write. | `readOnlyHint:false`, `destructiveHint:false`, `idempotentHint:false`, `openWorldHint:false`; separate from reads; `delete_note` is `destructiveHint:true`. |
| **Errors** | silent `"ok"`, no `isError`, no recoverable hint. | recoverable `isError` + next step; schema-invalid rejected; store failure → `isError`, nothing created, nothing thrown. |
| **Side effects** | unclear; can create garbage / empty notes; no limits; no confirmation signal. | non-destructive create; honest; no instruction-injection; no overwriting. |

## Why the good version gets called correctly more often

- **The model never reads code.** It picks a tool only from **name + title + description + schema + annotations**. `note` + no description + loose schema gives it no signal: it may call `note` for reading, creating, or deleting; it can't know required fields, limits, or what it returns. `create_note` + precise contract removes guesswork.
- **Tight schemas prevent bad calls.** With `note`, anything passes — empty content, 1MB bodies, wrong types, extra keys — and a garbage note gets created. With `create_note`, `content` is required, trimmed, 1–4000; invalid calls fail early and clearly; nothing is created. Every constraint is one fewer runtime failure.
- **Structured output + text fallback.** Bad returns `"ok"`; nothing to reference. Good returns `structuredContent` `{ note.id, … }` + short summary, so the model can chain `get_note`/`delete_note`, verify, and a human can read it.
- **Accurate annotations.** Bad leaves hints unset → hosts treat it as potentially destructive, won't auto-approve, can't distinguish read vs write. Good marks reads `readOnlyHint`, `create_note` non-destructive, `delete_note` `destructiveHint`, so hosts (Claude/ChatGPT) auto-approve reads and confirm destructive actions.
- **Recoverable errors.** Bad says `"ok"` even when nothing happened. Good returns `isError` + a clear next step; the model can correct and retry.
- **Less context waste.** A clear, minimal tool costs fewer tokens and reduces wrong-tool calls; one purpose per tool.

See `.claude/skills/build-mcp-server/references/tool-design.md` and `AGENTS.md`. **Annotations are hints, not a security substitute**; still validate + authorize server-side.
