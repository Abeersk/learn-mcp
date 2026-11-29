# Step 01 — Hello World: notes

**Live `/mcp` URL:** _(fill in after `npm run deploy`, e.g. `https://learn-mcp-step-01.<your-account>.workers.dev/mcp`; not deployed in this session.)_

Minimal **no-auth** remote MCP server: TypeScript on Cloudflare Workers, **Streamable HTTP at `/mcp`**, **MCP SDK v2** (`@modelcontextprotocol/server`) + Cloudflare **`createMcpHandler`** from `agents/mcp/server`. Handler created **once at module scope**; per request the **factory builds a fresh `McpServer`** and registers tools; **no request state in module scope**. Tools: **`greet(name)`** (required), **`get_time(timezone?)`** (optional IANA zone, default UTC); both read-only, Zod-validated, text + `structuredContent` + `outputSchema`. `README.md` is bootcamp-owned and unchanged.

## Prerequisites

Node 18+ (Node 26 used), npm, a Cloudflare account. `wrangler`/`vitest` are pinned devDependencies. On Windows use `npm.cmd` / `npx.cmd` where `npm`/`npx` are shadowed.

## Run locally

```bash
npm install
npm run dev          # wrangler dev → http://localhost:8787 ; MCP at http://localhost:8787/mcp
# MCP Inspector UI: npx @modelcontextprotocol/inspector → http://localhost:6274 ; Streamable HTTP ; URL http://localhost:8787/mcp
# CLI: npx @modelcontextprotocol/inspector --cli http://localhost:8787/mcp --method tools/list
```

## Test

```bash
npm run typecheck    # wrangler types && tsc  (TypeScript 7, noEmit; Wrangler bundles with esbuild; rerun `wrangler types` after editing wrangler.jsonc)
npm test             # vitest run ; @cloudflare/vitest-plugin (Workers pool, Miniflare) ; 20 concurrent `greet` calls, one name each
```

Dependencies pinned exactly. Note: `@cloudflare/vitest-pool-workers` was **renamed `@cloudflare/vitest-plugin`**; `vitest@4.1.x`. Deprecated `McpAgent` not used.

## Deploy

```bash
npx wrangler login   # OAuth in browser; your own Cloudflare account; verify `npx wrangler whoami`
npm run deploy       # wrangler deploy → PUBLIC URL; no auth; only on explicit request
```

Worker `learn-mcp-step-01`, `compatibility_date` `2026-11-28`, **no `nodejs_compat`**, no secrets/vars/bindings. URL: **`https://learn-mcp-step-01.<YOUR-ACCOUNT-SUBDOMAIN>.workers.dev/mcp`**.

## No secrets

No authentication; nothing in `.dev.vars`; `.dev.vars`/`.env*` gitignored; keep no secrets in code.
