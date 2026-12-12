/**
 * Tier 2: Universal Zero-Dependency Stdio JSON-RPC 2.0 MCP Server (`src/mcp/ctx_capsule_mcp_server.ts`).
 *
 * Implements the Model Context Protocol (`initialize`, `notifications/initialized`,
 * `tools/list`, `tools/call`) over stdio or programmatic dispatch, exposing 5 tools:
 *   1. `capsule_status`
 *   2. `capsule_switch_preset`
 *   3. `capsule_pack_context`
 *   4. `capsule_sync_agents`
 *   5. `capsule_pto_tune`
 */

import * as path from "node:path";
import { pathToFileURL } from "node:url";
import * as readline from "node:readline";
import type { BenchRegime } from "../domain/aa_benchmark.ts";
import { packContextCapsules } from "../domain/evidence_packer.ts";
import { transition } from "../domain/reducer.ts";
import { Branded, DomainErrors } from "../domain/result.ts";
import { buildLlamaServerCliArgs, resolveHierarchicalSettings } from "../domain/toml_hierarchy.ts";
import type { CapsuleControlState, PtoMode } from "../domain/types.ts";
import { formatStatusBarLine } from "../integrations/pi_sdk_extension.ts";
import { createCapsuleHexagonalRuntime } from "../index.ts";
import type { BenchmarkRunnerPort, SupportedAgentHarness } from "../ports/outbound.ts";

export interface JsonRpcRequest {
  readonly jsonrpc: "2.0";
  readonly id?: string | number | null;
  readonly method: string;
  readonly params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  readonly jsonrpc: "2.0";
  readonly id: string | number | null;
  readonly result?: unknown;
  readonly error?: {
    readonly code: number;
    readonly message: string;
    readonly data?: unknown;
  };
}

export interface McpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

export const CTX_CAPSULE_MCP_TOOLS: readonly McpToolDefinition[] = Object.freeze([
  {
    name: "capsule_status",
    description:
      "Returns active model, template preset, VRAM/RAM tier metrics, status bar line, and resolved llama-server CLI arguments.",
    inputSchema: {
      type: "object",
      properties: {
        probeLive: {
          type: "boolean",
          description: "Optionally probe live llama-server HTTP /health and GPU telemetry before returning.",
        },
      },
    },
  },
  {
    name: "capsule_switch_preset",
    description:
      "Switches active template preset (templateId) and/or model checkpoint (modelId) and returns the updated state and llama-server CLI flags.",
    inputSchema: {
      type: "object",
      properties: {
        templateId: {
          type: "string",
          description: "Template preset ID (e.g. ds41-1017-np1-512k-max-speed, coding_pinpoint, low_vram_1m)",
        },
        modelId: {
          type: "string",
          description: "Model ID (e.g. deepseek_v41_flash, qwen38_27b, glm_53_flash, leanstral_119b)",
        },
      },
    },
  },
  {
    name: "capsule_pack_context",
    description:
      "Computes deterministic 64-bit SimHash + Binary Fuse8 fingerprint deduplication and MaxSim token-overlap scoring (with identifier/symbol boost) over context chunks.",
    inputSchema: {
      type: "object",
      properties: {
        chunks: {
          oneOf: [
            { type: "array", items: { type: "string" } },
            { type: "string" },
          ],
          description: "Array of context chunk strings or a raw document string to partition and pack.",
        },
        query: {
          type: "string",
          description: "Optional query string for MaxSim token-overlap and code symbol scoring.",
        },
        keepRatio: {
          type: "number",
          description: "Fraction of chunks to retain (0.05..1.0, default 0.25).",
        },
        preserveChunkIndices: {
          type: "array",
          items: { type: "integer", minimum: 0 },
          description: "Original zero-based indices to retain regardless of similarity or keepRatio. Requires a chunks array.",
        },
        symbolBoost: {
          type: "number",
          description: "Boost multiplier for code identifiers and symbols (default 3.5).",
        },
      },
      required: ["chunks"],
    },
  },
  {
    name: "capsule_sync_agents",
    description:
      "Synchronizes coding agent SDK configurations for any subset of [pi, antigravity, opencode, claude, google_adk, codex, copilot, weftd].",
    inputSchema: {
      type: "object",
      properties: {
        harnesses: {
          type: "array",
          items: {
            type: "string",
            enum: ["pi", "antigravity", "opencode", "claude", "google_adk", "codex", "copilot", "weftd"],
          },
          description: "Subset of agent harnesses to synchronize (defaults to all 8).",
        },
        outputDir: {
          type: "string",
          description: "Optional directory to write generated agent configuration files.",
        },
      },
    },
  },
  {
    name: "capsule_pto_tune",
    description:
      "Runs Clang-21 IRPGO + ThinLTO + Machine Function Splitting Profile-Targeted Optimization with rotated interleaved A/A gating and paired cold-prefill SLA receipts.",
    inputSchema: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["irpgo_thinlto_split", "cs_irpgo_2stage", "continuous_live_server"],
          description: "PTO optimization mode (default irpgo_thinlto_split).",
        },
        executionMode: {
          type: "string",
          enum: ["dry_run", "live"],
          description: "Execution mode: dry_run (default) or live.",
        },
        regime: {
          type: "string",
          enum: ["stochastic_wall_r5", "deterministic_pmu_r3"],
          description:
            "Benchmark statistical regime: stochastic_wall_r5 (default, requires reps >= 5) or deterministic_pmu_r3 (requires reps >= 3).",
        },
        reps: {
          type: "integer",
          minimum: 3,
          description:
            "Interleaved Latin-square repetitions per slot (requires >= 5 for stochastic_wall_r5 [default 5], or >= 3 for deterministic_pmu_r3 [default 3]).",
        },
        maxColdPrefillSeconds: {
          type: "number",
          minimum: 0.1,
          description: "Maximum cold-prefill SLA threshold in seconds (default 10.0).",
        },
        requirePmu: {
          type: "boolean",
          description: "If true, fail closed when hardware PMU counters are unavailable (G-06).",
        },
        baselineBinaryPath: {
          type: "string",
          description: "Optional override path to baseline llama-server binary for A/A & A/B verification.",
        },
      },
    },
  },
]);

