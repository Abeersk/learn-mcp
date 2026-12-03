import {
  McpServer,
  ResourceNotFoundError,
  ResourceTemplate,
  type ListResourcesResult,
  type ServerNotifier,
  type Variables,
} from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

// MCP server identity reported to clients.
const SERVER_NAME = "notes-server";
const SERVER_VERSION = "0.1.0";

// Notes are stored in a Workers KV namespace bound as NOTES.
// Keys are `note:<id>`; values are JSON-encoded Note objects.
const NOTE_KEY_PREFIX = "note:";

// Hints for hosts: which tools have side effects (drives auto-approve / confirmation UI).
const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const CREATE_NOTE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const DELETE_NOTE = {
  readOnlyHint: false,
  destructiveHint: true, // permanently removes data; host should confirm
  idempotentHint: false,
  openWorldHint: false,
} as const;

// Maximum note body length, in characters.
const MAX_CONTENT_LENGTH = 4000;
// Maximum note id length, in characters. Ids are generated UUIDs (36 chars).
const MAX_ID_LENGTH = 64;
// Maximum optional `tag` argument length on the summarize_notes prompt, in characters.
const MAX_TAG_LENGTH = 64;
// Maximum pagination cursor length, in characters.
const MAX_CURSOR_LENGTH = 512;

/** A stored note. */
interface Note {
  id: string;
  content: string;
  /** ISO 8601 UTC timestamp. */
  createdAt: string;
  /** ISO 8601 UTC timestamp; updated on every change. */
  updatedAt: string;
}

const NOTE_OUTPUT = z.object({
  id: z.string().describe("Stable note id; pass to get_note / delete_note."),
  content: z.string().describe("The note body."),
  createdAt: z.string().describe("ISO 8601 UTC creation time."),
  updatedAt: z.string().describe("ISO 8601 UTC last-update time."),
});

/** Note id input shared by get_note and delete_note. */
const NOTE_ID = z
  .string()
  .trim()
  .min(1, "id must not be empty")
  .max(MAX_ID_LENGTH, `id must be at most ${MAX_ID_LENGTH} characters`)
  .describe("Exact note id returned by list_notes or create_note. Do not invent ids.");

/** Order of results. */
const ORDER = z.enum(["newest", "oldest"]);

/** KV key for a note id. */
function noteKey(id: string): string {
  return NOTE_KEY_PREFIX + id;
}

// ---- Resources: each note as a read-only resource at note://<id> ----------

// Custom URI scheme for note resources (RFC 3986); the `note://{id}` template covers every note.
const NOTE_URI_SCHEME = "note";
const NOTE_URI_TEMPLATE = `${NOTE_URI_SCHEME}://{id}`;
// Resource content type: the note's plain text.
const NOTE_MIME_TYPE = "text/plain";
// Registration name shown to clients; one template serves every note.
const NOTE_RESOURCE_NAME = "note";
// The one prompt this server offers.
const SUMMARIZE_NOTES_PROMPT = "summarize_notes";

/** Resource URI for a note id. */
function noteUri(id: string): string {
  return `${NOTE_URI_SCHEME}://${id}`;
}

/** Short human-readable title from a note's first line. */
function noteTitle(note: Note): string {
  const firstLine = note.content.split(/\r?\n/, 1)[0].trim();
  if (firstLine === "") return `Note ${note.id}`;
  return firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
}

/**
 * Validate a `note://<id>` URI and return the note id.
 * Rejects wrong scheme, empty/over-long ids, path traversal, extra path/query/fragment,
 * and any embedded userinfo/port. Template variables are checked against the parsed URI.
 */
function extractNoteId(uri: URL, variables?: Variables): string {
  const bad = (why: string): never => {
    throw new ResourceNotFoundError(uri.href, `Invalid note resource URI: ${why}. Expected note://<id>.`);
  };

  if (uri.protocol !== `${NOTE_URI_SCHEME}:`) bad("scheme must be 'note'");
  if (uri.username !== "" || uri.password !== "" || uri.port !== "") bad("no userinfo or port allowed");
  if (uri.search !== "" || uri.hash !== "") bad("no query or fragment allowed");

  // note://<id> : id is the host; no extra path segments allowed.
  if (uri.pathname !== "" && uri.pathname !== "/") bad("no extra path segments allowed");

  const fromTemplate = variables?.id;
  const raw = (typeof fromTemplate === "string" ? fromTemplate : uri.hostname).trim();
  if (raw === "") bad("missing note id");
  if (raw.length > MAX_ID_LENGTH) bad(`note id must be at most ${MAX_ID_LENGTH} characters`);
  if (raw === "." || raw === "..") bad("invalid note id");
  if (raw.includes("/") || raw.includes("\\") || raw.includes("..")) bad("invalid note id");
  if (/\s/.test(raw)) bad("note id must not contain whitespace");

  // The template variable and the parsed URI must agree on the id.
  if (typeof fromTemplate === "string" && uri.hostname !== fromTemplate) bad("id mismatch");

  return raw;
}

