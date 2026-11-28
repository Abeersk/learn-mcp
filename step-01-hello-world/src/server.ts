import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// MCP server identity reported to clients.
const SERVER_NAME = "hello-server";
const SERVER_VERSION = "0.1.0";

// Tools are read-only: they inspect nothing outside their arguments and change nothing.
const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** True if `timeZone` is a valid IANA time zone name (e.g. "Europe/Berlin"). */
function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Per-request factory passed to `createMcpHandler`.
 * Called for EVERY request; builds a brand-new McpServer and registers tools.
 * Nothing request-scoped is kept at module scope.
 */
export function createServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  server.registerTool(
    "greet",
    {
      title: "Greet",
      description:
        "Return a friendly greeting for a person. Use when the user wants to be greeted by name.",
      inputSchema: z.object({
        name: z
          .string()
          .trim()
          .min(1, "name must not be empty")
          .max(100, "name must be at most 100 characters")
          .describe("Name of the person to greet."),
      }),
      outputSchema: z.object({
        greeting: z.string().describe("The full friendly greeting."),
        name: z.string().describe("The name that was greeted."),
      }),
      annotations: READ_ONLY,
    },
    async ({ name }) => {
      const greeting = `Hello, ${name}!`;
      return {
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting, name },
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      title: "Get current time",
      description:
        "Return the current time. Optionally render it in an IANA time zone (e.g. 'America/New_York', 'Europe/Berlin', 'Asia/Karachi'); defaults to UTC.",
      inputSchema: z.object({
        timezone: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional()
          .describe(
            "Optional IANA time zone name, e.g. 'UTC', 'America/New_York'. Defaults to 'UTC'.",
          ),
      }),
      outputSchema: z.object({
        iso8601Utc: z.string().describe("Current time as ISO 8601 in UTC."),
        timezone: z.string().describe("IANA time zone the local time is rendered in."),
        local: z.string().describe("Current time formatted for that time zone."),
        unixMs: z.number().int().describe("Current time in milliseconds since the Unix epoch."),
      }),
      annotations: READ_ONLY,
    },
    async ({ timezone }) => {
      const tz = timezone ?? "UTC";

      if (!isValidTimeZone(tz)) {
        // Clear, recoverable error instead of throwing an opaque exception.
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unknown IANA time zone "${tz}". Use a name like "UTC", "America/New_York" or "Europe/Berlin".`,
            },
          ],
        };
      }

      const now = new Date();
      const local = new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        dateStyle: "full",
        timeStyle: "long",
      }).format(now);
      const structured = {
        iso8601Utc: now.toISOString(),
        timezone: tz,
        local,
        unixMs: now.getTime(),
      };

      return {
        content: [{ type: "text", text: local }],
        structuredContent: structured,
      };
    },
  );

  return server;
}