export interface CtxCapsuleMcpServerOptions {
  readonly workspaceRoot?: string;
  readonly sdkOutputDir?: string | null;
  readonly processMode?: "dry_run" | "live";
  readonly benchRunner?: BenchmarkRunnerPort;
  readonly artifactOutputDir?: string | null;
}

export class CtxCapsuleMcpServer {
  private readonly workspaceRoot: string;
  private readonly runtime: ReturnType<typeof createCapsuleHexagonalRuntime>;
  private state: CapsuleControlState;

  constructor(options?: CtxCapsuleMcpServerOptions) {
    this.workspaceRoot = options?.workspaceRoot ?? process.cwd();
    this.runtime = createCapsuleHexagonalRuntime({
      workspaceRoot: this.workspaceRoot,
      sdkOutputDir: options?.sdkOutputDir ?? null,
      processMode: options?.processMode ?? "dry_run",
      benchRunner: options?.benchRunner,
      artifactOutputDir: options?.artifactOutputDir,
    });
    this.state = this.runtime.initialState;
  }

  getState(): CapsuleControlState {
    return this.state;
  }

  private buildStatusSummary(): Record<string, unknown> {
    const resolved = resolveHierarchicalSettings(this.state);
    const activeModel =
      this.state.models.find((m) => m.id === this.state.activeModelId) ?? this.state.models[0];
    const activeInst =
      this.state.instances.find((i) => i.id === this.state.activeInstanceId) ??
      this.state.instances[0];
    const cliArgs = buildLlamaServerCliArgs(activeModel, activeInst, resolved);

    return {
      activeModelId: this.state.activeModelId,
      activeModelDisplayName: activeModel.displayName,
      activeTemplateId: this.state.activeTemplateId,
      activeHardwareProfileId: this.state.activeHardwareProfileId,
      activeInstanceId: this.state.activeInstanceId,
      statusBarLine: formatStatusBarLine(this.state),
      metrics: this.state.metrics,
      systemTelemetry: this.state.systemTelemetry,
      resolvedSettings: resolved,
      cliArgs,
    };
  }

