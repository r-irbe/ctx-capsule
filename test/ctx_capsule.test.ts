/**
 * Comprehensive verification suite for `@r-irbe/ctx-capsule`:
 *   1. Pure FOOP Result & Branded Type primitives, State Machine Reducer, 5-layer TOML hierarchy,
 *      and `--evidence-filter` CLI argument synthesis (ensuring `--capsule-filter` is never emitted).
 *   2. Hexagonal Outbound Adapters (`FileSystemTomlConfigAdapter`, `LlamaFleetProcessAdapter`
 *      including `zero_downtime_shadow` staging port, `ClangLldPtoOptimizationAdapter`,
 *      `PiCapsuleTelemetryAdapter`, `MultiAgentSdkBridgeAdapter` across 8 harnesses).
 *   3. Tier 1: Native `@earendil-works/pi-coding-agent` Extension (`pi_sdk_extension.ts` -
 *      `/capsule` command, `ctx_capsule` tool, `before_model_request` header & requestDefaults injection,
 *      compaction suppression, and status bar widget).
 *   4. Tier 2: Universal Stdio JSON-RPC 2.0 MCP Server (`ctx_capsule_mcp_server.ts` -
 *      `capsule_status`, `capsule_switch_preset`, `capsule_pack_context` SimHash64/Fuse8/MaxSim packing,
 *      `capsule_sync_agents`, and `capsule_pto_tune`).
 *   5. Tier 3: Standardized Multi-Agent Bootstrap CLI (`agent_bootstrap.ts` -
 *      `ctx-capsule init --agents pi,claude,antigravity,opencode,codex,copilot,weftd`).
 */

import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import {
  ALL_BOOTSTRAP_AGENTS,
  auditPiTuiInlineGraphics,
  BenchLabAdapter,
  Branded,
  BUILTIN_MODELS,
  BUILTIN_TEMPLATES,
  buildLlamaServerCliArgs,
  buildNextAddInstanceCommand,
  buildNextReplaceInstanceCommand,
  CapsulePiTuiComponent,
  ClangLldPtoOptimizationAdapter,
  CTX_CAPSULE_MCP_TOOLS,
  CtxCapsuleMcpServer,
  compileHierarchicalTomlBundle,
  computeFuse8Fingerprint,
  computeSimHash64,
  createCapsuleHexagonalRuntime,
  createCapsulePiExtension,
  createInitialControlState,
  DEFAULT_MODEL_ROOT,
  DomainErrors,
  FileSystemTomlConfigAdapter,
  formatStatusBarLine,
  HexagonalEffectInterpreter,
  hitTestMouseRegions,
  LlamaFleetProcessAdapter,
  MultiAgentSdkBridgeAdapter,
  packContextCapsules,
  parseLayeredTomlDocument,
  PiCapsuleTelemetryAdapter,
  renderCapsuleFrameSnapshot,
  renderTemplateToml,
  resolveModelFilePath,
  Result,
  registerCapsulePiExtension,
  runAgentBootstrapInit,
  runCapsuleCli,
  runComprehensiveTuiScreencastAndAudit,
  SETTINGS_SCHEMA,
  transition,
} from "../src/index.ts";

const radioCountText = "The warehouse controller counted the radios with the stores manager and recorded the number as ";
const conflictingRadioCounts = [radioCountText + "10.", radioCountText + "12."];

describe("ctx-capsule decision evidence preservation", () => {
  it("keeps designated near-duplicates in source order despite a smaller keep ratio", () => {
    for (const counts of [conflictingRadioCounts, [...conflictingRadioCounts].reverse()]) {
      const legacy = packContextCapsules({ chunks: counts, query: "item count", keepRatio: 1 });
      assert.deepEqual(legacy.selectedChunks.map((chunk) => chunk.text), counts.slice(0, 1));
      assert.equal(legacy.deduplicatedCount, 1);

      const result = packContextCapsules({
        chunks: [counts[0], "  ", counts[1], "Unrelated instructions"],
        query: "item count",
        keepRatio: 0.05,
        preserveChunkIndices: [2, 0],
      });
      assert.deepEqual(result.selectedChunks.map((chunk) => chunk.text), counts);
      assert.deepEqual(result.selectedChunks.map((chunk) => chunk.index), [0, 2]);
      assert.equal(result.selectedCount, 2);
      assert.equal(result.deduplicatedCount, 0);
    }
  });

  it("rejects preservation indices without corresponding nonblank source evidence", () => {
    for (const index of [-1, 1, 2, 0.5]) {
      assert.throws(
        () => packContextCapsules({ chunks: [conflictingRadioCounts[0], " "], preserveChunkIndices: [index] }),
        /preserveChunkIndices/,
      );
    }
    assert.throws(
      () => packContextCapsules({ chunks: conflictingRadioCounts.join("\n"), preserveChunkIndices: [0] }),
      /preserveChunkIndices/,
    );
  });
});

describe("ctx-capsule FOOP Result & Branded Type Primitives", () => {
  it("satisfies Functor and Monad laws for Result<T, DomainError>", () => {
    const okVal = Result.ok(21);
    const mapped = okVal.map((x) => x * 2);
    assert.equal(mapped.isOk(), true);
    assert.equal(mapped.unwrapOr(0), 42);

    const chained = mapped.flatMap((x) => Result.ok<string>(`answer=${x}`));
    assert.equal(chained.unwrapOr(""), "answer=42");

    const errVal = Result.err<number>(
      DomainErrors.validation("ctx_size", "Must be power of two", -1),
    );
    const errMapped = errVal.map((x) => x * 2);
    assert.equal(errMapped.isErr(), true);
    assert.equal(errMapped.unwrapOr(99), 99);
    assert.match(
      errMapped.match({
        ok: (v) => String(v),
        err: (e) => DomainErrors.format(e),
      }),
      /ValidationError:ctx_size/,
    );
  });

  it("validates Branded nominal constructors and returns structured ValidationError", () => {
    const validModel = Branded.modelId("deepseek_v41_flash");
    assert.equal(validModel.isOk(), true);

    const invalidModel = Branded.modelId("bad model spaces!");
    assert.equal(invalidModel.isErr(), true);
    if (invalidModel.isErr()) {
      assert.equal(invalidModel.error._tag, "ValidationError");
    }

    const validPort = Branded.portNumber(8080);
    assert.equal(validPort.isOk(), true);

    const invalidPort = Branded.portNumber(80);
    assert.equal(invalidPort.isErr(), true);
  });
});

