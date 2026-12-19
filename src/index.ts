/**
 * Pure TypeScript FOOP Hexagonal `ctx-capsule` Control Plane, TUI,
 * 5-Layer Hierarchical TOML Builder, In-Place `llama.cpp` Fleet Manager,
 * Live Hardware/Server Telemetry Probe, Native Pi SDK Extension, Universal MCP Server,
 * and Standardized Multi-Agent Bootstrap CLI.
 */

export * from "./domain/result.ts";
export * from "./domain/types.ts";
export * from "./domain/aa_benchmark.ts";
export * from "./domain/toml_hierarchy.ts";
export * from "./domain/reducer.ts";
export * from "./domain/evidence_packer.ts";
export * from "./ports/outbound.ts";
export * from "./adapters/toml_fs_adapter.ts";
export * from "./adapters/llama_process_adapter.ts";
export * from "./adapters/telemetry_adapter.ts";
export * from "./adapters/live_telemetry_adapter.ts";
export * from "./adapters/agent_sdk_adapter.ts";
export * from "./adapters/bench_lab_adapter.ts";
export * from "./adapters/pto_adapter.ts";
export * from "./adapters/effect_interpreter.ts";
export * from "./adapters/terminal_diagram_generator.ts";
export * from "./adapters/pi_tui_adapter.ts";
export * from "./devtools/tui_playwright_harness.ts";
export * from "./integrations/pi_sdk_extension.ts";
export * from "./integrations/agent_bootstrap.ts";
export * from "./mcp/ctx_capsule_mcp_server.ts";

import * as path from "node:path";
import { MultiAgentSdkBridgeAdapter } from "./adapters/agent_sdk_adapter.ts";
import { HexagonalEffectInterpreter } from "./adapters/effect_interpreter.ts";
import { HttpNvidiaSmiTelemetryAdapter } from "./adapters/live_telemetry_adapter.ts";
import { LlamaFleetProcessAdapter } from "./adapters/llama_process_adapter.ts";
import {
  CapsulePiTuiComponent,
  renderCapsuleFrameSnapshot,
  runInteractivePiTuiSession,
} from "./adapters/pi_tui_adapter.ts";
import { ClangLldPtoOptimizationAdapter } from "./adapters/pto_adapter.ts";
import { PiCapsuleTelemetryAdapter } from "./adapters/telemetry_adapter.ts";
import { FileSystemTomlConfigAdapter } from "./adapters/toml_fs_adapter.ts";
import type { BenchRegime } from "./domain/aa_benchmark.ts";
import {
  buildNextAddInstanceCommand,
  buildNextReplaceInstanceCommand,
  createInitialControlState,
} from "./domain/reducer.ts";
import { Branded, DomainErrors } from "./domain/result.ts";
import {
  type CapsuleControlState,
  type LlamaEngineFlavor,
  type PtoMode,
  SETTINGS_SCHEMA,
} from "./domain/types.ts";
import {
  parseBootstrapAgentsList,
  runAgentBootstrapInit,
} from "./integrations/agent_bootstrap.ts";
import { runComprehensiveTuiScreencastAndAudit } from "./devtools/tui_playwright_harness.ts";

import type { BenchmarkRunnerPort } from "./ports/outbound.ts";

export interface CapsuleHexagonalRuntimeOptions {
  readonly workspaceRoot?: string;
  readonly hierarchyRootDir?: string;
  readonly unifiedModelsTomlPath?: string;
  readonly telemetryJsonlPath?: string | null;
  readonly sdkOutputDir?: string | null;
  readonly processMode?: "dry_run" | "live";
  readonly benchRunner?: BenchmarkRunnerPort;
  readonly artifactOutputDir?: string | null;
  readonly requirePmu?: boolean;
  readonly defaultReps?: number;
  readonly defaultRegime?: BenchRegime;
  readonly maxColdPrefillSeconds?: number;
  readonly serverUrlByArm?: Readonly<Record<string, string>>;
  readonly emitBenchRecordsToStdout?: boolean;
}

