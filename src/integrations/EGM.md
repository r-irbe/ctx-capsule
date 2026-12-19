# EGM Contract: src/integrations

Agent harness bootstrapper (`init`) and native Pi SDK extension integration.

## Interface

- `[agent_bootstrap.ts:runAgentBootstrapInit]`: Generates bootstrap configs for `ALL_BOOTSTRAP_AGENTS` (`pi`, `claude`, `antigravity`, `opencode`, `codex`, `copilot`, `weftd`), parsing `--agents` via `[agent_bootstrap.ts:parseBootstrapAgentsList]` and returning `BootstrapInitReceipt`.
- `[pi_sdk_extension.ts:registerCapsulePiExtension]` & `[pi_sdk_extension.ts:createCapsulePiExtension]`: Native Pi extension controller (`CapsulePiExtensionController`, `CAPSULE_PI_SUBCOMMANDS`, `formatStatusBarLine`, `buildCapsuleRequestHeaders`, `buildCapsuleRequestDefaults`).

## Invariants

- **Explicit harness allowlist**: `parseBootstrapAgentsList` accepts only `ALL_BOOTSTRAP_AGENTS` (`BootstrapAgentId`).
- **Extension isolation**: `pi_sdk_extension.ts` communicates with the control plane via `CapsulePiHostApi` without bypassing domain validation.

## Side Effects

- `runAgentBootstrapInit` writes agent configuration files and MCP server entries under `BootstrapInitOptions.targetDir`.

## Verification

```sh
npm run typecheck
```
