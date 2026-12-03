import { createMcpHandler } from "agents/mcp/server";
import type { ServerNotifier } from "@modelcontextprotocol/server";
import { createServer } from "./server";

// `notify` publishes list-changed notifications on THIS single handler's in-process bus
// to clients with an open subscriptions/listen stream. Filled in once the handler exists;
// callbacks run per request, after construction.
const notifier: { current: ServerNotifier | undefined } = { current: undefined };

// The stateless MCP request handler is created ONCE, at module level.
// Per request it invokes `createServer`, which builds a fresh McpServer;
// nothing about any individual request is stored in module scope.
const handler = createMcpHandler(() => createServer(notifier.current), { route: "/mcp" });

// The handler's notify controls (notifications/resources/list_changed, etc.).
notifier.current = handler.notify;

// Streamable HTTP transport, MCP endpoint at /mcp, no auth.
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