export interface CapsuleHexagonalRuntime {
  readonly initialState: CapsuleControlState;
  readonly tomlRepo: FileSystemTomlConfigAdapter;
  readonly llamaFleet: LlamaFleetProcessAdapter;
  readonly telemetry: PiCapsuleTelemetryAdapter;
  readonly liveTelemetry: HttpNvidiaSmiTelemetryAdapter;
  readonly agentSdks: MultiAgentSdkBridgeAdapter;
  readonly ptoAdapter: ClangLldPtoOptimizationAdapter;
  readonly interpreter: HexagonalEffectInterpreter;
  readonly createTuiComponent: (overrideInitialState?: CapsuleControlState) => CapsulePiTuiComponent;
}

export function createCapsuleHexagonalRuntime(
  options?: CapsuleHexagonalRuntimeOptions,
): CapsuleHexagonalRuntime {
  const initialState = createInitialControlState({
    hierarchyRootDir: options?.hierarchyRootDir,
    unifiedModelsTomlPath: options?.unifiedModelsTomlPath,
  });

  const tomlRepo = new FileSystemTomlConfigAdapter({
    workspaceRoot: options?.workspaceRoot,
  });

  const llamaFleet = new LlamaFleetProcessAdapter({
    mode: options?.processMode ?? "dry_run",
    workspaceRoot: options?.workspaceRoot,
  });

  const telemetry = new PiCapsuleTelemetryAdapter({
    jsonlFilePath: options?.telemetryJsonlPath ?? null,
  });

  const liveTelemetry = new HttpNvidiaSmiTelemetryAdapter();

  const agentSdks = new MultiAgentSdkBridgeAdapter({
    outputDir: options?.sdkOutputDir ?? null,
  });

  const ptoAdapter = new ClangLldPtoOptimizationAdapter({
    mode: options?.processMode ?? "dry_run",
    workspaceRoot: options?.workspaceRoot,
    benchRunner: options?.benchRunner,
    artifactOutputDir: options?.artifactOutputDir,
    requirePmu: options?.requirePmu,
    defaultReps: options?.defaultReps,
    defaultRegime: options?.defaultRegime,
    maxColdPrefillSeconds: options?.maxColdPrefillSeconds,
    serverUrlByArm: options?.serverUrlByArm,
    emitBenchRecordsToStdout: options?.emitBenchRecordsToStdout,
  });

  const interpreter = new HexagonalEffectInterpreter({
    tomlRepo,
    llamaFleet,
    telemetry,
    agentSdks,
    ptoAdapter,
  });

  return Object.freeze({
    initialState,
    tomlRepo,
    llamaFleet,
    telemetry,
    liveTelemetry,
    agentSdks,
    ptoAdapter,
    interpreter,
    createTuiComponent: (overrideInitialState?: CapsuleControlState) =>
      new CapsulePiTuiComponent({
        initialState: overrideInitialState ?? initialState,
        interpreter,
        telemetry,
      }),
  });
}

export interface CapsuleCliOptions {
  readonly argv: readonly string[];
  readonly workspaceRoot?: string;
  readonly stdout?: (line: string) => void;
  readonly processMode?: "dry_run" | "live";
  readonly benchRunner?: BenchmarkRunnerPort;
  readonly artifactOutputDir?: string | null;
}

