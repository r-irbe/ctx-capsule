# EGM Contract: src/ports

Hexagonal outbound port interfaces decoupling `src/domain/` from filesystem, process, telemetry, benchmark, and agent-bridge adapters.

## Interface

- `[outbound.ts:TomlConfigRepositoryPort]`: Reads and writes hierarchical TOML configs (`TomlWriteReceipt`, `TemplateSaveReceipt`).
- `[outbound.ts:LlamaFleetProcessPort]`: Starts, stops, and inspects `llama-server` / `ik_llama.cpp` fleet instances (`LlamaProcessReceipt`).
- `[outbound.ts:CapsuleTelemetryPort]` & `[outbound.ts:LiveTelemetryProbePort]`: Appends telemetry entries and probes live GPU/CPU/HTTP metrics.
- `[outbound.ts:AgentSdkBridgePort]`: Syncs agent harness SDK artifacts (`SupportedAgentHarness`, `AgentSdkSyncArtifact`, `AgentSdkSyncReceipt`).
- `[outbound.ts:BenchmarkRunnerPort]` & `[outbound.ts:PtoOptimizationPort]`: Runs A/A benchmark slots (`AaBenchmarkRunRequest`, `AaBenchmarkRunOutput`) and PTO compiler passes.
- `[outbound.ts:EffectInterpreterPort]`: Executes `DomainEffect` batches returning `EffectExecutionReceipt`.

## Invariants

- **Pure interface layer**: Contains TypeScript types and port interfaces only; zero runtime I/O or adapter imports.

## Side Effects

- None (compile-time contracts only).

## Verification

```sh
npm run typecheck
```
