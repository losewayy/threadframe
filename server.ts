import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/server";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { renderFallbackMarkdown, formatLayoutSummary, measureLayout } from "./src/schema/fallback.js";
import { choiceAssignmentIssues } from "./src/schema/uiSpec.js";
import type { UiSpec } from "./src/schema/uiSpec.js";
import { detectClientAdapter } from "./src/clientAdapter.js";
import { injectStandaloneHtml } from "./src/export.js";
import { writeEmbedFile } from "./src/embedFile.js";
import { SVG_EXAMPLES, RECIPES, MARKUP_RECIPES } from "./src/examples.js";
import { VERSION } from "./src/version.js";
import { CalculatorInputSchema, DecisionInputSchema, DiagramInputSchema, compileCalculator, compileDecision, compileDiagram } from "./src/compile.js";
import { SnapshotSchema, readSnapshot, writeSnapshot } from "./src/snapshot.js";
import { resolveSafeFilePath } from "./src/pathSafety.js";
import { compileMarkup, MarkupInputSchema } from "./src/schema/markup.js";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const UI_BUNDLE_PATH = path.resolve(THIS_DIR, import.meta.url.endsWith(".ts") ? "dist/mcp-app.html" : "mcp-app.html");
export const UI_RESOURCE_URI = "ui://threadframe/view.html";

/**
 * Reads the compiled single-file HTML bundle from dist/mcp-app.html.
 */
export async function readUiBundleHtml(): Promise<string> {
  return fs.readFile(UI_BUNDLE_PATH, "utf-8");
}

/**
 * Creates a configured MCP server exposing streaming ThreadFrame tools and ui:// resources.
 */
