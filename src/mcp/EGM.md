# EGM Contract: src/mcp

Stdio JSON-RPC 2.0 MCP server exposing `ctx-capsule` tools to external agent harnesses.

## Interface

- `[ctx_capsule_mcp_server.ts:CtxCapsuleMcpServer]`: Handles `initialize`, `notifications/initialized`, `tools/list`, and `tools/call` (`JsonRpcRequest`, `JsonRpcResponse`).
- `[ctx_capsule_mcp_server.ts:CTX_CAPSULE_MCP_TOOLS]`: 5 tool definitions (`capsule_status`, `capsule_switch_preset`, `capsule_pack_context`, `capsule_sync_agents`, `capsule_pto_tune`).
- `[ctx_capsule_mcp_server.ts:startStdioMcpServer]`: Attaches the server to `process.stdin` / `process.stdout` with `CtxCapsuleMcpServerOptions` and `resolveCapsuleMcpWorkspaceRoot`.

## Invariants

- **Dry-run by default**: Defaults to `processMode: "dry_run"` unless `CTX_CAPSULE_MCP_LIVE=1` is explicitly set by the caller.
- **Line-delimited JSON-RPC 2.0**: Every request yields a well-formed `JsonRpcResponse` or JSON-RPC error object on stdout without polluting stdout with non-protocol logs.

## Side Effects

- Reads/writes stdio streams; `capsule_sync_agents` and `dry_run: false` tool calls delegate to `CapsuleHexagonalRuntime`.

## Verification

```sh
npm run typecheck
```