export const CAPSULE_CLI_HELP = [
  "ctx-capsule control plane commands:",
  "  ctx-capsule [status]               probe live llama-server + GPU/RAM telemetry and render status frame",
  "  ctx-capsule init [options]         scaffold .ctx-capsule/ & wire coding agents (--agents pi,claude,antigravity,opencode,codex,copilot,weftd)",
  "  ctx-capsule tui                    launch interactive fullscreen @earendil-works/pi-tui control plane",
  "  ctx-capsule launch [modelId]       launch active llama-server instance with compiled CLI flags",
  "  ctx-capsule stop [instanceId]      stop a running llama-server instance",
  "  ctx-capsule preset <templateId>    apply a preset template (e.g. ds41-1017-np1-512k-max-speed) & export TOML",
  "  ctx-capsule tune <key=val> [...]   set one or more runtime parameters (e.g. thinking_effort=high_analytical)",
  "  ctx-capsule pto [mode]             run Clang-21 IRPGO + ThinLTO + Machine Split & hot-swap to ik_llama_pto_lto",
  "  ctx-capsule export-toml            compile & write 5-layer hierarchical TOML + sync agent SDKs",
  "  ctx-capsule screencast [out.cast]  run Playwright-for-TUI DevTools audit & record asciinema v2 .cast + HTML player",
  "  ctx-capsule telemetry              probe live /health, /slots, /metrics, nvidia-smi, and /proc/meminfo",
  "  ctx-capsule help                   print this command reference",
].join("\n");

/**
 * Pure CLI & Interactive TUI entrypoint supporting subcommands (`init`, `status`, `tui`,
 * `launch`, `stop`, `preset`, `tune`, `pto`, `export-toml`, `telemetry`, `help`)
 * and flags (`--render-once`, `--print-frame`, `--export-toml`, `--switch-model`, `--model`,
 * `--template`, `--port`, `--save-template`, `--add-instance`, `--replace-instance`,
 * `--pto-trace`, `--pto-optimize`, `--sync-sdks`, `--tab`, `--live`, `--dry-run`).
 */