export function createServer(options: { localStdio?: boolean } = {}): McpServer {
  const server = new McpServer(
    {
      name: "threadframe",
      version: VERSION,
    },
    {
      instructions: [
        "Render a compact interactive ThreadFrame card (~450px height) whenever 1D static text breaks down: coupled inputs or KPI/bar dashboards (present_calculator), multi-criteria option comparisons with optional numeric bars (present_decision), non-linear 2D topologies or timelines (present_diagram), or latency/benchmark bar comparisons, parameter curves, sortable/bar tables, and custom layouts (render_markup).",
        "Stay text-only whenever linear prose or code is already optimal, such as single-fact Q&A, sequential steps, or isolated debugging.",
        "Keep detailed reasoning in surrounding prose instead of cramming text into the card. Native MCP Apps clients omit embedPath; embedded-HTML hosts pass embedPath via local --stdio; pass statePath only for local --stdio persistence across turns and read it later with read_threadframe_state.",
      ].join(" "),
    },
  );

  const embedPathSchema = z.string().optional().describe(
    "Optional local .html output path for non-MCP-Apps embedded hosts. Only local --stdio may write files. Native MCP Apps clients should omit this.",
  );
  const respond = async (spec: UiSpec, embedPath?: string) => {
    const issues = choiceAssignmentIssues(spec.blocks);
    if (issues.length) {
      return { isError: true, content: [{ type: "text" as const, text: `Invalid ThreadFrame spec:\n- ${issues.join("\n- ")}` }] };
    }
    const mode = detectClientAdapter(server.server.getClientVersion(), server.server.getClientCapabilities(), process.env.THREADFRAME_HOST);
    const snapshotActions = (spec.actions ?? []).filter((action) => action.kind === "save_state" || action.statePath !== undefined);
    if (snapshotActions.length) {
      for (const action of snapshotActions) {
        try {
          if (!action.statePath) throw new Error("save_state actions need a statePath");
          resolveSafeFilePath(action.statePath, ".json");
        } catch (error) {
          return { isError: true, content: [{ type: "text" as const, text: `Invalid statePath: ${(error as Error).message}` }] };
        }
      }
      if (!options.localStdio || mode !== "mcp-apps") {
        return {
          isError: true,
          content: [{ type: "text" as const, text: "statePath is only supported for MCP Apps clients over local --stdio. Omit statePath for Antigravity/embedded or Markdown clients, which fall back to copying the summary." }],
        };
      }
    }
    const markdown = renderFallbackMarkdown(spec);
    const layoutMetrics = measureLayout(spec);
    const layout = formatLayoutSummary(spec, layoutMetrics);
    const structuredSpec: UiSpec = { ...spec, layout: layoutMetrics };
    if (mode === "mcp-apps") return { content: [{ type: "text" as const, text: `${markdown}\n\n${layout}` }], structuredContent: structuredSpec };
    let hint = `Client mode: ${mode}. Markdown fallback returned.`;
    if (embedPath !== undefined) {
      try {
        if (!options.localStdio) throw new Error("embedPath writes are only allowed in local --stdio mode, never over HTTP");
        const html = injectStandaloneHtml(await readUiBundleHtml(), structuredSpec, { embed: true });
        const uri = await writeEmbedFile(embedPath, html, true);
        hint = `Client mode: ${mode}. Embed HTML written: ${uri}`;
      } catch (error) {
        return { isError: true, content: [{ type: "text" as const, text: `${markdown}\n\n${layout}\n\nEmbed export failed: ${(error as Error).message}` }] };
      }
    } else if (mode === "antigravity") hint += " Pass embedPath with an artifact .html path through local --stdio to generate an embedded page.";
    return { content: [{ type: "text" as const, text: `${markdown}\n\n${layout}\n\n${hint}` }], structuredContent: structuredSpec };
  };

  const compileError = (issues: string[]) => ({
    isError: true as const,
    content: [{ type: "text" as const, text: `ThreadFrame could not build this card:\n- ${issues.join("\n- ")}` }],
  });

  registerAppTool(
    server,
    "render_markup",
    {
      title: "Render ThreadFrame from Markup",
      description: [
        'Use for custom interactive cards: latency/benchmark bar comparisons, parameter-linked curves, sortable tables with inline bars, or flexible multi-block layouts.',
        "Do not call for factual Q&A, a single command output, or isolated error debugging.",
        'Comparison bar example: <chart unit="ms" better="low" baseline="min"><bar label="Triton" value={1.8}/><bar label="PyTorch" value={4.5}/></chart> (add series="FP8" on <bar> for grouped multi-series bars). Horizontal SVG bars: <plot mode="bar" orientation="horizontal" unit="ms"><point label="Kernel A" value={1.8}/><point label="Kernel B" value={4.5}/></plot>.',
        'Data & atom tags: <title>Title</title>, <caption>Note</caption>, <badge tint="success">Ready</badge>, <divider/>, <icon name="arrow-down"/>; <plot mode="line" xVariable="x" xMin={0} xMax={10} baseline><curve label="Y" formula={x * 2}/><point label="Now" xVar="px" yVar="py"/></plot> (also supports mode="pie", "donut", "bar", "scatter"); <bits selectVar="seg"><field label="Sign" bits={1} value="0"/></bits>; <graph selectVar="node"><node id="a" label="A"/><node id="b" label="B"/><edge from="a" to="b"/></graph>; <table><filter key="k" placeholder="Filter"/><column key="k" label="Name" sortable/><column key="ms" label="Latency" unit="ms" bar sortable/><row><cell key="k" value="Item"/><cell key="ms" value={12}/></row></table>.',
        'Linked state & animation: declare derived variables with top-level <var id="total" formula={x * 2}/>; add selectVar="..." on <graph>, <architecture>, <timeline>, <table>, or <bits> so clicking writes the selected id into scope; highlight code/bars dynamically with <code activeLineFormula={step}> or <bar activeFormula={i == step}/>; use <actions><button action="play_var" label="Play" pauseLabel="Pause" var="step" intervalMs={500}/><button action="step_var" label="Next" var="step" delta={1}/><button action="set_var" label="Reset" var="step" value={0}/></actions>.',
        "Nesting rules: <tabs> and <accordion> are top-level only; top-level <box> and <tab>/<section> can contain <grid>, nested <box>, and any leaf block (<chart>, <stats>, <table>, <plot>, <controls>, etc.); a nested <box> inside <box> or <grid> accepts any leaf block (no 3rd-level <box> or nested <grid>).",
        "Value & formula rules: <bar>, <point>, <stat>, and <metric> accept static value={12} OR numeric formula={x * 2}; <stat> formula also accepts strings. No slider is required for static charts.",
        "Quote strings; put numbers, booleans, and formulas in braces. Text supports **bold**, inline code, and live {expressions} over control IDs. No JavaScript, HTML, CSS, or event attributes.",
        "Aim for ~450px in chat and keep long explanations in the reply. Read threadframe://examples/markup if MCP resources are available. Supply statePath only for local --stdio MCP Apps, or embedPath for a local HTML embed.",
      ].join(" "),
      inputSchema: MarkupInputSchema.extend({ embedPath: embedPathSchema }),
      _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
    },
    async ({ embedPath, ...input }) => {
      const compiled = compileMarkup(input);
      return compiled.ok ? respond(compiled.spec, embedPath) : compileError(compiled.issues);
    },
  );

  registerAppTool(
    server,
    "present_calculator",
    {
      title: "Present Tunable Calculator",
      description:
        'Use for tunable sizing/budget calculators OR static KPI/comparison bar dashboards. Renders sliders, toggles, and selects (optional: omit inputs for static bar comparisons) with live metrics, comparison bars (supports baseline="min"|"max"|"first", better="low"|"high", unit, target), and a copyable template. Keep it compact; large sets fold into tabs automatically. Inputs are flat: id is optional, slider defaults to min 0 max 100 step 1, select requires options, metrics and bars accept numeric formulas or static bar values, and template placeholders use {{id}}. Provide at least one metric or bar. Example: {"title":"Latency comparison","unit":"ms","better":"low","baseline":"min","bars":[{"label":"Triton","value":1.8},{"label":"PyTorch","value":4.5}]}. Pass statePath only in local --stdio mode to add an Apply & remember snapshot action.',
      inputSchema: CalculatorInputSchema.extend({ embedPath: embedPathSchema }),
      _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
    },
    async ({ embedPath, ...input }) => {
      const compiled = compileCalculator(input);
      return compiled.ok ? respond(compiled.spec, embedPath) : compileError(compiled.issues);
    },
  );

  registerAppTool(
    server,
    "present_decision",
    {
      title: "Present Decision Card",
      description:
        'Use when comparing 2-4 concrete options (libraries, architectures, rollout plans) with trade-offs or numeric benchmarks. Builds a comparison matrix (numeric criteria with optional unit and better="low"|"high" automatically render inline comparison bars and highlight winners) plus selectable decision cards with an apply action. criteria values are ordered exactly like options; winner is a 0-based option index (auto-computed for numeric criteria with better); mark at most one option recommended. Example: {"title":"Choose a serving stack","options":[{"label":"llama.cpp","recommended":true},{"label":"vLLM"},{"label":"SGLang"}],"criteria":[{"label":"TTFT Latency","values":[18,32,24],"unit":"ms","better":"low"},{"label":"Single GPU","values":["Native","Heavy","CUDA-focused"],"winner":0}]}. Pass statePath only in local --stdio mode to add a Record decision snapshot action.',
      inputSchema: DecisionInputSchema.extend({ embedPath: embedPathSchema }),
      _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
    },
    async ({ embedPath, ...input }) => {
      const compiled = compileDecision(input);
      return compiled.ok ? respond(compiled.spec, embedPath) : compileError(compiled.issues);
    },
  );

  registerAppTool(
    server,
    "present_diagram",
    {
      title: "Present Auto-Laid Diagram",
      description:
        'Use when explaining a layered call chain, data flow, pipeline, or dependency topology. Provide nodes and directed edges only; coordinates, box sizes, and arrow paths are computed automatically. Do not hand-calculate SVG coordinates for these cases, and do not use this tool for measured charts (use render_markup with <plot> or <chart>). Nodes need stable ids (derived from labels when omitted) and can use a built-in icon name; edges reference ids or labels. Optional inputs declare variables usable by node valueFormula and edge activeFormula to animate paths from sliders or toggles. Cycles are layered safely. Example: {"title":"Request path","nodes":[{"id":"client","label":"Client"},{"id":"api","label":"API","role":"Node"}],"edges":[{"from":"client","to":"api","label":"HTTP"}]}. Pass statePath only in local --stdio mode to add a Remember diagram snapshot action.',
      inputSchema: DiagramInputSchema.extend({ embedPath: embedPathSchema }),
      _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
    },
    async ({ embedPath, ...input }) => {
      const compiled = compileDiagram(input);
      return compiled.ok ? respond(compiled.spec, embedPath) : compileError(compiled.issues);
    },
  );

  registerAppTool(
    server,
    "save_threadframe_state",
    {
      title: "Save ThreadFrame State",
      description:
        "Write a compact snapshot for the next turn. Called by the ThreadFrame UI's explicit Apply & remember action. Available only in local --stdio mode; disabled over HTTP. statePath must be an explicit local .json path without device names, ADS, UNC paths, or symlink components.",
      inputSchema: z.object({ statePath: z.string(), snapshot: SnapshotSchema }),
      _meta: { ui: { resourceUri: UI_RESOURCE_URI, visibility: ["app"] } },
    },
    async ({ statePath, snapshot }) => {
      const mode = detectClientAdapter(server.server.getClientVersion(), server.server.getClientCapabilities(), process.env.THREADFRAME_HOST);
      if (!options.localStdio || mode !== "mcp-apps") {
        return { isError: true, content: [{ type: "text" as const, text: "State snapshots are only allowed for MCP Apps clients over local --stdio, never over HTTP or from embedded/terminal clients" }] };
      }
      try {
        return { content: [{ type: "text" as const, text: `Snapshot saved: ${await writeSnapshot(statePath, snapshot)}` }] };
      } catch (error) {
        return { isError: true, content: [{ type: "text" as const, text: `Snapshot write failed: ${(error as Error).message}` }] };
      }
    },
  );

  server.registerTool(
    "read_threadframe_state",
    {
      title: "Read ThreadFrame State",
      description:
        "Read the latest confirmed ThreadFrame snapshot from an explicitly chosen .json path. Only call when a prior MCP Apps turn passed statePath and the user confirmed Apply & remember. Read-only and available only in local --stdio mode; disabled over HTTP.",
      inputSchema: z.object({ statePath: z.string() }),
    },
    async ({ statePath }) => {
      if (!options.localStdio) {
        return { isError: true, content: [{ type: "text" as const, text: "State snapshots can only be read in local --stdio mode, never over HTTP" }] };
      }
      try {
        const snapshot = await readSnapshot(statePath);
        return { content: [{ type: "text" as const, text: JSON.stringify(snapshot, null, 2) }] };
      } catch (error) {
        return { isError: true, content: [{ type: "text" as const, text: `Snapshot read failed: ${(error as Error).message}` }] };
      }
    },
  );

  server.registerResource("Safe SVG examples", "threadframe://examples/svg", {
    mimeType: "application/json", description: "Editable capacity bar, flow arrows and reactive size examples with controls and formulas.",
  }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(SVG_EXAMPLES) }] }));

  server.registerResource("Shortcut tool recipes", "threadframe://examples/recipes", {
    mimeType: "application/json", description: "Minimal copy-paste inputs for present_calculator, present_decision, and present_diagram.",
  }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(RECIPES) }] }));

  server.registerResource("ThreadFrame markup recipes", "threadframe://examples/markup", {
    mimeType: "application/json", description: "Copyable render_markup inputs for a tinted flow, linked curve, node graph, and sortable table.",
  }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(MARKUP_RECIPES) }],
  }));

  registerAppResource(
    server,
    "ThreadFrame Runtime",
    UI_RESOURCE_URI,
    { mimeType: RESOURCE_MIME_TYPE },
    async () => {
      const html = await readUiBundleHtml();
      return {
        contents: [
          {
            uri: UI_RESOURCE_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
          },
        ],
      };
    },
  );

  return server;
}
