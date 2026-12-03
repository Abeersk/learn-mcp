import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const MCP_URL = "http://localhost/mcp";

// MCP 2026-07-28: stateless, no initialize handshake, no session id.
interface ToolCallResult {
  jsonrpc: "2.0";
  id: number;
  result?: {
    content: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

/** POST one JSON-RPC tools/call against the real Worker; parse SSE-or-JSON. */
async function callTool(name: string, args: Record<string, unknown>, id: number): Promise<ToolCallResult> {
  const res = await SELF.fetch(
    new Request(MCP_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        host: "localhost", // stateless MCP handler requires a Host header
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
  );

  const body = await res.text();
  expect(res.status, body).toBe(200);

  // Streamable HTTP may answer as SSE `event: message\ndata: {...}` or plain JSON.
  const dataLine = body.split(/\r?\n/).find((line) => line.startsWith("data:"));
  const payload = dataLine ? dataLine.slice("data:".length).trim() : body;
  return JSON.parse(payload) as ToolCallResult;
}

describe("notes toolset backed by Workers KV", () => {
  it("create -> list -> get -> delete round-trip", async () => {
    // create_note
    const created = await callTool("create_note", { content: "called Ali at Karachi Foods" }, 1);
    expect(created.result?.isError ?? false).toBe(false);
    const note = created.result?.structuredContent?.note as { id: string; content: string };
    expect(note.content).toBe("called Ali at Karachi Foods");
    expect(note.id).toBeTruthy();

    // list_notes includes it
    const listed = await callTool("list_notes", {}, 2);
    const notes = (listed.result?.structuredContent?.notes as Array<{ id: string }>) ?? [];
    expect(notes.some((n) => n.id === note.id)).toBe(true);

    // get_note by id
    const got = await callTool("get_note", { id: note.id }, 3);
    expect(got.result?.isError ?? false).toBe(false);
    expect((got.result?.structuredContent?.note as { content: string }).content).toBe(
      "called Ali at Karachi Foods",
    );

    // delete_note
    const deleted = await callTool("delete_note", { id: note.id }, 4);
    expect(deleted.result?.isError ?? false).toBe(false);
    expect(deleted.result?.structuredContent?.deleted).toBe(true);

    // get_note now returns a recoverable error
    const missing = await callTool("get_note", { id: note.id }, 5);
    expect(missing.result?.isError).toBe(true);
  });

  it("delete_note on a missing id returns a recoverable error", async () => {
    const res = await callTool("delete_note", { id: "does-not-exist" }, 6);
    expect(res.result?.isError).toBe(true);
  });

  it("create_note rejects empty content via schema validation", async () => {
    const res = await callTool("create_note", { content: "" }, 7);
    // Either an MCP error or a tool error; must not create a note.
    expect(res.error !== undefined || res.result?.isError === true).toBe(true);
  });

  it("invalid input returns a recoverable tool error, not a thrown crash", async () => {
    // schema violations: wrong type, empty id, missing required field, out-of-range limit, bad enum
    const cases: Array<{ name: string; args: Record<string, unknown> }> = [
      { name: "get_note", args: { id: 123 } }, // id must be a string
      { name: "get_note", args: { id: "" } }, // id must not be empty
      { name: "get_note", args: {} }, // missing required id
      { name: "create_note", args: { content: 42 } }, // content must be a string
      { name: "create_note", args: { content: "x".repeat(4001) } }, // content too long
      { name: "delete_note", args: { id: "" } }, // id must not be empty
      { name: "list_notes", args: { limit: 0 } }, // limit out of range
      { name: "list_notes", args: { limit: 1.5 } }, // limit must be integer
      { name: "list_notes", args: { order: "bogus" } }, // invalid enum
    ];

    for (let i = 0; i < cases.length; i++) {
      const res = await callTool(cases[i].name, cases[i].args, 100 + i);
      expect(res.result?.isError === true || res.error !== undefined).toBe(true);
      // recoverable: not a transport-level crash; HTTP still 200 from callTool
    }
  });

  it("list_notes rejects an invalid cursor with a recoverable error", async () => {
    const res = await callTool("list_notes", { cursor: "not-a-number" }, 200);
    expect(res.result?.isError).toBe(true);
  });

  it("get_note on a missing id returns a recoverable error", async () => {
    const res = await callTool("get_note", { id: "no-such-note" }, 201);
    expect(res.result?.isError).toBe(true);
  });
});
