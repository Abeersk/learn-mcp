import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const MCP_URL = "http://localhost/mcp";

// MCP 2026-07-28: stateless, no initialize handshake, no session id.
interface ToolCallResult {
  jsonrpc: "2.0";
  id: number;
  result?: {
    content: Array<{ type: string; text?: string }>;
    structuredContent?: { greeting?: string; name?: string };
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

/** POST one JSON-RPC tools/call for `greet` against the real Worker; parse SSE-or-JSON. */
async function callGreet(name: string, id: number): Promise<ToolCallResult> {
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
        params: { name: "greet", arguments: { name } },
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

describe("greet under concurrency", () => {
  it("20 concurrent tools/call requests each get their own name", async () => {
    // 20 DIFFERENT names, all in flight at once.
    const names = Array.from({ length: 20 }, (_, i) => `user-${i + 1}`);

    const results = await Promise.all(names.map((name, i) => callGreet(name, i + 1)));

    // No cross-talk: every response carries its OWN id, name and greeting.
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const res = results[i];

      expect(res.error).toBeUndefined();
      expect(res.id).toBe(i + 1); // response matched to its own request
      expect(res.result?.isError ?? false).toBe(false);
      expect(res.result?.structuredContent?.name).toBe(name);
      expect(res.result?.structuredContent?.greeting).toBe(`Hello, ${name}!`);
      expect(res.result?.content?.[0]?.text).toBe(`Hello, ${name}!`);
    }

    // And nothing leaked between concurrent calls.
    const returnedNames = results.map((r) => r.result?.structuredContent?.name);
    expect(returnedNames.sort()).toEqual([...names].sort());
    expect(new Set(returnedNames).size).toBe(names.length);
  });
});