/** The `list` callback for the note template: every note in KV as a resource, stable order. */
async function listNoteResources(): Promise<ListResourcesResult> {
  const kv = notesKv();
  const all = await readAllNotes(kv);
  // Stable deterministic order: newest first, tie-break by id.
  const sorted = [...all].sort((a, b) => {
    const byCreated = b.createdAt.localeCompare(a.createdAt);
    return byCreated !== 0 ? byCreated : a.id.localeCompare(b.id);
  });

  return {
    resources: sorted.map((note) => ({
      uri: noteUri(note.id),
      name: note.id,
      title: noteTitle(note),
      description: `Saved note; created ${note.createdAt}; last updated ${note.updatedAt}.`,
      mimeType: NOTE_MIME_TYPE,
      annotations: { lastModified: note.updatedAt, audience: ["user", "assistant"] },
    })),
  };
}

/** Build the user message for the summarize_notes prompt. */
function summarizeNotesMessage(tag: string | null | undefined): string {
  // Treat an absent tag, `null`, or an empty/whitespace-only string as "no filter" (all notes).
  const t = (tag ?? "").trim();
  const scope =
    t === ""
      ? "Summarize my saved notes."
      : `Summarize my saved notes tagged/matching "${t}". Only include notes that carry that tag or mention it; if none match, say so.`;
  return (
    `${scope}\n\n` +
    "Use the notes tools (list_notes, get_note) and read the note://{id} resources to get the current note contents; do not rely on memory.\n" +
    "Produce a concise summary grouped by theme. Cite the note id as note://<id> for each point, note recency, and say clearly if there are no matching notes.\n" +
    "Do not invent notes or facts that are not in the notes."
  );
}

/** Read every note from KV (keys are paginated internally by KV). */
async function readAllNotes(kv: KVNamespace): Promise<Note[]> {
  const keys: string[] = [];
  let cursor: string | undefined;

  // KV `list` is paginated; loop until `list_complete`.
  do {
    const page = await kv.list({ prefix: NOTE_KEY_PREFIX, cursor });
    keys.push(...page.keys.map((k) => k.name));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor !== undefined);

  const values = await Promise.all(keys.map((key) => kv.get<Note>(key, "json")));
  return values.filter((note): note is Note => note !== null);
}

/** The Workers KV namespace bound as NOTES. */
function notesKv(): KVNamespace {
  return env.NOTES;
}

/**
 * Build a recoverable tool error result (NOT a thrown exception).
 * `isError: true` tells the model the call failed and includes what to do next;
 * no `structuredContent` is returned on error, and output validation is skipped.
 */
function toolError(text: string): { isError: true; content: Array<{ type: "text"; text: string }> } {
  return { isError: true, content: [{ type: "text", text }] };
}

/**
 * Per-request factory passed to `createMcpHandler`.
 * Called for EVERY request; builds a brand-new McpServer and registers tools.
 * Nothing request-scoped is kept at module scope.
 */
