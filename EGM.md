# EGM Contract: @r-irbe/ctx-capsule

Root agent-executable contract for `r-irbe/ctx-capsule`, a pure TypeScript hexagonal control plane, 5-layer hierarchical TOML compiler, `llama.cpp` fleet manager, Pi SDK extension, and stdio MCP server for Binary Fuse8 and SimHash-64 context capsules.

## Subtree Index

- [bin/EGM.md](./bin/EGM.md) -- Node.js CLI wrapper shims (`ctx-capsule`, `ctx-capsule-mcp`).
- [scripts/EGM.md](./scripts/EGM.md) -- Sparse submodule lifecycle wrapper for `vendor/lifecycle-guard`.
- [src/EGM.md](./src/EGM.md) -- Composition root (`CapsuleHexagonalRuntime`, `runCapsuleCli`, `cli_entry.ts`, `mcp_entry.ts`).
- [src/adapters/EGM.md](./src/adapters/EGM.md) -- Outbound filesystem, process, PTO, benchmark, telemetry, SDK, and Pi TUI adapters.
- [src/devtools/EGM.md](./src/devtools/EGM.md) -- Playwright TUI screencast and inline graphics audit harness.
- [src/domain/EGM.md](./src/domain/EGM.md) -- Pure domain types, reducer, TOML hierarchy, evidence packer, redaction, and A/A benchmarks.
- [src/integrations/EGM.md](./src/integrations/EGM.md) -- Multi-agent bootstrapper (`init`) and Pi SDK extension.
- [src/mcp/EGM.md](./src/mcp/EGM.md) -- Stdio JSON-RPC 2.0 MCP server (`5` tools).
- [src/ports/EGM.md](./src/ports/EGM.md) -- Hexagonal outbound port interfaces.

## Interface

### CLI Binaries ([package.json](package.json))

- `ctx-capsule` (`bin/ctx-capsule.mjs` -> `src/cli_entry.ts` -> `runCapsuleCli` in [src/index.ts](src/index.ts)):
  - Subcommands: `init`, `status`, `tui`, `launch`, `stop`, `preset`, `tune`, `pto`, `export-toml`, `telemetry`, `help`.
  - `init` flags: `--target <dir>` (`-C`), `--agents <list>`, `--preset <id>` (`--template`), `--model <id>` (`--switch-model`), `--port <1024..65535>`.
  - Runtime flags: `--render-once`, `--print-frame`, `--export-toml`, `--switch-model`, `--model`, `--template`, `--port`, `--save-template`, `--add-instance`, `--replace-instance`, `--pto-trace`, `--pto-optimize`, `--sync-sdks`, `--tab`, `--live`, `--dry-run`.
- `ctx-capsule-mcp` (`bin/ctx-capsule-mcp.mjs` -> `src/mcp_entry.ts` -> [src/mcp/ctx_capsule_mcp_server.ts](src/mcp/ctx_capsule_mcp_server.ts)):
  - Stdio JSON-RPC 2.0 MCP server (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`) exposing 5 tools: `capsule_status`, `capsule_switch_preset`, `capsule_pack_context`, `capsule_sync_agents`, `capsule_pto_tune`.
  - Env: `CTX_CAPSULE_MCP_LIVE=1` enables live process/PTO adapters (default `dry_run`); `CTX_CAPSULE_WORKSPACE_ROOT` overrides `process.cwd()`.

### Library Exports ([package.json](package.json))

- `.` (`src/index.ts`), `./pi-extension` (`src/integrations/pi_sdk_extension.ts`), `./mcp` (`src/mcp/ctx_capsule_mcp_server.ts`), `./domain` (`src/domain/index.ts`), `./adapters` (`src/adapters/index.ts`).

## Invariants

- **Dry-run by default**: `ctx-capsule-mcp` and `LlamaFleetProcessAdapter` / `ClangLldPtoOptimizationAdapter` default to `processMode: "dry_run"` (planner-only, no child process spawn) unless `--live`, `launch`, `stop`, or `CTX_CAPSULE_MCP_LIVE=1` is set.
- **Deterministic context packing**: `capsule_pack_context` (`src/domain/evidence_packer.ts`) computes deterministic 64-bit SimHash + Binary Fuse8 fingerprint deduplication and MaxSim token-overlap scoring.
- **Branded domain validation**: Port numbers (`1024..65535`) and model/template identifiers are validated via `Branded` constructors (`src/domain/result.ts`).
- **Public privacy wall**: `test/privacy_audit.test.ts` enforces zero developer paths or internal identifiers across all git-tracked files and archives.
- **Node engine**: Requires Node.js `>=22.5.0`.

## Side Effects

- `ctx-capsule init`: writes agent bootstrap configs for selected harnesses (`pi`, `claude`, `antigravity`, `opencode`, `codex`, `copilot`, `weftd`) under `--target`.
- `ctx-capsule launch` / `stop` / `--live`: spawns or stops `llama-server` / `ik_llama.cpp` processes and runs `clang`/`lld` PTO builds.
- `ctx-capsule export-toml`: writes resolved hierarchical TOML configuration files.

## Verification

- Full test suite: `npm test` (`node --experimental-strip-types --test test/*.test.ts`; requires `@earendil-works/pi-telemetry` and `@earendil-works/pi-tui` installed for `aa_bench.test.ts` and `ctx_capsule.test.ts`)
- Privacy wall audit (zero external deps): `npm run lint:privacy`
- Typecheck: `npm run typecheck`
- Contract validation: `npm run test:contracts`
