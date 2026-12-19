# EGM Contract: src/adapters

Hexagonal outbound adapters implementing `src/ports/outbound.ts` for filesystem TOML, `llama-server` fleet processes, clang/lld PTO builds, telemetry, A/A benchmarking, agent SDK sync, and Pi TUI rendering.

## Interface

- `[index.ts]`: Barrel re-exporting all adapter implementations.
- `[effect_interpreter.ts:HexagonalEffectInterpreter]`: Dispatches `DomainEffect` batches to injected `HexagonalEffectInterpreterPorts`.
- `[toml_fs_adapter.ts:FileSystemTomlConfigAdapter]`: Reads and writes hierarchical TOML configs on disk (`toFileIoError`).
- `[llama_process_adapter.ts:LlamaFleetProcessAdapter]`: Manages `llama-server` / `ik_llama.cpp` child processes (`LlamaFleetAdapterOptions`).
- `[pto_adapter.ts:ClangLldPtoOptimizationAdapter]`: Plans and executes `clang`/`lld` PTO trace and build passes (`ClangLldPtoAdapterOptions`).
- `[bench_lab_adapter.ts:BenchLabAdapter]`: Executes rotated A/A benchmark probes (`cleanChildEnv`, `probeHttpLlamaServerSlot`, `readGitProvenance`, `isProtectedPath`).
- `[telemetry_adapter.ts:PiCapsuleTelemetryAdapter]` & `[live_telemetry_adapter.ts:HttpNvidiaSmiTelemetryAdapter]`: Appends hashed telemetry (`CAPSULE_TELEMETRY_SCHEMA`) and probes HTTP/`nvidia-smi`/`/proc/meminfo` (`parsePrometheusMetricValue`, `parseMeminfoMetrics`, `parseNvidiaSmiCsv`, `parseCompletionUsageAndTimings`).
- `[agent_sdk_adapter.ts:MultiAgentSdkBridgeAdapter]`: Syncs harness SDK configs (`AgentSdkAdapterOptions`).
- `[pi_tui_adapter.ts:CapsulePiTuiComponent]` & `[terminal_diagram_generator.ts:createCategoryPiTuiImage]`: Interactive Pi TUI component (`runInteractivePiTuiSession`, `renderCapsuleFrameSnapshot`, `createCategorySettingsListWidget`) and inline terminal PNG/Kitty/iTerm2 diagram renderer (`getCategoryDiagramAsset`, `resolveActiveImageProtocol`).

## Invariants

- **Dry-run by default**: `LlamaFleetProcessAdapter` and `ClangLldPtoOptimizationAdapter` default to `processMode: "dry_run"` (planner-only) unless explicitly switched to `"live"`.
- **Clean child environment**: `BenchLabAdapter` sanitizes subprocess environments via `cleanChildEnv` and respects `isProtectedPath`.

## Side Effects

- `FileSystemTomlConfigAdapter` and `PiCapsuleTelemetryAdapter` write TOML and telemetry files under the workspace.
- In `"live"` mode, `LlamaFleetProcessAdapter` spawns/kills `llama-server` processes and `ClangLldPtoOptimizationAdapter` invokes `clang`/`lld`.

## Verification

```sh
npm run typecheck
```