export async function runCapsuleCli(options: CapsuleCliOptions): Promise<number> {
  const args = [...options.argv];
  const out = options.stdout ?? ((line: string) => process.stdout.write(`${line}\n`));
  const workspaceRoot = options.workspaceRoot ?? process.cwd();

  if (args[0] === "init") {
    let targetDir = workspaceRoot;
    let rawAgents: string | undefined;
    let presetId: string | undefined;
    let modelId: string | undefined;
    let port: number | undefined;

    for (let i = 1; i < args.length; i++) {
      const a = args[i];
      if (a === "--target" || a === "-C") {
        if (i + 1 >= args.length) {
          out(`ERROR: Missing value for ${a}`);
          return 1;
        }
        targetDir = args[++i];
      } else if (a === "--agents") {
        if (i + 1 >= args.length) {
          out("ERROR: Missing value for --agents");
          return 1;
        }
        rawAgents = args[++i];
      } else if (a === "--preset" || a === "--template") {
        if (i + 1 >= args.length) {
          out(`ERROR: Missing value for ${a}`);
          return 1;
        }
        presetId = args[++i];
      } else if (a === "--model" || a === "--switch-model") {
        if (i + 1 >= args.length) {
          out(`ERROR: Missing value for ${a}`);
          return 1;
        }
        modelId = args[++i];
      } else if (a === "--port") {
        if (i + 1 >= args.length) {
          out("ERROR: Missing value for --port (expected integer 1024..65535)");
          return 1;
        }
        const rawPort = args[++i];
        const portCheck = Branded.portNumber(Number(rawPort));
        if (portCheck.isErr()) {
          out(`ERROR: ${DomainErrors.format(portCheck.error)}`);
          return 1;
        }
        port = portCheck.value;
      }
    }

    const agents = parseBootstrapAgentsList(rawAgents);
    const initRes = await runAgentBootstrapInit({
      targetDir,
      agents,
      presetId,
      modelId,
      port,
    });
    if (initRes.isErr()) {
      out(`ERROR: ${DomainErrors.format(initRes.error)}`);
      return 1;
    }
    out(JSON.stringify(initRes.value, null, 2));
    return 0;
  }

  const explicitLive = args.includes("--live") || args[0] === "launch" || args[0] === "stop";
  const explicitDryRun = args.includes("--dry-run");
  const mode: "dry_run" | "live" =
    options.processMode ?? (explicitDryRun ? "dry_run" : explicitLive ? "live" : "dry_run");
  const requirePmuFlag = args.includes("--require-pmu");
  const emitBenchRecordFlag = args.includes("--bench-record");
  let cliReps: number | undefined;
  let cliRegime: BenchRegime | undefined;
  let cliMaxColdPrefillSeconds: number | undefined;
  let cliBaselineBinaryPath: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--reps") {
      if (i + 1 >= args.length) {
        out("ERROR: Missing value for --reps (expected positive integer)");
        return 1;
      }
      const rawReps = args[++i];
      const parsed = Number(rawReps);
      if (!Number.isInteger(parsed) || parsed < 3) {
        out(`ERROR: Invalid --reps value '${rawReps}' (expected integer >= 3)`);
        return 1;
      }
      cliReps = parsed;
    } else if (args[i] === "--regime") {
      if (i + 1 >= args.length) {
        out("ERROR: Missing value for --regime (expected 'stochastic_wall_r5' or 'deterministic_pmu_r3')");
        return 1;
      }
      const rawRegime = args[++i];
      if (rawRegime !== "stochastic_wall_r5" && rawRegime !== "deterministic_pmu_r3") {
        out(
          `ERROR: Invalid --regime value '${rawRegime}' (expected 'stochastic_wall_r5' or 'deterministic_pmu_r3')`,
        );
        return 1;
      }
      cliRegime = rawRegime;
    } else if (args[i] === "--max-cold-prefill-s") {
      if (i + 1 >= args.length) {
        out("ERROR: Missing value for --max-cold-prefill-s (expected positive finite number)");
        return 1;
      }
      const rawMaxColdPrefill = args[++i];
      const parsed = Number(rawMaxColdPrefill);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        out(
          `ERROR: Invalid --max-cold-prefill-s value '${rawMaxColdPrefill}' (expected positive finite number)`,
        );
        return 1;
      }
      cliMaxColdPrefillSeconds = parsed;
    } else if (args[i] === "--baseline-binary") {
      if (i + 1 >= args.length) {
        out("ERROR: Missing value for --baseline-binary");
        return 1;
      }
      const rawBin = args[++i];
      if (rawBin.trim().length === 0) {
        out("ERROR: Invalid empty value for --baseline-binary");
        return 1;
      }
      cliBaselineBinaryPath = rawBin;
    }
  }

  const hierarchyRootDir = Branded.unsafeFilePath("scripts/configs/hierarchy");
  const runtime = createCapsuleHexagonalRuntime({
    workspaceRoot,
    hierarchyRootDir,
    unifiedModelsTomlPath: "scripts/configs/models.toml",
    telemetryJsonlPath: path.join(workspaceRoot, ".pi/harness-bridge/ctx-capsule-telemetry.jsonl"),
    sdkOutputDir: "tools/ctx-capsule/exports/sdks",
    processMode: mode,
    benchRunner: options.benchRunner,
    artifactOutputDir: options.artifactOutputDir,
    requirePmu: requirePmuFlag,
    defaultReps: cliReps,
    defaultRegime: cliRegime,
    maxColdPrefillSeconds: cliMaxColdPrefillSeconds,
    emitBenchRecordsToStdout: false,
  });

  // Load any saved templates from disk before creating the TUI component
  let hydratedInitialState = runtime.initialState;
  const savedTemplatesRes = await runtime.tomlRepo.loadSavedTemplates(hierarchyRootDir);
  if (savedTemplatesRes.isOk() && savedTemplatesRes.value.length > 0) {
    const existingIds = new Set(hydratedInitialState.templates.map((t) => t.id));
    const mergedTemplates = [
      ...hydratedInitialState.templates,
      ...savedTemplatesRes.value.filter((t) => !existingIds.has(t.id)),
    ];
    hydratedInitialState = Object.freeze({
      ...hydratedInitialState,
      templates: Object.freeze(mergedTemplates),
    });
  }

  const component = runtime.createTuiComponent(hydratedInitialState);
  let renderOnce = false;
  let forceInteractiveTui = false;
  let nonInteractiveActionTaken = false;
  let probeTelemetryBeforeRender = false;
  let hadCommandError = false;

  const VALID_PTO_MODES: readonly PtoMode[] = [
    "irpgo_thinlto_split",
    "cs_irpgo_2stage",
    "continuous_live_server",
    "off",
  ];
  const VALID_ENGINE_FLAVORS: readonly LlamaEngineFlavor[] = [
    "ik_llama_pto_lto",
    "ik_llama_opt",
    "ik_llama_rust_ffi",
    "ik_llama_vanilla",
    "upstream_llama_cpp",
  ];

  const isErrorBanner = (banner: string): boolean =>
    banner.startsWith("ADAPTER ERROR:") ||
    banner.startsWith("ERROR:") ||
    banner.startsWith("ERROR ");

  const dispatchCliCommand = async (
    cmd: Parameters<typeof component.dispatchCommandAsync>[0],
  ): Promise<boolean> => {
    await component.dispatchCommandAsync(cmd);
    const banner = component.getState().statusBanner;
    if (isErrorBanner(banner)) {
      hadCommandError = true;
      if (banner.startsWith("ERROR:") || banner.startsWith("ADAPTER ERROR:")) {
        out(banner);
      } else if (banner.startsWith("ERROR ")) {
        out(`ERROR: ${banner.slice("ERROR ".length)}`);
      } else {
        out(`ERROR: ${banner}`);
      }
      return false;
    }
    return true;
  };

  const emitNewBenchRecords = (prevReceiptsCount: number): void => {
    if (!emitBenchRecordFlag) {
      return;
    }
    const receipts = runtime.ptoAdapter.getReceiptsHistory();
    if (receipts.length > prevReceiptsCount) {
      const latest = receipts[receipts.length - 1];
      for (const line of latest?.benchRecordJsonlLines ?? []) {
        out(line);
      }
    }
  };

  const probeAndIngestLive = async (): Promise<void> => {
    const st = component.getState();
    const activeInst =
      st.instances.find((inst) => inst.id === st.activeInstanceId) ?? st.instances[0];
    const probeRes = await runtime.liveTelemetry.probeSystemTelemetry(
      activeInst.host,
      activeInst.port,
      activeInst.pid,
    );
    if (probeRes.isOk()) {
      await component.dispatchCommandAsync({
        _tag: "IngestLiveTelemetry",
        telemetry: probeRes.value,
      });
    }
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (
      arg === "--live" ||
      arg === "--dry-run" ||
      arg === "--require-pmu" ||
      arg === "--bench-record"
    ) {
      continue;
    } else if (
      (arg === "--reps" ||
        arg === "--regime" ||
        arg === "--max-cold-prefill-s" ||
        arg === "--baseline-binary") &&
      args[i + 1]
    ) {
      i++;
      continue;
    } else if (arg === "help" || arg === "--help" || arg === "-h") {
      out(CAPSULE_CLI_HELP);
      return 0;
    } else if (arg === "status") {
      probeTelemetryBeforeRender = true;
      renderOnce = true;
      nonInteractiveActionTaken = true;
    } else if (arg === "tui") {
      forceInteractiveTui = true;
    } else if (arg === "telemetry") {
      await probeAndIngestLive();
      const sys = component.getState().systemTelemetry;
      out(JSON.stringify(sys, null, 2));
      return 0;
    } else if (arg === "launch") {
      const maybeModel = args[i + 1];
      let switchOk = true;
      if (maybeModel && !maybeModel.startsWith("-")) {
        i++;
        const modelCheck = Branded.modelId(maybeModel);
        if (modelCheck.isErr()) {
          out(`ERROR: ${DomainErrors.format(modelCheck.error)}`);
          return 1;
        }
        switchOk = await dispatchCliCommand({
          _tag: "SwitchActiveModel",
          modelId: modelCheck.value,
        });
      }
      if (switchOk) {
        await dispatchCliCommand({ _tag: "LaunchActiveInstance" });
        probeTelemetryBeforeRender = true;
      }
      renderOnce = true;
      nonInteractiveActionTaken = true;
    } else if (arg === "stop") {
      const maybeInst = args[i + 1];
      const st = component.getState();
      let targetId = st.activeInstanceId;
      if (maybeInst && !maybeInst.startsWith("-")) {
        const instCheck = Branded.instanceId(args[++i]);
        if (instCheck.isErr()) {
          out(`ERROR: ${DomainErrors.format(instCheck.error)}`);
          return 1;
        }
        targetId = instCheck.value;
      }
      await dispatchCliCommand({
        _tag: "StopLlamaInstance",
        instanceId: targetId,
      });
      renderOnce = true;
      nonInteractiveActionTaken = true;
    } else if (arg === "preset" || arg === "--template" || arg === "--preset") {
      if (i + 1 >= args.length) {
        out(`ERROR: Missing value for ${arg}`);
        return 1;
      }
      const tmplCheck = Branded.templateId(args[++i]);
      if (tmplCheck.isErr()) {
        out(`ERROR: ${DomainErrors.format(tmplCheck.error)}`);
        return 1;
      }
      const applied = await dispatchCliCommand({
        _tag: "ApplyTemplate",
        templateId: tmplCheck.value,
      });
      if (arg === "preset" && applied) {
        await dispatchCliCommand({ _tag: "SyncAllAgentSdks" });
      }
      renderOnce = true;
      nonInteractiveActionTaken = true;
    } else if (arg === "tune") {
      let tuneOk = true;
      while (i + 1 < args.length && !args[i + 1].startsWith("-")) {
        const kv = args[++i];
        const eqIdx = kv.indexOf("=");
        if (eqIdx <= 0) {
          out(`ERROR: Invalid tune assignment '${kv}' (expected key=value)`);
          return 1;
        }
        const k = kv.slice(0, eqIdx).trim();
        const v = kv.slice(eqIdx + 1).trim();
        const schemaIdx = SETTINGS_SCHEMA.findIndex((s) => s.key === k);
        if (schemaIdx < 0) {
          out(`ERROR: Unknown setting key '${k}' in tune`);
          return 1;
        }
        const opt = SETTINGS_SCHEMA[schemaIdx];
        await dispatchCliCommand({
          _tag: "SelectCategory",
          category: opt.category,
        });
        const catSettings = SETTINGS_SCHEMA.filter((s) => s.category === opt.category);
        const rowIdx = catSettings.findIndex((s) => s.key === k);
        if (rowIdx >= 0) {
          await dispatchCliCommand({
            _tag: "SelectRowIndex",
            rowIndex: rowIdx,
          });
          const setOk = await dispatchCliCommand({
            _tag: "SetSettingValue",
            key: k,
            value: v,
          });
          if (!setOk) {
            tuneOk = false;
            break;
          }
        }
      }
      if (tuneOk) {
        await dispatchCliCommand({ _tag: "ExportHierarchicalToml" });
        await dispatchCliCommand({ _tag: "SyncAllAgentSdks" });
      }
      renderOnce = true;
      nonInteractiveActionTaken = true;
    } else if (arg === "pto") {
      const maybeMode = args[i + 1];
      let ptoMode: PtoMode | undefined;
      if (maybeMode && !maybeMode.startsWith("-")) {
        i++;
        if (!VALID_PTO_MODES.includes(maybeMode as PtoMode)) {
          out(
            `ERROR: Invalid PTO mode '${maybeMode}' (expected one of: ${VALID_PTO_MODES.join(", ")})`,
          );
          return 1;
        }
        ptoMode = maybeMode as PtoMode;
      }
      const prevReceiptsCount = runtime.ptoAdapter.getReceiptsHistory().length;
      await dispatchCliCommand({
        _tag: "TriggerPtoTraceAndOptimize",
        mode: ptoMode,
        executionMode: mode,
        requirePmu: requirePmuFlag,
        reps: cliReps,
        regime: cliRegime,
        maxColdPrefillSeconds: cliMaxColdPrefillSeconds,
        ...(cliBaselineBinaryPath
          ? { baselineBinaryPath: Branded.unsafeFilePath(cliBaselineBinaryPath) }
          : {}),
      });
      emitNewBenchRecords(prevReceiptsCount);
      renderOnce = true;
      nonInteractiveActionTaken = true;
    } else if (arg === "export-toml" || arg === "export") {
      const exported = await dispatchCliCommand({ _tag: "ExportHierarchicalToml" });
      if (exported) {
        await dispatchCliCommand({ _tag: "SyncAllAgentSdks" });
      }
      renderOnce = true;
      nonInteractiveActionTaken = true;
    } else if (arg === "--render-once" || arg === "--print-frame") {
      renderOnce = true;
      nonInteractiveActionTaken = true;
    } else if (arg === "--tab") {
      if (i + 1 >= args.length) {
        out("ERROR: Missing value for --tab (expected integer 1..7)");
        return 1;
      }
      const rawTab = args[++i];
      const parsedTab = Number(rawTab);
      if (!Number.isInteger(parsedTab) || parsedTab < 1 || parsedTab > 7) {
        out(`ERROR: Invalid --tab value '${rawTab}' (expected integer 1..7)`);
        return 1;
      }
      const tabIdx = parsedTab - 1;
      const categories = [
        "models_templates",
        "llama_fleet",
        "evidence_capsules",
        "kv_paging",
        "speculative",
        "hardware_numa",
        "sampling_sdks",
      ] as const;
      await dispatchCliCommand({
        _tag: "SelectCategory",
        category: categories[tabIdx],
      });
    } else if (arg === "--switch-model" || arg === "--model") {
      if (i + 1 >= args.length) {
        out(`ERROR: Missing value for ${arg}`);
        return 1;
      }
      const modelCheck = Branded.modelId(args[++i]);
      if (modelCheck.isErr()) {
        out(`ERROR: ${DomainErrors.format(modelCheck.error)}`);
        return 1;
      }
      await dispatchCliCommand({
        _tag: "SwitchActiveModel",
        modelId: modelCheck.value,
      });
      nonInteractiveActionTaken = true;
    } else if (arg === "--port") {
      if (i + 1 >= args.length) {
        out("ERROR: Missing value for --port (expected integer 1024..65535)");
        return 1;
      }
      const portStr = args[++i].trim();
      const portCheck = /^\d+$/.test(portStr)
        ? Branded.portNumber(Number(portStr))
        : Branded.portNumber(Number.NaN);
      if (portCheck.isErr()) {
        out(`ERROR: ${DomainErrors.format(portCheck.error)}`);
        return 1;
      }
      await dispatchCliCommand({
        _tag: "SetSettingValue",
        key: "instance_port",
        value: String(portCheck.value),
      });
      nonInteractiveActionTaken = true;
    } else if (arg === "--save-template") {
      if (i + 1 >= args.length) {
        out("ERROR: Missing value for --save-template");
        return 1;
      }
      const rawId = args[++i];
      const tmplCheck = Branded.templateId(rawId);
      if (tmplCheck.isErr()) {
        out(`ERROR: ${DomainErrors.format(tmplCheck.error)}`);
        return 1;
      }
      await dispatchCliCommand({
        _tag: "SaveCurrentAsTemplate",
        templateId: tmplCheck.value,
        displayName: `Custom Template (${tmplCheck.value})`,
      });
      nonInteractiveActionTaken = true;
    } else if (arg === "--add-instance") {
      const nextCmd = buildNextAddInstanceCommand(component.getState());
      await dispatchCliCommand(nextCmd);
      nonInteractiveActionTaken = true;
    } else if (arg === "--replace-instance") {
      const maybeFlavor = args[i + 1];
      if (maybeFlavor && !maybeFlavor.startsWith("-")) {
        i++;
        if (!VALID_ENGINE_FLAVORS.includes(maybeFlavor as LlamaEngineFlavor)) {
          out(
            `ERROR: Invalid engine flavor '${maybeFlavor}' (expected one of: ${VALID_ENGINE_FLAVORS.join(", ")})`,
          );
          return 1;
        }
        const st = component.getState();
        await dispatchCliCommand({
          _tag: "ReplaceLlamaInstanceInPlace",
          instanceId: st.activeInstanceId,
          newEngineFlavor: maybeFlavor as LlamaEngineFlavor,
          newBinaryPath: Branded.unsafeFilePath("build/bin/llama-server"),
          newModelId: st.activeModelId,
        });
      } else {
        await dispatchCliCommand(buildNextReplaceInstanceCommand(component.getState()));
      }
      nonInteractiveActionTaken = true;
    } else if (arg === "--pto-trace" || arg === "--pto-optimize") {
      const maybeMode = args[i + 1];
      let ptoMode: PtoMode | undefined;
      if (maybeMode && !maybeMode.startsWith("-")) {
        i++;
        if (!VALID_PTO_MODES.includes(maybeMode as PtoMode)) {
          out(
            `ERROR: Invalid PTO mode '${maybeMode}' (expected one of: ${VALID_PTO_MODES.join(", ")})`,
          );
          return 1;
        }
        ptoMode = maybeMode as PtoMode;
      }
      const prevReceiptsCount = runtime.ptoAdapter.getReceiptsHistory().length;
      await dispatchCliCommand({
        _tag: "TriggerPtoTraceAndOptimize",
        mode: ptoMode,
        executionMode: mode,
        requirePmu: requirePmuFlag,
        reps: cliReps,
        regime: cliRegime,
        maxColdPrefillSeconds: cliMaxColdPrefillSeconds,
        ...(cliBaselineBinaryPath
          ? { baselineBinaryPath: Branded.unsafeFilePath(cliBaselineBinaryPath) }
          : {}),
      });
      emitNewBenchRecords(prevReceiptsCount);
      nonInteractiveActionTaken = true;
    } else if (arg === "--export-toml") {
      await dispatchCliCommand({ _tag: "ExportHierarchicalToml" });
      nonInteractiveActionTaken = true;
    } else if (arg === "--sync-sdks") {
      await dispatchCliCommand({ _tag: "SyncAllAgentSdks" });
      nonInteractiveActionTaken = true;
    } else if (arg === "screencast" || arg === "devtools" || arg === "--screencast") {
      const nextArg = args[i + 1];
      const rawCastPath =
        nextArg && !nextArg.startsWith("-")
          ? args[++i]
          : `${workspaceRoot}/tools/ctx-capsule/exports/ctx_capsule_full_screencast.cast`;
      const castPath = rawCastPath.startsWith("/")
        ? rawCastPath
        : `${workspaceRoot}/${rawCastPath}`;
      const htmlPath = castPath.replace(/\.cast$/i, "") + ".html";
      const jsonPath = castPath.replace(/\.cast$/i, "") + ".audit.json";

      const auditRes = await runComprehensiveTuiScreencastAndAudit({
        component,
        castOutputPath: castPath,
        htmlOutputPath: htmlPath,
        jsonReportPath: jsonPath,
      });
      if (auditRes.isErr()) {
        out(`ERROR: ${DomainErrors.format(auditRes.error)}`);
        return 1;
      }
      out(JSON.stringify(auditRes.value, null, 2));
      return (
        auditRes.value.geometryViolations.length === 0 &&
        auditRes.value.explanationViolations.length === 0
      )
        ? 0
        : 1;
    }
  }

  if (probeTelemetryBeforeRender) {
    await probeAndIngestLive();
  }

  if (!forceInteractiveTui && (renderOnce || nonInteractiveActionTaken)) {
    const finalState = component.getState();
    const snap = renderCapsuleFrameSnapshot(finalState, 136);
    for (const line of snap.lines) {
      out(line);
    }
    return hadCommandError || isErrorBanner(finalState.statusBanner) ? 1 : 0;
  }

  await runInteractivePiTuiSession({
    initialState: component.getState(),
    interpreter: runtime.interpreter,
    telemetry: runtime.telemetry,
    liveTelemetry: runtime.liveTelemetry,
  });
  return 0;
}