describe("ctx-capsule Pure FOOP State Machine, TOML Hierarchy & Gate 4 CLI Flags", () => {
  it("initializes with 12 built-in models, 8 templates, and 3 fleet instances", () => {
    const state = createInitialControlState();
    assert.equal(state.models.length, 12);
    assert.equal(state.templates.length, 8);
    assert.equal(state.instances.length, 3);
    assert.equal(state.activeModelId, "deepseek_v41_flash");
    assert.equal(state.activeTemplateId, "coding_pinpoint");
  });

  it("synthesizes --evidence-filter CLI arguments and NEVER emits invalid --capsule-filter", () => {
    const state = createInitialControlState();
    for (const model of state.models) {
      const cliArgs = buildLlamaServerCliArgs(model, state.instances[0], state.settingsValues);
      assert.equal(
        cliArgs.includes("--capsule-filter"),
        false,
        `Model ${model.id} emitted forbidden --capsule-filter flag`,
      );
      assert.equal(cliArgs.includes("--evidence-filter"), true);
      assert.equal(cliArgs.includes("--evidence-top-k"), true);
      assert.equal(cliArgs.includes("--evidence-symbol-boost"), true);
      assert.equal(cliArgs.includes("--evidence-chunk-expansion"), true);
    }
  });

  it("uses a staging port (port + 100) during zero_downtime_shadow in-place replacement", async () => {
    const state = createInitialControlState();
    const adapter = new LlamaFleetProcessAdapter({ mode: "dry_run" });
    const prevInst = state.instances[0];
    const nextInst = {
      ...prevInst,
      engineFlavor: "ik_llama_pto_lto" as const,
    };
    const cliArgs = buildLlamaServerCliArgs(state.models[0], nextInst, state.settingsValues);

    const shadowRes = await adapter.replaceInstanceInPlace(
      prevInst,
      nextInst,
      "zero_downtime_shadow",
      cliArgs,
    );
    assert.equal(shadowRes.isOk(), true);
    if (shadowRes.isOk()) {
      assert.equal(shadowRes.value.port, Number(prevInst.port) + 100);
      assert.equal(shadowRes.value.handoverStrategy, "zero_downtime_shadow");
      assert.match(shadowRes.value.commandLine, /--port 8180/);
    }
  });

  it("compiles all 5 TOML layers and round-trips through parseLayeredTomlDocument", () => {
    const state = createInitialControlState();
    const bundleRes = compileHierarchicalTomlBundle(state);
    assert.equal(bundleRes.isOk(), true);
    if (!bundleRes.isOk()) return;

    const bundle = bundleRes.value;
    assert.match(bundle.defaultsToml, /\[defaults\]/);
    assert.match(bundle.defaultsToml, /\[pto\]/);
    assert.equal(Object.keys(bundle.modelsById).length, 12);
    assert.equal(Object.keys(bundle.templatesById).length, 8);

    const parsedDefaults = parseLayeredTomlDocument("00-defaults.toml", bundle.defaultsToml);
    assert.equal(parsedDefaults.isOk(), true);
    if (parsedDefaults.isOk()) {
      assert.equal(parsedDefaults.value.defaults.evidence_strategy, "maxsim_exact_cover");
      assert.equal(parsedDefaults.value.pto.pto_mode, "irpgo_thinlto_split");
    }
  });

  it("round-trips generated template metadata and preserves legacy templates", async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-template-"));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const templatesDir = path.join(root, "templates");
    await fs.mkdir(templatesDir);
    const generatedToml = [
      "[templates.generated]",
      'display_name = "Generated profile"',
      'base_model = "qwen38_27b"',
      'tier = "v24r32t8"',
      'evaluation_mode = "simulated"',
      "[templates.generated.overrides]",
      "ctx_size = 32768",
      "",
    ].join("\n");
    await fs.writeFile(path.join(templatesDir, "generated.toml"), generatedToml);
    await fs.writeFile(path.join(templatesDir, "legacy.toml"), '[template]\ndisplay_name = "Legacy"\n');

    const adapter = new FileSystemTomlConfigAdapter({ workspaceRoot: root });
    const hierarchy = Branded.unsafeFilePath(root);
    const templates = (await adapter.loadSavedTemplates(hierarchy)).unwrapOr([]);
    assert.equal(templates.length, 2);
    const [generated, legacy] = templates;
    assert.equal(generated.baseModel, "qwen38_27b");
    assert.equal(generated.tier, "v24r32t8");
    assert.equal(generated.evaluationMode, "simulated");
    assert.deepEqual(generated.overrides, { ctx_size: "32768" });
    assert.equal(Object.hasOwn(legacy, "baseModel"), false);
    assert.equal(Object.hasOwn(legacy, "tier"), false);
    assert.equal(Object.hasOwn(legacy, "evaluationMode"), false);
    assert.doesNotMatch(renderTemplateToml(legacy), /^\s*(base_model|tier|evaluation_mode)\s*=/m);

    await fs.writeFile(path.join(templatesDir, "generated.toml"), renderTemplateToml(generated));
    assert.deepEqual((await adapter.loadSavedTemplates(hierarchy)).unwrapOr([]), templates);
  });

  it("loads saved templates on CLI startup and supports --model, --template, and --port flags", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-cli-"));
    try {
      // 1. Save a custom template
      const out1: string[] = [];
      await runCapsuleCli({
        argv: ["--save-template", "custom_saved_preset", "--render-once"],
        workspaceRoot: tmpRoot,
        stdout: (line) => out1.push(line),
      });
      assert.equal(out1.some((l) => l.includes("custom_saved_preset")), true);

      // 2. Subsequent CLI invocation loads saved templates from hierarchy/templates/ and applies it
      const out2: string[] = [];
      const code2 = await runCapsuleCli({
        argv: [
          "--model",
          "qwen38_27b",
          "--template",
          "custom_saved_preset",
          "--port",
          "8084",
          "--render-once",
        ],
        workspaceRoot: tmpRoot,
        stdout: (line) => out2.push(line),
      });
      assert.equal(code2, 0);
      assert.equal(out2.some((l) => l.includes("qwen38_27b")), true);
      assert.equal(out2.some((l) => l.includes("custom_saved_preset")), true);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe("Tier 1: Native Pi SDK Extension (pi_sdk_extension.ts)", () => {
  it("registers /capsule command, ctx_capsule tool, status bar widget, and before_model_request hook", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-pi-ext-"));
    try {
      const hooks = new Map<
        string,
        (event: Record<string, unknown>, ctx: { cwd: string; hasUI: boolean; ui: { notify: (m: string, l?: string) => void; setStatus: (k: string, t: string) => void } }) => Promise<unknown> | unknown
      >();
      const commands = new Map<
        string,
        {
          description: string;
          getArgumentCompletions?: (prefix: string) => Array<{ value: string; label: string }>;
          handler: (args: string, ctx: { cwd: string; hasUI: boolean; ui: { notify: (m: string, l?: string) => void; setStatus: (k: string, t: string) => void } }) => Promise<void>;
        }
      >();
      const tools = new Map<
        string,
        {
          name: string;
          execute: (
            id: string,
            params: Record<string, unknown>,
            signal?: AbortSignal,
            onUpdate?: unknown,
            ctx?: { cwd: string; hasUI: boolean; ui: { notify: (m: string, l?: string) => void; setStatus: (k: string, t: string) => void } },
          ) => Promise<{ content: Array<{ type: "text"; text: string }>; details?: Record<string, unknown> }>;
        }
      >();

      type HookFn = NonNullable<ReturnType<typeof hooks.get>>;
      type CmdSpec = NonNullable<ReturnType<typeof commands.get>>;
      type ToolSpec = NonNullable<ReturnType<typeof tools.get>>;
      const mockPi = {
        on(name: string, fn: unknown) {
          hooks.set(name, fn as HookFn);
        },
        registerCommand(name: string, spec: unknown) {
          commands.set(name, spec as CmdSpec);
        },
        registerTool(spec: unknown) {
          const typed = spec as ToolSpec;
          tools.set(typed.name, typed);
        },
      };

      const controller = registerCapsulePiExtension(mockPi, {
        workspaceRoot: tmpRoot,
        initialModelId: "deepseek-v4.1-1017-ud-q4kxl",
        initialTemplateId: "ds41-1017-np1-512k-max-speed",
      });

      assert.equal(commands.has("capsule"), true);
      assert.equal(tools.has("ctx_capsule"), true);
      assert.equal(hooks.has("before_model_request"), true);
      assert.equal(hooks.has("session_start"), true);
      assert.equal(hooks.has("turn_start"), true);

      const widget = controller.getStatusBarWidget();
      assert.equal(widget.id, "ctx-capsule");
      assert.equal(widget.modelId, "deepseek-v4.1-1017-ud-q4kxl");
      assert.equal(widget.templateId, "ds41-1017-np1-512k-max-speed");
      assert.equal(widget.compactionSuppressed, true);
      assert.match(formatStatusBarLine(controller.getState()), /deepseek-v4.1-1017-ud-q4kxl/);

      const statusUpdates: Array<{ key: string; text: string }> = [];
      const notifications: Array<{ msg: string; level?: string }> = [];
      const mockCtx = {
        cwd: tmpRoot,
        hasUI: true,
        ui: {
          notify(msg: string, level?: string) {
            notifications.push({ msg, level });
          },
          setStatus(key: string, text: string) {
            statusUpdates.push({ key, text });
          },
        },
      };

      // Verify before_model_request injects all required headers & suppresses compaction
      const reqEnvelope: Record<string, unknown> = {
        headers: { Authorization: "Bearer local" },
        body: { messages: [] },
      };
      const beforeHook = hooks.get("before_model_request")!;
      await beforeHook(reqEnvelope, mockCtx);

      const injectedHeaders = reqEnvelope.headers as Record<string, string>;
      assert.equal(
        injectedHeaders["X-Llama-Cohort"],
        "cohort-deepseek-v4.1-1017-ud-q4kxl-ds41-1017-np1-512k-max-speed",
      );
      assert.equal(injectedHeaders["X-Llama-Capsule-Filter"], "fuse8_simhash64");
      assert.equal(injectedHeaders["X-Evidence-Filter"], "true");
      assert.equal(injectedHeaders["X-Evidence-Strategy"], "code_pinpoint");
      assert.equal(injectedHeaders["X-Evidence-Top-K"], "16");
      assert.equal(injectedHeaders["X-Evidence-Symbol-Boost"], "3.5");
      assert.equal(injectedHeaders["X-Evidence-Chunk-Expansion"], "1");
      assert.equal(injectedHeaders["X-Llama-Thinking-Effort"], "max_deep_think");
      assert.equal(reqEnvelope.suppressCompaction, true);
      assert.equal(reqEnvelope.compaction, "disabled_by_fuse8_capsules");

      // Verify /capsule command execution
      const capsuleCmd = commands.get("capsule")!;
      await capsuleCmd.handler("model qwen38_27b", mockCtx);
      assert.equal(controller.getState().activeModelId, "qwen38_27b");
      assert.equal(notifications.length >= 1, true);
      assert.equal(statusUpdates.length >= 1, true);

      // Verify ctx_capsule tool execution (pack action)
      const capsuleTool = tools.get("ctx_capsule")!;
      const toolRes = await capsuleTool.execute(
        "call-1",
        {
          action: "pack",
          chunks: [
            "export function computeSimHash64(text: string): bigint { return 0n; }",
            "export function computeSimHash64(text: string): bigint { return 0n; }",
            "Unrelated prose paragraph about cooking pasta.",
          ],
          query: "computeSimHash64",
          keepRatio: 0.5,
        },
        undefined,
        undefined,
        mockCtx,
      );
      const parsedPack = JSON.parse(toolRes.content[0].text) as {
        deduplicatedCount: number;
        selectedCount: number;
      };
      assert.equal(parsedPack.deduplicatedCount, 1);
      assert.equal(parsedPack.selectedCount >= 1, true);

      const preserved = await capsuleTool.execute(
        "call-2",
        { action: "pack", chunks: conflictingRadioCounts, keepRatio: 0.05, preserveChunkIndices: [0, 1] },
        undefined,
        undefined,
        mockCtx,
      );
      const preservedPack = JSON.parse(preserved.content[0].text) as ReturnType<typeof packContextCapsules>;
      assert.deepEqual(preservedPack.selectedChunks.map((chunk) => chunk.text), conflictingRadioCounts);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe("Tier 2: Universal Stdio JSON-RPC 2.0 MCP Server (ctx_capsule_mcp_server.ts)", () => {
  it("exposes all 5 MCP tools and executes status, switch_preset, pack_context, sync_agents, and pto_tune", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-mcp-"));
    try {
      const server = new CtxCapsuleMcpServer({
        workspaceRoot: tmpRoot,
        sdkOutputDir: path.join(tmpRoot, "sdks"),
        processMode: "dry_run",
      });

      // 1. initialize
      const initResp = await server.handleJsonRpcRequest({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
      });
      assert.notEqual(initResp, null);
      assert.equal((initResp?.result as { serverInfo: { name: string } }).serverInfo.name, "@r-irbe/ctx-capsule");

      // 2. tools/list
      const listResp = await server.handleJsonRpcRequest({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
      });
      const toolsList = (listResp?.result as { tools: Array<{ name: string }> }).tools;
      assert.equal(toolsList.length, 5);
      assert.deepEqual(
        toolsList.map((t) => t.name),
        [
          "capsule_status",
          "capsule_switch_preset",
          "capsule_pack_context",
          "capsule_sync_agents",
          "capsule_pto_tune",
        ],
      );
      assert.equal(CTX_CAPSULE_MCP_TOOLS.length, 5);

      // 3. capsule_status
      const statusResp = await server.handleJsonRpcRequest({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "capsule_status", arguments: {} },
      });
      const statusData = JSON.parse((statusResp?.result as { content: Array<{ text: string }> }).content[0].text) as {
        activeModelId: string;
        cliArgs: string[];
      };
      assert.equal(statusData.activeModelId, "deepseek_v41_flash");
      assert.equal(statusData.cliArgs.includes("--evidence-filter"), true);
      assert.equal(statusData.cliArgs.includes("--capsule-filter"), false);

      // 4. capsule_switch_preset
      const switchResp = await server.handleJsonRpcRequest({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "capsule_switch_preset",
          arguments: {
            modelId: "leanstral_119b",
            templateId: "deep_formal_audit",
          },
        },
      });
      const switchData = JSON.parse((switchResp?.result as { content: Array<{ text: string }> }).content[0].text) as {
        activeModelId: string;
        activeTemplateId: string;
      };
      assert.equal(switchData.activeModelId, "leanstral_119b");
      assert.equal(switchData.activeTemplateId, "deep_formal_audit");

      // 5. capsule_pack_context (SimHash64 + Binary Fuse8 + MaxSim + symbolBoost)
      const sampleChunks = [
        "theorem capsule_soundness (x : Nat) : x + 0 = x := by simp [Nat.add_zero]",
        "theorem capsule_soundness (x : Nat) : x + 0 = x := by simp [Nat.add_zero]",
        "def buildLlamaServerCliArgs (model : ModelSpec) : List String := ['--evidence-filter']",
        " Random distractor logs: connection timeout at 10.0.0.1 retry 1",
        " Random distractor logs: connection timeout at 10.0.0.2 retry 2",
        " Random distractor logs: connection timeout at 10.0.0.3 retry 3",
      ];
      const packResp = await server.handleJsonRpcRequest({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "capsule_pack_context",
          arguments: {
            chunks: sampleChunks,
            query: "buildLlamaServerCliArgs --evidence-filter",
            keepRatio: 0.3,
            symbolBoost: 4.0,
          },
        },
      });
      const packData = JSON.parse((packResp?.result as { content: Array<{ text: string }> }).content[0].text) as ReturnType<
        typeof packContextCapsules
      >;
      assert.equal(packData.totalInputChunks, 6);
      assert.equal(packData.deduplicatedCount >= 1, true);
      assert.equal(packData.selectedCount, 2);
      assert.equal(packData.tokenCompressionRatio > 1.5, true);
      assert.equal(
        packData.selectedChunks.some((c) => c.text.includes("buildLlamaServerCliArgs")),
        true,
      );

      // Verify SimHash64 & Fuse8 determinism
      const h1 = computeSimHash64(sampleChunks[0]);
      const h2 = computeSimHash64(sampleChunks[1]);
      assert.equal(h1, h2);
      assert.equal(computeFuse8Fingerprint(h1), computeFuse8Fingerprint(h2));

      const preserved = await server.handleJsonRpcRequest({
        jsonrpc: "2.0",
        id: 51,
        method: "tools/call",
        params: {
          name: "capsule_pack_context",
          arguments: { chunks: conflictingRadioCounts, keepRatio: 0.05, preserveChunkIndices: [0, 1] },
        },
      });
      const preservedPack = JSON.parse((preserved?.result as { content: Array<{ text: string }> }).content[0].text) as
        ReturnType<typeof packContextCapsules>;
      assert.deepEqual(preservedPack.selectedChunks.map((chunk) => chunk.text), conflictingRadioCounts);
      const invalid = await server.handleJsonRpcRequest({
        jsonrpc: "2.0",
        id: 52,
        method: "tools/call",
        params: {
          name: "capsule_pack_context",
          arguments: { chunks: conflictingRadioCounts, preserveChunkIndices: ["1"] },
        },
      });
      assert.equal((invalid?.result as { isError: boolean }).isError, true);

      // 6. capsule_sync_agents
      const syncResp = await server.handleJsonRpcRequest({
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "capsule_sync_agents",
          arguments: {
            harnesses: ["pi", "antigravity", "opencode", "claude", "codex", "copilot", "weftd"],
          },
        },
      });
      const syncData = JSON.parse((syncResp?.result as { content: Array<{ text: string }> }).content[0].text) as {
        syncedHarnesses: string[];
      };
      assert.equal(syncData.syncedHarnesses.length, 7);
      assert.equal(syncData.syncedHarnesses.includes("weftd"), true);

      // 7. capsule_pto_tune (dry_run must block promotion and preserve null deltas)
      const beforePtoInst = server.getState().instances.find(
        (i) => i.id === server.getState().activeInstanceId,
      )!;
      const ptoResp = await server.handleJsonRpcRequest({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "capsule_pto_tune",
          arguments: {
            mode: "irpgo_thinlto_split",
            executionMode: "dry_run",
          },
        },
      });
      const ptoData = JSON.parse((ptoResp?.result as { content: Array<{ text: string }> }).content[0].text) as {
        activeInstance: { engineFlavor: string; lastReplacedFromBinary: string | null };
        ptoReceipt: {
          branchMissReductionPct: number | null;
          cflagsProfile: string;
          promotionBlocked: boolean;
          promotionVerdict: string;
          benchReport: {
            provenance: Record<string, unknown> & { mode: string };
            comparisons_vs_baseline: Record<string, unknown>;
          } | null;
          evalReceipt: {
            passed: boolean;
            status: string;
            provenance: { evaluation_mode?: string };
            gates: { state: string };
          } | null;
        };
      };
      assert.equal(ptoData.ptoReceipt.branchMissReductionPct, null);
      assert.equal(ptoData.ptoReceipt.cflagsProfile.includes("-O3"), true);
      assert.equal(ptoData.ptoReceipt.promotionBlocked, true);
      assert.equal(ptoData.ptoReceipt.promotionVerdict, "REJECTED_NON_LIVE_MODE");
      assert.equal(ptoData.ptoReceipt.benchReport?.provenance.mode, "advisory");
      assert.equal("mode_reason" in (ptoData.ptoReceipt.benchReport?.provenance ?? {}), false);
      assert.deepEqual(ptoData.ptoReceipt.benchReport?.comparisons_vs_baseline, {});
      assert.equal(ptoData.ptoReceipt.evalReceipt?.passed, false);
      assert.equal(ptoData.ptoReceipt.evalReceipt?.status, "rejected");
      assert.equal(ptoData.ptoReceipt.evalReceipt?.provenance.evaluation_mode, "advisory:dry_run");
      assert.equal(ptoData.ptoReceipt.evalReceipt?.gates.state, "sealed");
      assert.equal(ptoData.activeInstance.engineFlavor, beforePtoInst.engineFlavor);
      assert.equal(ptoData.activeInstance.lastReplacedFromBinary, beforePtoInst.lastReplacedFromBinary);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe("Tier 3: Standardized Multi-Agent Bootstrap CLI (agent_bootstrap.ts)", () => {
  it("scaffolds .ctx-capsule/ and writes agent configs for pi, claude, antigravity, opencode, codex, copilot, and weftd", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-init-"));
    try {
      const initRes = await runAgentBootstrapInit({
        targetDir: tmpRoot,
        agents: ALL_BOOTSTRAP_AGENTS,
        modelId: "deepseek-v4.1-1017-ud-q4kxl",
        presetId: "ds41-1017-np1-512k-max-speed",
        port: 8080,
      });

      assert.equal(initRes.isOk(), true);
      if (!initRes.isOk()) return;

      const receipt = initRes.value;
      assert.equal(receipt.activeModelId, "deepseek-v4.1-1017-ud-q4kxl");
      assert.equal(receipt.activeTemplateId, "ds41-1017-np1-512k-max-speed");
      assert.equal(receipt.configuredAgents.length, 7);

      const expectedPaths = [
        ".ctx-capsule/config.toml",
        ".ctx-capsule/templates/ds41-1017-np1-512k-max-speed.toml",
        ".pi/provider-capsule.json",
        ".pi/extensions/ctx-capsule.json",
        ".mcp.json",
        "opencode.json",
        ".codex/config.toml",
        ".github/copilot-capsule.json",
        ".weft/capsule-bridge.json",
      ];

      for (const rel of expectedPaths) {
        const full = path.join(tmpRoot, rel);
        const st = await fs.stat(full);
        assert.equal(st.isFile(), true, `Expected bootstrapped file at ${rel}`);
      }

      // Verify .mcp.json content
      const mcpJson = JSON.parse(await fs.readFile(path.join(tmpRoot, ".mcp.json"), "utf8")) as {
        mcpServers: Record<string, { command: string }>;
      };
      assert.equal(mcpJson.mcpServers["ctx-capsule"].command, "ctx-capsule-mcp");

      // Verify CLI `ctx-capsule init` invocation
      const cliOut: string[] = [];
      const code = await runCapsuleCli({
        argv: [
          "init",
          "--target",
          tmpRoot,
          "--agents",
          "pi,claude,opencode,weftd",
          "--preset",
          "coding_pinpoint",
        ],
        workspaceRoot: tmpRoot,
        stdout: (line) => cliOut.push(line),
      });
      assert.equal(code, 0);
      const parsedCli = JSON.parse(cliOut.join("\n")) as { activeTemplateId: string };
      assert.equal(parsedCli.activeTemplateId, "coding_pinpoint");
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe("Interactive Pi-TUI Component Rendering & Mouse/Keyboard Hit Testing", () => {
  it("renders exact 136-column and 88-column adaptive TUI frames and dispatches mouse click and wheel events", () => {
    const state = createInitialControlState();
    const comp = new CapsulePiTuiComponent({ initialState: state });
    const lines = comp.render(136);
    assert.equal(lines.length > 20, true);
    for (const line of lines) {
      assert.equal(visibleWidth(line), 136);
    }

    const narrowLines = comp.render(88);
    assert.equal(narrowLines.length > 20, true);
    for (const line of narrowLines) {
      assert.equal(visibleWidth(line), 88);
    }

    comp.render(136);
    const snap = comp.getLastSnapshot();
    const tab2Region = snap.mouseRegions.find((r) => r.id === "tab:llama_fleet");
    assert.notEqual(tab2Region, undefined);
    if (tab2Region) {
      const hit = hitTestMouseRegions(snap.mouseRegions, tab2Region.x0 + 1, tab2Region.y0);
      assert.equal(hit?.id, "tab:llama_fleet");
    }
  });

  it("provides non-empty choiceDescriptions for every variant of all 49 settings and passes the Playwright-for-TUI DevTools & Screencast audit", async () => {
    assert.equal(SETTINGS_SCHEMA.length, 49);
    let totalVariantsCount = 0;
    for (const opt of SETTINGS_SCHEMA) {
      assert.equal(opt.choices.length > 0, true, `Option ${opt.key} must have choices`);
      for (const choice of opt.choices) {
        totalVariantsCount++;
        const desc = opt.choiceDescriptions[choice];
        assert.equal(
          typeof desc === "string" && desc.trim().length >= 16,
          true,
          `Missing or short choiceDescription for ${opt.key} -> ${choice}`,
        );
      }
    }
    assert.equal(totalVariantsCount >= 140, true);

    const inlineGraphics = auditPiTuiInlineGraphics();
    assert.equal(inlineGraphics.length, 7);
    for (const entry of inlineGraphics) {
      assert.equal(entry.pngBase64Length > 500, true);
      assert.equal(entry.kittyValidApc, true);
      assert.equal(entry.iterm2ValidOsc, true);
    }

    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "capsule-screencast-"));
    try {
      const castPath = path.join(tmpRoot, "ctx_capsule_test.cast");
      const htmlPath = path.join(tmpRoot, "ctx_capsule_test.html");
      const jsonPath = path.join(tmpRoot, "ctx_capsule_test.audit.json");
      const comp = new CapsulePiTuiComponent({ initialState: createInitialControlState() });

      const auditRes = await runComprehensiveTuiScreencastAndAudit({
        component: comp,
        castOutputPath: castPath,
        htmlOutputPath: htmlPath,
        jsonReportPath: jsonPath,
      });
      assert.equal(auditRes.isOk(), true);
      if (auditRes.isOk()) {
        const rep = auditRes.value;
        assert.equal(rep.categoriesAudited, 7);
        assert.equal(rep.totalSettingsAudited, 49);
        assert.equal(rep.totalVariantsCycledAndVerified, totalVariantsCount);
        assert.equal(rep.helpModalVerified, true);
        assert.equal(rep.responsive88ColVerified, true);
        assert.deepEqual(rep.geometryViolations, []);
        assert.deepEqual(rep.explanationViolations, []);
      }
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("renders emil MoE cache v3-elastic, auto_share, and Dec 2026 DFlash2 CLI args cleanly", () => {
    const state = createInitialControlState();
    const qwen4 = BUILTIN_MODELS.find((m) => m.id === "qwen4-35b-a3b-iq4kt-npmc");
    assert.ok(qwen4, "qwen4-35b-a3b-iq4kt-npmc must exist in BUILTIN_MODELS");
    const glm53 = BUILTIN_MODELS.find((m) => m.id === "glm-5.3-flash-ud-q2kxl");
    assert.ok(glm53, "glm-5.3-flash-ud-q2kxl must exist in BUILTIN_MODELS");
    const ds41 = BUILTIN_MODELS.find((m) => m.id === "deepseek-v4.1-1214-ud-iq1s");
    assert.ok(ds41, "deepseek-v4.1-1214-ud-iq1s must exist in BUILTIN_MODELS");
    const inst = { ...state.instances[0], modelId: qwen4.id };
    const defaultQwen4Cli = buildLlamaServerCliArgs(qwen4, inst, {
      ...qwen4.recommendedSettings,
      moe_cache_elastic: "on",
    });
    assert.equal(defaultQwen4Cli.includes("--moe-vram-cache-gb"), true);
    assert.equal(defaultQwen4Cli.includes("--moe-vram-headroom-gb"), true);
    assert.equal(defaultQwen4Cli.includes("--moe-cache-policy"), true);
    assert.equal(defaultQwen4Cli.includes("classlru"), true);
    assert.equal(defaultQwen4Cli.includes("--moe-vram-cache-cpu-share"), true);
    assert.equal(defaultQwen4Cli.includes("auto"), true);
    assert.equal(defaultQwen4Cli.includes("--moe-cache-elastic"), true);
    assert.equal(defaultQwen4Cli.includes("dflash:n_max=4"), false);

    const optInDflashCli = buildLlamaServerCliArgs(qwen4, inst, {
      ...qwen4.recommendedSettings,
      spec_type: "dflash",
    });
    assert.equal(optInDflashCli.includes("dflash:n_max=4"), true);
    assert.equal(optInDflashCli.includes("--spec-autotune"), true);

    assert.equal(glm53.architecture.includes("glm5next"), true);
    assert.equal(glm53.parameterScale, "320B Total / 18B Active");
    const glmCli = buildLlamaServerCliArgs(glm53, { ...inst, modelId: glm53.id }, glm53.recommendedSettings);
    assert.equal(glmCli.includes("-dsa"), true);
    assert.equal(glmCli.includes("dflash:n_max=4"), false);

    const dsCli = buildLlamaServerCliArgs(ds41, { ...inst, modelId: ds41.id }, ds41.recommendedSettings);
    assert.equal(dsCli.includes("--defer-ple"), true);
    assert.equal(dsCli.includes("dspark:n_max=6,n_min=1"), true);
    assert.equal(dsCli[dsCli.indexOf("-ctk") + 1], "iq4_nl");
    assert.equal(dsCli[dsCli.indexOf("-ctv") + 1], "q8_0");
  });
});

describe("M5.1 Privacy Defaults, TOML Edge Cases & P1 Hardening Regressions", () => {
  it("resolves portable DEFAULT_MODEL_ROOT with LLAMA_MODEL_ROOT, CTX_CAPSULE_MODEL_ROOT, and resolved.model_root precedence", () => {
    assert.equal(DEFAULT_MODEL_ROOT, "./models");
    assert.equal(DEFAULT_MODEL_ROOT.includes(["/", "ho", "me", "/"].join("")), false);

    const prevLlama = process.env.LLAMA_MODEL_ROOT;
    const prevCapsule = process.env.CTX_CAPSULE_MODEL_ROOT;
    try {
      delete process.env.LLAMA_MODEL_ROOT;
      delete process.env.CTX_CAPSULE_MODEL_ROOT;

      const state = createInitialControlState();
      const qwen = state.models.find((m) => m.id === "qwen38_27b")!;
      const ds = state.models.find((m) => m.id === "deepseek-v4.1-1017-ud-q4kxl")!;

      // Default portable root avoids models/models/ duplication
      assert.equal(
        resolveModelFilePath(qwen.primaryPath, {}),
        "./models/Qwen3.8-27B-GGUF/Qwen3.8-27B-UD-Q4_K_XL.gguf",
      );
      assert.equal(
        resolveModelFilePath(ds.primaryPath, {}),
        "./models/DeepSeek-V4.1-Flash-1017/UD-Q4_K_XL/DeepSeek-V4.1-Flash-1017-UD-Q4_K_XL-00001-of-00009.gguf",
      );
      // Absolute primaryPath passes through verbatim
      assert.equal(resolveModelFilePath("/opt/models/custom.gguf", {}), "/opt/models/custom.gguf");

      // CTX_CAPSULE_MODEL_ROOT fallback
      process.env.CTX_CAPSULE_MODEL_ROOT = "/srv/capsule-models";
      assert.equal(
        resolveModelFilePath(ds.primaryPath, {}),
        "/srv/capsule-models/DeepSeek-V4.1-Flash-1017/UD-Q4_K_XL/DeepSeek-V4.1-Flash-1017-UD-Q4_K_XL-00001-of-00009.gguf",
      );

      // LLAMA_MODEL_ROOT overrides CTX_CAPSULE_MODEL_ROOT
      process.env.LLAMA_MODEL_ROOT = "/srv/llama-models";
      const argsFromEnv = buildLlamaServerCliArgs(ds, state.instances[0], state.settingsValues);
      const mIdx = argsFromEnv.indexOf("-m");
      assert.equal(
        argsFromEnv[mIdx + 1],
        "/srv/llama-models/DeepSeek-V4.1-Flash-1017/UD-Q4_K_XL/DeepSeek-V4.1-Flash-1017-UD-Q4_K_XL-00001-of-00009.gguf",
      );

      // resolved.model_root has highest precedence over env vars
      const argsFromResolved = buildLlamaServerCliArgs(ds, state.instances[0], {
        ...state.settingsValues,
        model_root: "/mnt/fast-nvme",
      });
      assert.equal(
        argsFromResolved[argsFromResolved.indexOf("-m") + 1],
        "/mnt/fast-nvme/DeepSeek-V4.1-Flash-1017/UD-Q4_K_XL/DeepSeek-V4.1-Flash-1017-UD-Q4_K_XL-00001-of-00009.gguf",
      );

      // Filesystem root "/" and "///" must not collapse to "."
      assert.equal(resolveModelFilePath("foo.gguf", { model_root: "/" }), "/foo.gguf");
      assert.equal(
        resolveModelFilePath(qwen.primaryPath, { model_root: "/" }),
        "/models/Qwen3.8-27B-GGUF/Qwen3.8-27B-UD-Q4_K_XL.gguf",
      );
      assert.equal(resolveModelFilePath("foo.gguf", { model_root: "///" }), "/foo.gguf");
    } finally {
      if (prevLlama === undefined) {
        delete process.env.LLAMA_MODEL_ROOT;
      } else {
        process.env.LLAMA_MODEL_ROOT = prevLlama;
      }
      if (prevCapsule === undefined) {
        delete process.env.CTX_CAPSULE_MODEL_ROOT;
      } else {
        process.env.CTX_CAPSULE_MODEL_ROOT = prevCapsule;
      }
    }
  });

  it("emits clean hardwareByProfile storage_topology TOML and round-trips through parseLayeredTomlDocument", () => {
    const state = createInitialControlState();
    const bundleRes = compileHierarchicalTomlBundle(state);
    assert.equal(bundleRes.isOk(), true);
    if (!bundleRes.isOk()) return;

    const epycToml = bundleRes.value.hardwareByProfile.epyc_milan_rtx4090;
    assert.equal(typeof epycToml, "string");
    assert.equal(epycToml.includes(["lava", "pool"].join("")), false);

    const parsed = parseLayeredTomlDocument("hardware/epyc_milan_rtx4090.toml", epycToml);
    assert.equal(parsed.isOk(), true);
    if (parsed.isOk()) {
      assert.equal(
        parsed.value.hardware.storage_topology,
        "NVMe Gen4 Direct I/O + OpenZFS NVMe Pool + 2 MiB HugeTLB",
      );
    }
  });

  it("preserves # inside double-quoted TOML values and unescapes backslash/quote sequences in single pass", () => {
    const sample = [
      "[test]",
      'note = "fix #42 with \\"quoted\\" #tag" # trailing comment',
      'regex = "^blk\\\\..*\\\\.ffn_.*_exps.*=CPU"',
      'escaped_end = "path\\\\"',
      'multiline = "line1\\nline2\\tindented"',
    ].join("\n");

    const parsed = parseLayeredTomlDocument("quote-test.toml", sample);
    assert.equal(parsed.isOk(), true);
    if (parsed.isOk()) {
      assert.equal(parsed.value.test.note, 'fix #42 with "quoted" #tag');
      assert.equal(parsed.value.test.regex, "^blk\\..*\\.ffn_.*_exps.*=CPU");
      assert.equal(parsed.value.test.escaped_end, "path\\");
      assert.equal(parsed.value.test.multiline, "line1\nline2\tindented");
    }
  });

  it("prevents SwitchActiveModel Layer-4 clobbering of model-specific keys and default template overrides", () => {
    const initial = createInitialControlState();
    assert.equal(initial.activeModelId, "deepseek_v41_flash");
    assert.equal(initial.settingsValues.mla_mode, "2");
    assert.equal(initial.settingsValues.capsule_filter, "fuse8_simhash64");

    const switched = transition(initial, {
      _tag: "SwitchActiveModel",
      modelId: Branded.unsafeModelId("leanstral_119b"),
    });
    assert.equal(switched.isOk(), true);
    if (!switched.isOk()) return;

    const next = switched.value.state;
    assert.equal(next.activeModelId, "leanstral_119b");
    assert.equal(next.activeTemplateId, "deep_formal_audit");
    // Stale DeepSeek-only keys must not persist
    assert.equal(Object.hasOwn(next.settingsValues, "mla_mode"), false);
    assert.equal(Object.hasOwn(next.settingsValues, "draft_model_path"), false);
    // New model + default template overrides must apply cleanly
    assert.equal(next.settingsValues.override_tensor, "exps=CPU");
    assert.equal(next.settingsValues.temp, "0.0");
    assert.equal(next.settingsValues.evidence_keep_ratio, "35%");
    assert.equal(next.settingsValues.capsule_filter, "fuse16_simhash64");
    assert.equal(next.settingsValues.evidence_strategy, "maxsim_exact_cover");
  });

  it("displays updated inplace_handover_mode in TUI fleet footer", () => {
    const initial = createInitialControlState();
    const updated = transition(initial, {
      _tag: "SetSettingValue",
      key: "inplace_handover_mode",
      value: "zero_downtime_shadow",
    });
    assert.equal(updated.isOk(), true);
    if (!updated.isOk()) return;

    const snap = renderCapsuleFrameSnapshot(updated.value.state, 136);
    const joined = snap.lines.join("\n");
    assert.equal(joined.includes("Handover: zero_downtime_shadow"), true);
  });

  it("aligns MultiAgentSdkBridgeAdapter headers, evidence params, and thinking_effort budgets with schema", async () => {
    const adapter = new MultiAgentSdkBridgeAdapter({ outputDir: null });
    const state = createInitialControlState();
    const inst = state.instances[0];

    const resBalanced = await adapter.syncHarnesses(["pi"], inst, {
      ...state.settingsValues,
      capsule_filter: "fuse16_simhash64",
      evidence_strategy: "code_pinpoint",
      evidence_chunk_tokens: "140",
      evidence_top_k: "16",
      evidence_symbol_boost: "3.5",
      evidence_chunk_expansion: "1",
      thinking_effort: "balanced",
    });
    assert.equal(resBalanced.isOk(), true);
    if (resBalanced.isOk()) {
      const art = resBalanced.value.artifacts[0];
      assert.equal(art.headers["X-Evidence-Filter"], "true");
      assert.equal(art.headers["X-Evidence-Chunk-Tokens"], "140");
      assert.equal(art.headers["X-Evidence-Top-K"], "16");
      assert.equal(art.headers["X-Evidence-Symbol-Boost"], "3.5");
      assert.equal(art.headers["X-Evidence-Chunk-Expansion"], "1");
      const parsed = JSON.parse(art.payloadPreview) as { reasoning_budget: number };
      assert.equal(parsed.reasoning_budget, 4096);
    }

    const resDisabledByStrategy = await adapter.syncHarnesses(["pi"], inst, {
      ...state.settingsValues,
      capsule_filter: "fuse8_simhash64",
      evidence_strategy: "off",
      thinking_effort: "fast_direct",
    });
    assert.equal(resDisabledByStrategy.isOk(), true);
    if (resDisabledByStrategy.isOk()) {
      const art = resDisabledByStrategy.value.artifacts[0];
      assert.equal(art.headers["X-Evidence-Filter"], "false");
      const parsed = JSON.parse(art.payloadPreview) as { reasoning_budget: number };
      assert.equal(parsed.reasoning_budget, 0);
    }

    const resDisabledByFilter = await adapter.syncHarnesses(["pi"], inst, {
      ...state.settingsValues,
      capsule_filter: "none",
      evidence_strategy: "maxsim_exact_cover",
    });
    assert.equal(resDisabledByFilter.isOk(), true);
    if (resDisabledByFilter.isOk()) {
      assert.equal(resDisabledByFilter.value.artifacts[0].headers["X-Evidence-Filter"], "false");
    }
  });

  it("propagates interpretEffects errors from MCP capsule_switch_preset", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-mcp-err-"));
    try {
      const blockingFile = path.join(tmpRoot, "not-a-directory");
      await fs.writeFile(blockingFile, "blocker", "utf8");
      const server = new CtxCapsuleMcpServer({
        workspaceRoot: blockingFile,
        processMode: "dry_run",
      });
      const res = await server.callTool("capsule_switch_preset", {
        modelId: "qwen38_27b",
      });
      assert.equal(res.isError, true);
      assert.match(res.content[0].text, /FileIoError/);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("returns FileIoError Result instead of throwing when BenchLabAdapter artifact write fails", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-bench-err-"));
    try {
      const blockingFile = path.join(tmpRoot, "file-as-dir");
      await fs.writeFile(blockingFile, "not a dir", "utf8");
      const baseBin = path.join(tmpRoot, "base");
      const varBin = path.join(tmpRoot, "var");
      await fs.writeFile(baseBin, "base", "utf8");
      await fs.writeFile(varBin, "var", "utf8");

      const adapter = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: blockingFile,
        probeSlotFn: async ({ arm }) => ({
          raw_value: arm === "variant_1" ? 120 : 100,
          parity_passed: true,
        }),
      });
      const res = await adapter.runInterleavedAaBenchmark({
        executionMode: "live",
        toolchain: "clang21_lld_znver3",
        cflagsProfile: "-O3",
        baselineBinaryPath: baseBin,
        variantBinaryPath: varBin,
        reps: 5,
        regime: "stochastic_wall_r5",
      });
      assert.equal(res.isErr(), true);
      if (res.isErr()) {
        assert.equal(res.error._tag, "FileIoError");
      }
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("validates --port, --save-template, --tab, tune, and missing CLI argument values", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-cli-val-"));
    try {
      const badInitPort = await runAgentBootstrapInit({
        targetDir: tmpRoot,
        port: Number.NaN,
      });
      assert.equal(badInitPort.isErr(), true);

      const cases: string[][] = [
        ["init", "--port", "abc"],
        ["init", "--port"],
        ["--port", "80"],
        ["--port", "8081", "--render-once"],
        ["--port"],
        ["--save-template", "../../escape"],
        ["--save-template", "..", "--render-once"],
        ["--save-template"],
        ["--reps"],
        ["--reps", "2", "pto"],
        ["--regime"],
        ["--baseline-binary"],
        ["--tab", "abc"],
        ["tune", "nonexistent_key=1"],
        ["tune", "thinking_effort=bogus_choice"],
        ["preset", "no_such_preset"],
        ["pto", "bogus_pto_mode"],
        ["--pto-optimize", "bogus_pto_mode"],
        ["--replace-instance", "bogus_flavor"],
        ["launch", "no_such_model"],
      ];
      for (const argv of cases) {
        const out: string[] = [];
        const code = await runCapsuleCli({
          argv,
          workspaceRoot: tmpRoot,
          processMode: "dry_run",
          stdout: (l) => out.push(l),
        });
        assert.equal(code, 1, `Expected exit 1 for argv=${JSON.stringify(argv)}`);
        assert.equal(
          out.some((l) => l.includes("ERROR:")),
          true,
          `Expected ERROR output for argv=${JSON.stringify(argv)}`,
        );
      }

      // Failed preset/tune must not write stale exported TOML or SDK files
      await assert.rejects(() => fs.stat(path.join(tmpRoot, "scripts/configs/models.toml")));
      await assert.rejects(() => fs.stat(path.join(tmpRoot, "tools/ctx-capsule/exports/sdks")));
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("rejects dot/dotdot path-traversal IDs while preserving single-dot model IDs", () => {
    for (const bad of [".", "..", "...", "..foo", "foo..bar", ".hidden", "foo.", "a"]) {
      assert.equal(Branded.templateId(bad).isErr(), true, `templateId(${bad}) should fail`);
      assert.equal(Branded.modelId(bad).isErr(), true, `modelId(${bad}) should fail`);
      assert.equal(Branded.profileId(bad).isErr(), true, `profileId(${bad}) should fail`);
      assert.equal(Branded.instanceId(bad).isErr(), true, `instanceId(${bad}) should fail`);
    }
    assert.equal(Branded.modelId("deepseek-v4.1-1017-ud-q4kxl").isOk(), true);
  });

  it("validates SetSettingValue choices and keeps instance_port synced with activeInstance.port", () => {
    const initial = createInitialControlState();

    // Invalid choice on discrete schema key is rejected
    const badChoice = transition(initial, {
      _tag: "SetSettingValue",
      key: "thinking_effort",
      value: "bogus_choice",
    });
    assert.equal(badChoice.isErr(), true);
    if (badChoice.isErr()) {
      assert.equal(badChoice.error._tag, "ValidationError");
    }

    // Port conflict against another instance is rejected
    const conflictPort = transition(initial, {
      _tag: "SetSettingValue",
      key: "instance_port",
      value: "8081",
    });
    assert.equal(conflictPort.isErr(), true);
    if (conflictPort.isErr()) {
      assert.equal(conflictPort.error._tag, "PortConflictError");
    }

    // Invalid port strings are rejected
    for (const badPort of ["abc", "80", "8080.5"]) {
      const badPortRes = transition(initial, {
        _tag: "SetSettingValue",
        key: "instance_port",
        value: badPort,
      });
      assert.equal(badPortRes.isErr(), true, `Expected error for port '${badPort}'`);
    }

    // Valid non-conflicting port updates both settingsValues.instance_port and activeInstance.port
    const updatedRes = transition(initial, {
      _tag: "SetSettingValue",
      key: "instance_port",
      value: "8099",
    });
    assert.equal(updatedRes.isOk(), true);
    if (!updatedRes.isOk()) return;

    const updated = updatedRes.value.state;
    const activeInst = updated.instances.find((i) => i.id === updated.activeInstanceId)!;
    assert.equal(updated.settingsValues.instance_port, "8099");
    assert.equal(activeInst.port, 8099);

    const activeModel = updated.models.find((m) => m.id === updated.activeModelId)!;
    const cliArgs = buildLlamaServerCliArgs(activeModel, activeInst, updated.settingsValues);
    const portIdx = cliArgs.indexOf("--port");
    assert.equal(cliArgs[portIdx + 1], "8099");

    // Preserved across SwitchActiveModel
    const switchedRes = transition(updated, {
      _tag: "SwitchActiveModel",
      modelId: Branded.unsafeModelId("leanstral_119b"),
    });
    assert.equal(switchedRes.isOk(), true);
    if (!switchedRes.isOk()) return;
    const switched = switchedRes.value.state;
    const switchedInst = switched.instances.find((i) => i.id === switched.activeInstanceId)!;
    assert.equal(switched.settingsValues.instance_port, "8099");
    assert.equal(switchedInst.port, 8099);

    // CycleCurrentSetting on instance_port skips conflicting 8081/8082
    const fleetCatRes = transition(initial, {
      _tag: "SelectCategory",
      category: "llama_fleet",
    });
    assert.equal(fleetCatRes.isOk(), true);
    if (!fleetCatRes.isOk()) return;
    const fleetCatState = fleetCatRes.value.state;
    const portRowIdx = SETTINGS_SCHEMA.filter((s) => s.category === "llama_fleet").findIndex(
      (s) => s.key === "instance_port",
    );
    const portRowRes = transition(fleetCatState, {
      _tag: "SelectRowIndex",
      rowIndex: portRowIdx,
    });
    assert.equal(portRowRes.isOk(), true);
    if (!portRowRes.isOk()) return;
    const cycled1 = transition(portRowRes.value.state, { _tag: "CycleCurrentSetting", delta: 1 });
    assert.equal(cycled1.isOk(), true);
    if (cycled1.isOk()) {
      assert.equal(cycled1.value.state.settingsValues.instance_port, "8083");
      const instAfterCycle = cycled1.value.state.instances.find(
        (i) => i.id === cycled1.value.state.activeInstanceId,
      )!;
      assert.equal(instAfterCycle.port, 8083);
    }

    // ResetCurrentCategoryDefaults keeps activeInstance.port and settingsValues.instance_port synced
    const updatedFleetRes = transition(updated, {
      _tag: "SelectCategory",
      category: "llama_fleet",
    });
    assert.equal(updatedFleetRes.isOk(), true);
    if (!updatedFleetRes.isOk()) return;
    const resetPrimary = transition(updatedFleetRes.value.state, {
      _tag: "ResetCurrentCategoryDefaults",
    });
    assert.equal(resetPrimary.isOk(), true);
    if (resetPrimary.isOk()) {
      assert.equal(resetPrimary.value.state.settingsValues.instance_port, "8080");
      const instReset = resetPrimary.value.state.instances.find(
        (i) => i.id === resetPrimary.value.state.activeInstanceId,
      )!;
      assert.equal(instReset.port, 8080);
    }

    const fastSelectedRes = transition(initial, {
      _tag: "SelectActiveInstance",
      instanceId: Branded.unsafeInstanceId("llama-fast-8081"),
    });
    assert.equal(fastSelectedRes.isOk(), true);
    if (!fastSelectedRes.isOk()) return;
    const fastFleetRes = transition(fastSelectedRes.value.state, {
      _tag: "SelectCategory",
      category: "llama_fleet",
    });
    assert.equal(fastFleetRes.isOk(), true);
    if (!fastFleetRes.isOk()) return;
    const resetFast = transition(fastFleetRes.value.state, {
      _tag: "ResetCurrentCategoryDefaults",
    });
    assert.equal(resetFast.isOk(), true);
    if (resetFast.isOk()) {
      assert.equal(resetFast.value.state.settingsValues.instance_port, "8081");
      const instFast = resetFast.value.state.instances.find(
        (i) => i.id === resetFast.value.state.activeInstanceId,
      )!;
      assert.equal(instFast.port, 8081);
    }
  });
});