export function createServer(notify?: ServerNotifier): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      capabilities: {
        // We emit notifications/resources/list_changed when notes are created or deleted.
        resources: { listChanged: true },
        // One static prompt; no prompts/list_changed will be emitted.
        prompts: { listChanged: false },
      },
    },
  );

  // ---- list_notes (read-only) -------------------------------------------
  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "List saved notes. Returns id, content, createdAt and updatedAt for each note. " +
        "Use when the user wants to recall, review or show saved notes, or to find a note's id. " +
        "To read one note in full use get_note; to save a new note use create_note; to remove a note use delete_note. " +
        "Sort with `order`, page with `limit` + `cursor`.",
      inputSchema: z.object({
        order: ORDER.default("newest").describe(
          "Sort order: 'newest' (most recently created first) or 'oldest'. Defaults to 'newest'.",
        ),
        limit: z
          .number()
          .int("limit must be an integer")
          .min(1, "limit must be at least 1")
          .max(100, "limit must be at most 100")
          .default(20)
          .describe("Maximum notes to return, 1-100. Defaults to 20."),
        cursor: z
          .string()
          .trim()
          .min(1, "cursor must not be empty")
          .max(MAX_CURSOR_LENGTH, `cursor must be at most ${MAX_CURSOR_LENGTH} characters`)
          .optional()
          .describe(
            "Opaque pagination cursor from a previous call's nextCursor. Omit to start at the beginning.",
          ),
      }),
      outputSchema: z.object({
        notes: z.array(NOTE_OUTPUT).describe("The page of notes."),
        nextCursor: z
          .string()
          .nullable()
          .describe("Cursor to pass as `cursor` for the next page, or null when no more results."),
      }),
      annotations: READ_ONLY,
    },
    async ({ order, limit, cursor }) => {
      // Validate pagination input first (semantic check beyond the schema).
      let start = 0;
      if (cursor !== undefined) {
        const parsed = Number(cursor);
        if (!Number.isInteger(parsed) || parsed < 0 || String(parsed) !== cursor) {
          return toolError(
            `Invalid cursor "${cursor}". Pass nextCursor from a previous list_notes call, or omit cursor to start at the beginning.`,
          );
        }
        start = parsed;
      }

      const kv = notesKv();

      // Read from KV; a store failure is a recoverable tool error, not a thrown crash.
      let all: Note[];
      try {
        all = await readAllNotes(kv);
      } catch {
        return toolError("Could not read notes from the store. Try list_notes again.");
      }

      // Sort chronologically by creation time. ISO-8601 UTC strings sort lexicographically.
      const sorted = [...all].sort((a, b) =>
        order === "newest" ? b.createdAt.localeCompare(a.createdAt) : a.createdAt.localeCompare(b.createdAt),
      );

      // In-memory pagination: `cursor` is the stringified index to start from.
      const page = sorted.slice(start, start + limit);
      const end = start + page.length;
      const nextCursor = end < sorted.length ? String(end) : null;
      const structured = { notes: page, nextCursor };
      const summaryText =
        page.length === 0
          ? "No notes found."
          : `${page.length} note(s)${nextCursor ? `; more available with cursor=${nextCursor}` : ""}.`;

      return {
        // Keep the original count text FIRST (backward compatible), and append
        // serialized JSON as an additional text fallback for clients/models that
        // read `content` but not `structuredContent`. `structuredContent` and
        // `outputSchema` are unchanged. Note bodies are untrusted data.
        content: [
          { type: "text", text: summaryText },
          { type: "text", text: JSON.stringify(structured) },
        ],
        structuredContent: structured,
      };
    },
  );

  // ---- get_note (read-only) ---------------------------------------------
  server.registerTool(
    "get_note",
    {
      title: "Get note",
      description:
        "Fetch a single saved note by its exact id. Use when you already have a note id from list_notes or create_note " +
        "and need its full content. Not for listing notes (use list_notes). Returns a clear error if no note has that id.",
      inputSchema: z.object({ id: NOTE_ID }),
      outputSchema: z.object({ note: NOTE_OUTPUT }),
      annotations: READ_ONLY,
    },
    async ({ id }) => {
      const kv = notesKv();

      let note: Note | null;
      try {
        note = await kv.get<Note>(noteKey(id), "json");
      } catch {
        return toolError(`Could not read note "${id}" from the store. Try get_note again.`);
      }

      if (note === null) {
        // Recoverable: tell the model how to find a valid id.
        return toolError(`Note "${id}" not found. Use list_notes to find valid note ids.`);
      }

      return {
        // Short human-readable summary; full data is in structuredContent.
        content: [{ type: "text", text: `Note ${note.id} retrieved.` }],
        structuredContent: { note },
      };
    },
  );

  // ---- create_note (write, not destructive) -----------------------------
  server.registerTool(
    "create_note",
    {
      title: "Create note",
      description:
        "Create a new saved note with the given content. Use when the user asks to save, remember, add or record a note. " +
        "Does not overwrite anything. Returns the created note including its generated id. Content is required, 1-4000 characters.",
      inputSchema: z.object({
        content: z
          .string()
          .trim()
          .min(1, "content must not be empty")
          .max(MAX_CONTENT_LENGTH, `content must be at most ${MAX_CONTENT_LENGTH} characters`)
          .describe("The note body to save. Required, 1-4000 characters."),
      }),
      outputSchema: z.object({ note: NOTE_OUTPUT }),
      annotations: CREATE_NOTE,
    },
    async ({ content }) => {
      const kv = notesKv();
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const note: Note = { id, content, createdAt: now, updatedAt: now };

      try {
        await kv.put(noteKey(id), JSON.stringify(note));
      } catch {
        // Store failure: nothing was created; recoverable.
        return toolError("Could not save the note; nothing was created. Try create_note again.");
      }

      // The resource list changed; notify clients with an open subscriptions/listen stream on this handler.
      notify?.resourcesChanged();

      return {
        content: [{ type: "text", text: `Created note ${id}.` }],
        structuredContent: { note },
      };
    },
  );

  // ---- delete_note (write, destructive) ---------------------------------
  server.registerTool(
    "delete_note",
    {
      title: "Delete note",
      description:
        "Permanently delete a saved note by its exact id. Destructive: use only when the user explicitly asks to remove a note. " +
        "Returns a clear error if no note has that id. Not for editing a note.",
      inputSchema: z.object({ id: NOTE_ID }),
      outputSchema: z.object({
        deleted: z.boolean().describe("True when a note was deleted."),
        id: z.string().describe("The id that was passed in."),
      }),
      annotations: DELETE_NOTE,
    },
    async ({ id }) => {
      const kv = notesKv();
      const key = noteKey(id);

      let existing: Note | null;
      try {
        existing = await kv.get<Note>(key, "json");
      } catch {
        return toolError(`Could not check note "${id}" in the store; nothing deleted. Try delete_note again.`);
      }

      if (existing === null) {
        // Recoverable: nothing to delete; guide the model to a valid id.
        return toolError(`Note "${id}" not found; nothing deleted. Use list_notes to find valid note ids.`);
      }

      try {
        await kv.delete(key);
      } catch {
        // Deletion failed; the note may still exist. Recoverable.
        return toolError(`Could not delete note "${id}"; it may still exist. Verify with get_note, then try delete_note again.`);
      }

      // The resource list changed; notify clients with an open subscriptions/listen stream on this handler.
      notify?.resourcesChanged();

      return {
        content: [{ type: "text", text: `Deleted note ${id}.` }],
        structuredContent: { deleted: true, id },
      };
    },
  );

  // ---- note://{id} resource template: each note as a read-only resource --
  server.registerResource(
    NOTE_RESOURCE_NAME,
    new ResourceTemplate(NOTE_URI_TEMPLATE, {
      // `list` is required; it feeds resources/list. `undefined` would list nothing.
      list: async () => listNoteResources(),
    }),
    {
      title: "Note",
      description:
        "A saved note. Read-only; returns the note's text. `note://{id}` where `id` is the note id from list_notes.",
      mimeType: NOTE_MIME_TYPE,
    },
    async (uri, variables) => {
      const id = extractNoteId(uri, variables);
      const kv = notesKv();

      // KV read failure is an internal error (-32603); a missing note is not-found (-32602), never empty contents.
      const note = await kv.get<Note>(noteKey(id), "json");
      if (note === null) {
        throw new ResourceNotFoundError(uri.href, `Note "${id}" not found. Use list_notes or resources/list to find valid note ids.`);
      }

      // Spec: read-only contents; `uri` echoes the request; `mimeType` text/plain; `text` is the note body.
      return { contents: [{ uri: uri.href, mimeType: NOTE_MIME_TYPE, text: note.content }] };
    },
  );

  // ---- summarize_notes prompt (user-picked canned workflow; no side effects)
  server.registerPrompt(
    SUMMARIZE_NOTES_PROMPT,
    {
      title: "Summarize notes",
      description: "Summarize your saved notes; optional `tag` narrows which notes to include.",
      argsSchema: z.object({
        // MCP prompt arguments are string-only; optional.
        // NOTE: `Note` has no `tag` field. `tag` is passed through in the instruction for the model to match
        // against note content; there is no server-side tag filtering in this step.
        tag: z
          .string()
          .trim()
          // Tolerate clients that send `tag: null`, `tag: ""`, whitespace, or omit it for an optional arg;
          // `summarizeNotesMessage` treats all of those as "no filter". MCP args are still string-only otherwise.
          // No `.min(1)`: an empty optional field must not make `prompts/get` fail (e.g. "Failed to attach prompt").
          .max(MAX_TAG_LENGTH, `tag must be at most ${MAX_TAG_LENGTH} characters`)
          .nullable()
          .optional()
          .describe("Optional tag/keyword; only summarize notes matching it. String only. Omit, null, or empty = all notes."),
      }),
    },
    ({ tag }) => ({
      // A single user message that tells the model to use the notes tools and note:// resources.
      messages: [{ role: "user", content: { type: "text", text: summarizeNotesMessage(tag) } }],
    }),
  );

  return server;
}
