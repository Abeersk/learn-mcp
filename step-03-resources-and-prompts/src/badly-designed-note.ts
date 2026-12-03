import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// ---------------------------------------------------------------------------
// TEACHING ARTIFACT — deliberately BADLY DESIGNED tool, for comparison only.
// NOT registered in createServer(); not called anywhere; not shipped.
//
// Compare with the well-designed `create_note` in src/server.ts.
// Bad on purpose:
//   - vague name "note" (not verb_noun; unclear whether it creates/reads/deletes)
//   - no `title`
//   - no `description` (the model has nothing to read before choosing it)
//   - loose `inputSchema`: no required fields, no string limits, no types
//     enforced, unknown keys allowed (`.passthrough()`); no `.describe()`
//   - no `outputSchema`, no `structuredContent`, no short text summary
//   - no tool `annotations` (readOnlyHint / destructiveHint / ...)
//   - silent success, no recoverable `isError`
// ---------------------------------------------------------------------------
export function registerBadlyDesignedNote(server: McpServer): void {
  server.registerTool(
    "note",
    {
      // no title, no description
      inputSchema: z.object({}).passthrough(),
      // no outputSchema
      // no annotations
    },
    async () => ({ content: [{ type: "text" as const, text: "ok" }] }),
  );
}
