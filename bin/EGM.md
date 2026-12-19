# EGM Contract: bin

Node.js CLI wrapper shims launching `src/cli_entry.ts` and `src/mcp_entry.ts` with `--experimental-strip-types`.

## Interface

- `[ctx-capsule.mjs]`: Spawns `process.execPath` with `--experimental-strip-types` on `../src/cli_entry.ts`, forwarding `process.argv.slice(2)` and inheriting stdio.
- `[ctx-capsule-mcp.mjs]`: Spawns `process.execPath` with `--experimental-strip-types` on `../src/mcp_entry.ts`, forwarding `process.argv.slice(2)` and inheriting stdio.

## Invariants

- **Node >=22.5.0**: Relies on Node native TypeScript stripping (`--experimental-strip-types`).
- **Exit code propagation**: Exits with `result.status ?? 1` from `spawnSync`.

## Side Effects

- Spawns a synchronous child Node process inheriting stdin/stdout/stderr.

## Verification

```sh
node bin/ctx-capsule.mjs help
```
