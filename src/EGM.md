# EGM Contract: src

Top-level hexagonal runtime wiring, CLI dispatcher, and MCP stdio entrypoint for `@r-irbe/ctx-capsule`.

## Subtree Index

- [src/adapters/EGM.md](./adapters/EGM.md) -- Outbound filesystem, process, PTO, benchmark, telemetry, SDK, and Pi TUI adapters.
- [src/devtools/EGM.md](./devtools/EGM.md) -- Playwright TUI screencast and inline graphics audit harness.
- [src/domain/EGM.md](./domain/EGM.md) -- Pure functional domain types, reducer, TOML hierarchy, evidence packer, redaction, and A/A benchmarks.
- [src/integrations/EGM.md](./integrations/EGM.md) -- Multi-agent bootstrapper and Pi SDK extension.
- [src/mcp/EGM.md](./mcp/EGM.md) -- Stdio JSON-RPC 2.0 MCP server (`5` tools).
- [src/ports/EGM.md](./ports/EGM.md) -- Hexagonal outbound port interfaces.

## Interface

- `[index.ts:CapsuleHexagonalRuntime]` & `[index.ts:createCapsuleHexagonalRuntime]`: Composes domain state/reducer with `HexagonalEffectInterpreter` and outbound adapters (`CapsuleHexagonalRuntimeOptions`).
- `[index.ts:runCapsuleCli]`: Parses CLI arguments (`CapsuleCliOptions`, `CAPSULE_CLI_HELP`) and executes subcommands (`init`, `status`, `tui`, `launch`, `stop`, `preset`, `tune`, `pto`, `export-toml`, `telemetry`, `help`).
- `[cli_entry.ts]`: Invokes `runCapsuleCli` with `process.argv.slice(2)` and `process.cwd()`, setting `process.exitCode`.
- `[mcp_entry.ts]`: Invokes `startStdioMcpServer` using `CTX_CAPSULE_WORKSPACE_ROOT` and `CTX_CAPSULE_MCP_LIVE`.

## Invariants

- **Hexagonal dependency rule**: `src/domain/` and `src/ports/` never import `src/adapters/` or `src/mcp/`; `src/index.ts` is the composition root.
- **Entry guard semantics**: `mcp_entry.ts` defaults to `processMode: "dry_run"` unless `CTX_CAPSULE_MCP_LIVE === "1"`.

## Side Effects

- `runCapsuleCli` delegates file writes, process spawns, and interactive TUI sessions through `CapsuleHexagonalRuntime` and `runAgentBootstrapInit`.

## Verification

```sh
npm run lint:privacy
npm run typecheck
```
