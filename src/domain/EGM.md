# EGM Contract: src/domain

Pure TypeScript FOOP domain core: branded types, state reducer, hierarchical TOML compiler, Binary Fuse8 / SimHash-64 evidence packer, boundary redaction, and A/A benchmark statistics.

## Interface

- `[index.ts]`: Barrel re-export for `./types.ts`, `./result.ts`, `./reducer.ts`, `./toml_hierarchy.ts`, `./evidence_packer.ts`, `./redaction.ts`, and `./aa_benchmark.ts`.
- `[result.ts:Branded]`, `[result.ts:Result]`, `[result.ts:Ok]`, `[result.ts:Err]`, `[result.ts:DomainErrors]`: Discriminated `Result` monad, `assertNever`, and branded constructors (`ModelId`, `ProfileId`, `TemplateId`, `InstanceId`, `PortNumber`, `FilePath`).
- `[types.ts:CapsuleControlState]`, `[types.ts:DomainCommand]`, `[types.ts:DomainEffect]`: Immutable control-plane state, commands, effects, and built-in presets (`BUILTIN_HARDWARE_PROFILES`, `BUILTIN_MODELS`, `BUILTIN_TEMPLATES`, `DEFAULT_LLAMA_INSTANCES`, `SETTINGS_SCHEMA`).
- `[reducer.ts:transition]`: Pure state transition (`createInitialControlState`, `getSettingsForCategory`, `hitTestMouseRegions`, `buildNextAddInstanceCommand`, `buildNextReplaceInstanceCommand`).
- `[toml_hierarchy.ts:compileHierarchicalTomlBundle]`: 5-layer TOML resolver and renderer (`resolveHierarchicalSettings`, `parseLayeredTomlDocument`, `resolveModelFilePath`, `buildLlamaServerCliArgs`).
- `[evidence_packer.ts:packContextCapsules]`: Deterministic 64-bit SimHash (`computeSimHash64`), Binary Fuse8 fingerprint (`computeFuse8Fingerprint`), `hashToken64`, `hammingDistance64`, and MaxSim chunk scoring.
- `[redaction.ts:redactAcpHandoffEnvelope]`: Deep boundary redaction (`SECRET_DENYLIST`, `CARRIER_RX`, `isDeniedSecretKey`, `redactCarrierText`, `redactBoundaryValue`) with circular-reference safety.
- `[aa_benchmark.ts:evaluateAaPromotionGate]`: A/A contrast and promotion gate (`buildRotatedArmSchedule`, `computeMannWhitneyU`, `computeKaliberaJonesCi95`, `buildBenchReportV1`, `buildEvalReceiptV1`).

## Invariants

- **Zero I/O purity**: No `node:fs`, `node:child_process`, or network imports inside `src/domain/`.
- **Branded domain bounds**: `PortNumber` enforces integer ports in `1024..65535`; `validateBrandedId` rejects empty or malformed identifiers.
- **Non-mutating redaction**: `redactBoundaryValue` and `redactAcpHandoffEnvelope` return redacted copies without mutating caller inputs.
- **Deterministic hashing & packing**: `computeSimHash64` and `computeFuse8Fingerprint` produce identical outputs for identical inputs.

## Side Effects

- None (pure functional domain computations).

## Verification

```sh
node --experimental-strip-types --test test/acp_handoff_redaction.test.ts
npm run typecheck
```