  async callTool(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean; structured?: unknown }> {
    switch (name) {
      case "capsule_status": {
        if (args.probeLive === true) {
          const activeInst =
            this.state.instances.find((i) => i.id === this.state.activeInstanceId) ??
            this.state.instances[0];
          const probeRes = await this.runtime.liveTelemetry.probeSystemTelemetry(
            activeInst.host,
            activeInst.port,
            activeInst.pid,
          );
          if (probeRes.isOk()) {
            const tr = transition(this.state, {
              _tag: "IngestLiveTelemetry",
              telemetry: probeRes.value,
            });
            if (tr.isOk()) {
              this.state = tr.value.state;
            }
          }
        }
        const statusObj = this.buildStatusSummary();
        return {
          content: [{ type: "text", text: JSON.stringify(statusObj, null, 2) }],
          structured: statusObj,
        };
      }

      case "capsule_switch_preset": {
        const modelId = typeof args.modelId === "string" ? args.modelId.trim() : "";
        const templateId = typeof args.templateId === "string" ? args.templateId.trim() : "";

        if (!modelId && !templateId) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: "Expected at least one of modelId or templateId in capsule_switch_preset",
              },
            ],
          };
        }

        if (modelId) {
          const res = transition(this.state, {
            _tag: "SwitchActiveModel",
            modelId: Branded.unsafeModelId(modelId),
          });
          if (res.isErr()) {
            return {
              isError: true,
              content: [{ type: "text", text: DomainErrors.format(res.error) }],
            };
          }
          this.state = res.value.state;
          const execRes = await this.runtime.interpreter.interpretEffects(
            res.value.effects,
            this.state,
          );
          if (execRes.isErr()) {
            return {
              isError: true,
              content: [{ type: "text", text: DomainErrors.format(execRes.error) }],
            };
          }
        }

        if (templateId) {
          const res = transition(this.state, {
            _tag: "ApplyTemplate",
            templateId: Branded.unsafeTemplateId(templateId),
          });
          if (res.isErr()) {
            return {
              isError: true,
              content: [{ type: "text", text: DomainErrors.format(res.error) }],
            };
          }
          this.state = res.value.state;
          const execRes = await this.runtime.interpreter.interpretEffects(
            res.value.effects,
            this.state,
          );
          if (execRes.isErr()) {
            return {
              isError: true,
              content: [{ type: "text", text: DomainErrors.format(execRes.error) }],
            };
          }
        }

        const updated = this.buildStatusSummary();
        return {
          content: [{ type: "text", text: JSON.stringify(updated, null, 2) }],
          structured: updated,
        };
      }

      case "capsule_pack_context": {
        const rawChunks = (args.chunks as readonly string[] | string | undefined) ?? [];
        const query = typeof args.query === "string" ? args.query : undefined;
        const keepRatio = typeof args.keepRatio === "number" ? args.keepRatio : undefined;
        const symbolBoost = typeof args.symbolBoost === "number" ? args.symbolBoost : undefined;

        try {
          const packed = packContextCapsules({
            chunks: rawChunks,
            query,
            keepRatio,
            symbolBoost,
            preserveChunkIndices: args.preserveChunkIndices as readonly number[] | undefined,
          });
          return {
            content: [{ type: "text", text: JSON.stringify(packed, null, 2) }],
            structured: packed,
          };
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
          return { isError: true, content: [{ type: "text", text: error.message }] };
        }
      }

      case "capsule_sync_agents": {
        const defaultHarnesses: readonly SupportedAgentHarness[] = [
          "pi",
          "antigravity",
          "opencode",
          "claude",
          "google_adk",
          "codex",
          "copilot",
          "weftd",
        ];
        const requested = Array.isArray(args.harnesses)
          ? (args.harnesses.map(String) as SupportedAgentHarness[])
          : defaultHarnesses;

        const activeInst =
          this.state.instances.find((i) => i.id === this.state.activeInstanceId) ??
          this.state.instances[0];
        const resolved = resolveHierarchicalSettings(this.state);

        const adapter =
          typeof args.outputDir === "string"
            ? new (this.runtime.agentSdks.constructor as typeof import("../adapters/agent_sdk_adapter.ts").MultiAgentSdkBridgeAdapter)({
                outputDir: args.outputDir,
              })
            : this.runtime.agentSdks;

        const syncRes = await adapter.syncHarnesses(requested, activeInst, resolved);
        if (syncRes.isErr()) {
          return {
            isError: true,
            content: [{ type: "text", text: DomainErrors.format(syncRes.error) }],
          };
        }

        return {
          content: [{ type: "text", text: JSON.stringify(syncRes.value, null, 2) }],
          structured: syncRes.value,
        };
      }

      case "capsule_pto_tune": {
        const mode = (typeof args.mode === "string" ? args.mode : "irpgo_thinlto_split") as PtoMode;
        const executionMode =
          args.executionMode === "live" || args.executionMode === "dry_run"
            ? args.executionMode
            : undefined;
        if (
          args.regime !== undefined &&
          args.regime !== "stochastic_wall_r5" &&
          args.regime !== "deterministic_pmu_r3"
        ) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: DomainErrors.format(
                  DomainErrors.ptoOptimization(
                    "benchmark",
                    "clang21_lld_znver3",
                    `Invalid regime '${String(args.regime)}' (expected 'stochastic_wall_r5' or 'deterministic_pmu_r3')`,
                  ),
                ),
              },
            ],
          };
        }
        const regime: BenchRegime =
          args.regime === "deterministic_pmu_r3" ? "deterministic_pmu_r3" : "stochastic_wall_r5";

        let reps: number | undefined;
        if (args.reps !== undefined) {
          if (typeof args.reps !== "number" || !Number.isInteger(args.reps) || args.reps < 1) {
            return {
              isError: true,
              content: [
                {
                  type: "text",
                  text: DomainErrors.format(
                    DomainErrors.ptoOptimization(
                      "benchmark",
                      "clang21_lld_znver3",
                      `Invalid reps '${String(args.reps)}' (must be a positive integer)`,
                    ),
                  ),
                },
              ],
            };
          }
          reps = args.reps;
        }
        const effectiveReps = reps ?? (regime === "deterministic_pmu_r3" ? 3 : 5);
        if (regime === "stochastic_wall_r5" && effectiveReps < 5) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: DomainErrors.format(
                  DomainErrors.ptoOptimization(
                    "benchmark",
                    "clang21_lld_znver3",
                    `stochastic_wall_r5 requires reps >= 5 (got ${effectiveReps})`,
                  ),
                ),
              },
            ],
          };
        }
        if (regime === "deterministic_pmu_r3" && effectiveReps < 3) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: DomainErrors.format(
                  DomainErrors.ptoOptimization(
                    "benchmark",
                    "clang21_lld_znver3",
                    `deterministic_pmu_r3 requires reps >= 3 (got ${effectiveReps})`,
                  ),
                ),
              },
            ],
          };
        }

        const maxColdPrefillSeconds =
          typeof args.maxColdPrefillSeconds === "number" && Number.isFinite(args.maxColdPrefillSeconds)
            ? args.maxColdPrefillSeconds
            : undefined;
        const requirePmu =
          typeof args.requirePmu === "boolean" ? args.requirePmu : undefined;
        const baselineBinaryPath =
          typeof args.baselineBinaryPath === "string" && args.baselineBinaryPath.trim().length > 0
            ? Branded.unsafeFilePath(args.baselineBinaryPath)
            : undefined;

        // Stage A: Trigger PTO trace/build + interleaved A/A evaluation
        const tr = transition(this.state, {
          _tag: "TriggerPtoTraceAndOptimize",
          mode,
          executionMode,
          regime,
          reps: effectiveReps,
          maxColdPrefillSeconds,
          requirePmu,
          baselineBinaryPath,
        });
        if (tr.isErr()) {
          return {
            isError: true,
            content: [{ type: "text", text: DomainErrors.format(tr.error) }],
          };
        }
        this.state = tr.value.state;
        const execRes = await this.runtime.interpreter.interpretEffects(
          tr.value.effects,
          this.state,
        );
        if (execRes.isErr()) {
          return {
            isError: true,
            content: [{ type: "text", text: DomainErrors.format(execRes.error) }],
          };
        }

        const ptoExecReceipt = execRes.value.find((r) => r._tag === "PtoOptimized");
        const ptoReceipts = this.runtime.ptoAdapter.getReceiptsHistory();
        const latestReceipt =
          (ptoExecReceipt?._tag === "PtoOptimized" ? ptoExecReceipt.receipt : undefined) ??
          ptoReceipts[ptoReceipts.length - 1] ??
          null;

        // Stage B: Apply gated promotion decision (only swaps if live + PASS_SIGNIFICANT_IMPROVEMENT + SLA pass)
        if (latestReceipt) {
          const evalTr = transition(this.state, {
            _tag: "ApplyPtoEvaluationResult",
            receipt: latestReceipt,
          });
          if (evalTr.isErr()) {
            return {
              isError: true,
              content: [{ type: "text", text: DomainErrors.format(evalTr.error) }],
            };
          }
          this.state = evalTr.value.state;
          if (evalTr.value.effects.length > 0) {
            const evalExecRes = await this.runtime.interpreter.interpretEffects(
              evalTr.value.effects,
              this.state,
            );
            if (evalExecRes.isErr()) {
              return {
                isError: true,
                content: [{ type: "text", text: DomainErrors.format(evalExecRes.error) }],
              };
            }
          }
        }

        const payload = {
          statusBarLine: formatStatusBarLine(this.state),
          activeInstance:
            this.state.instances.find((i) => i.id === this.state.activeInstanceId) ??
            this.state.instances[0],
          ptoReceipt: latestReceipt,
          promotionDecision: latestReceipt
            ? {
                promoted: !latestReceipt.promotionBlocked,
                verdict: latestReceipt.promotionVerdict,
                blockingReason: latestReceipt.blockingReason,
                aaNoiseFloorPct: latestReceipt.aaNoiseFloorPct,
              }
            : null,
          aaNoiseFloorPct: latestReceipt?.aaNoiseFloorPct ?? null,
          coldPrefillCacheReceipts: latestReceipt?.coldPrefillCacheReceipts ?? [],
          benchReport: latestReceipt?.benchReport ?? null,
          evalReceipt: latestReceipt?.evalReceipt ?? null,
          benchRecords: latestReceipt?.benchRecordJsonlLines ?? [],
        };
        return {
          content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
          structured: payload,
        };
      }

      default:
        return {
          isError: true,
          content: [{ type: "text", text: `Unknown MCP tool: ${name}` }],
        };
    }
  }

  async handleJsonRpcRequest(request: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const reqId = request.id ?? null;

    if (request.method === "notifications/initialized" || request.method.startsWith("notifications/")) {
      return null;
    }

    if (request.method === "initialize") {
      return {
        jsonrpc: "2.0",
        id: reqId,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: "@r-irbe/ctx-capsule",
            version: "0.2.0",
          },
        },
      };
    }

    if (request.method === "ping") {
      return {
        jsonrpc: "2.0",
        id: reqId,
        result: {},
      };
    }

    if (request.method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id: reqId,
        result: {
          tools: CTX_CAPSULE_MCP_TOOLS,
        },
      };
    }

    if (request.method === "tools/call") {
      const params = request.params ?? {};
      const toolName = typeof params.name === "string" ? params.name : "";
      const toolArgs =
        params.arguments && typeof params.arguments === "object"
          ? (params.arguments as Record<string, unknown>)
          : {};

      const res = await this.callTool(toolName, toolArgs);
      return {
        jsonrpc: "2.0",
        id: reqId,
        result: {
          content: res.content,
          isError: res.isError ?? false,
        },
      };
    }

    return {
      jsonrpc: "2.0",
      id: reqId,
      error: {
        code: -32601,
        message: `Method not found: ${request.method}`,
      },
    };
  }
}

