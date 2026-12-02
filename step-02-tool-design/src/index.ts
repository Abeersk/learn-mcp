import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server";

// The stateless MCP request handler is created ONCE, at module level.
// Per request it invokes `createServer`, which builds a fresh McpServer;
// nothing about any individual request is stored in module scope.
const handler = createMcpHandler(createServer, { route: "/mcp" });

// Streamable HTTP transport, MCP endpoint at /mcp, no auth.
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