export function startStdioMcpServer(options?: CtxCapsuleMcpServerOptions): CtxCapsuleMcpServer {
  const server = new CtxCapsuleMcpServer(options);
  const rl = readline.createInterface({
    input: process.stdin,
    terminal: false,
  });

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }
    void (async () => {
      try {
        const parsed = JSON.parse(trimmed) as JsonRpcRequest;
        const response = await server.handleJsonRpcRequest(parsed);
        if (response !== null) {
          process.stdout.write(`${JSON.stringify(response)}\n`);
        }
      } catch (err) {
        const errResp: JsonRpcResponse = {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32700,
            message: err instanceof Error ? err.message : "Parse error",
          },
        };
        process.stdout.write(`${JSON.stringify(errResp)}\n`);
      }
    })();
  });

  return server;
}

// Boot the stdio loop only when this module is the process entry file
// (pattern from src/mcp/servers/*.ts): library imports of capsule/index.ts
// re-export this module, so the guard keeps those imports side-effect free.
//
// The workspace root is not reconstructed from argv; it comes from the
// CTX_CAPSULE_WORKSPACE_ROOT env var set by the pi MCP config, or cwd.
function resolveCapsuleMcpWorkspaceRoot(): string {
  if (process.env.CTX_CAPSULE_WORKSPACE_ROOT) {
    return process.env.CTX_CAPSULE_WORKSPACE_ROOT;
  }
  // Invoked as an entry file: cwd is the workspace the client launched from.
  return process.cwd();
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  startStdioMcpServer({
    workspaceRoot: resolveCapsuleMcpWorkspaceRoot(),
    processMode: process.env.CTX_CAPSULE_MCP_LIVE === "1" ? "live" : "dry_run",
  });
}
