import assert from "node:assert/strict";
import test from "node:test";
import { DiagramInputSchema, compileDiagram } from "../src/compile.js";
import { RECIPES } from "../src/examples.js";
import { curveSegments, curveSummary, sampleCurve } from "../src/runtime/curve.js";
import { evaluateFormula, evaluateNumericFormula, evaluateNumericOrNull, evaluateNumericSample } from "../src/runtime/formula.js";
import { layoutGraph } from "../src/runtime/graphLayout.js";
import {
  filterTableRows, formatCell, resolveCell, sortTableRows, statusValues,
} from "../src/runtime/table.js";
import { renderFallbackMarkdown } from "../src/schema/fallback.js";
import { UiSpecSchema, parsePartialUiSpec } from "../src/schema/uiSpec.js";

function assertDisjoint(boxes: Array<{ x: number; y: number; width: number; height: number }>, width: number, height: number) {
  for (const box of boxes) {
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height);
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      assert.equal(overlap, false, `boxes ${i} and ${j} overlap`);
    }
  }
}

test("graph layout is deterministic, bounded, non-overlapping, and survives cycles", () => {
  const nodes = [
    { id: "a", label: "Alpha", role: "Source" },
    { id: "b", label: "Beta", group: "core" },
    { id: "c", label: "Gamma", role: "Sink" },
    { id: "d", label: "Delta" },
  ];
  const edges = [
    { from: "a", to: "b" }, { from: "a", to: "c" }, { from: "b", to: "d" },
    { from: "d", to: "c" }, { from: "c", to: "a", label: "back" },
    { from: "ghost", to: "a" },
  ];
  for (const direction of ["LR", "TB"] as const) {
    const layout = layoutGraph(nodes, edges, direction);
    assert.equal(layout.nodes.length, 4);
    assert.equal(layout.edges.length, 5);
    assert.ok(layout.width > 0 && layout.height > 0);
    assertDisjoint(layout.nodes, layout.width, layout.height);
    for (const edge of layout.edges) {
      assert.match(edge.d, /^M/);
      assert.ok(edge.arrow.split(/\s+/).length === 3);
    }
    assert.deepEqual(layoutGraph(nodes, edges, direction), layout);
  }
});

test("graph layout auto-switches wide multi-layer graphs to TB, wraps long labels, and prevents edge label overlaps", () => {
  const nodes = [
    { id: "cal", label: "硬件校准 (工单 1 进行中)", role: "第 1 层 · 硬件校准与探针" },
    { id: "cost", label: "代价模型与图调度 (工单 1+6)", role: "第 2 层 · 运行时调度与计算图" },
    { id: "mmq", label: "黄金 MMQ 与 Codec (工单 2)", role: "第 3 层 · GPU 算子物理极限" },
    { id: "mla", label: "Attention & MLA (工单 3)", role: "第 3 层 · GPU 算子物理极限" },
    { id: "gdn", label: "分块 GDN 递推 (工单 4)", role: "第 3 层 · GPU 算子物理极限" },
    { id: "gemv", label: "冷流 GEMV & 融合尾 (工单 5)", role: "第 3 层 · GPU 算子物理极限" },
    { id: "int", label: "集成接线与全量验证", role: "第 4 层 · 集成验证与门禁" },
  ];
  const edges = [
    { from: "cal", to: "cost", label: "实测档案 / Tile 评分" },
    { from: "cost", to: "mmq", label: "派发 INT8 MMQ / Tile" },
    { from: "cost", to: "mla", label: "选分块注意力与 MLA" },
    { from: "cost", to: "gdn", label: "派发分块 TF32 递推" },
    { from: "cost", to: "gemv", label: "选 warp 几何与融合路径" },
    { from: "mmq", to: "int", label: "候选 ID / API 对接" },
    { from: "mla", to: "int", label: "Split-KV / API 对接" },
    { from: "gdn", to: "int", label: "重排与核签名对接" },
    { from: "gemv", to: "int", label: "Bias -> KV / FWHT" },
  ];

  const auto = layoutGraph(nodes, edges, "auto");
  assert.equal(auto.direction, "TB");
  assert.ok(auto.width <= 840, `auto TB width ${auto.width} should stay compact`);

  for (const dir of ["LR", "TB"] as const) {
    const layout = layoutGraph(nodes, edges, dir);
    assertDisjoint(layout.nodes, layout.width, layout.height);
    assert.ok(layout.nodes.every((n) => !n.labelLines.join("").includes("…")), `${dir} should fit titles without truncation`);
    if (dir === "TB") assert.ok(layout.nodes.some((n) => n.labelLines.length >= 2), "TB should wrap long titles across lines");
    const labelRects = layout.edges
      .filter((e) => e.labelWidth && e.labelHeight)
      .map((e) => ({
        x: e.labelX - e.labelWidth! / 2,
        y: e.labelY - e.labelHeight! / 2,
        width: e.labelWidth!,
        height: e.labelHeight!,
      }));
    assertDisjoint(labelRects, layout.width, layout.height);
    for (const label of labelRects) {
      for (const box of layout.nodes) {
        const hit = label.x < box.x + box.width && box.x < label.x + label.width
          && label.y < box.y + box.height && box.y < label.y + label.height;
        assert.equal(hit, false, `${dir}: edge label overlaps node ${box.id}`);
      }
    }
  }
});

test("curve sampling breaks on undefined points and recomputes with scope variables", () => {
  assert.equal(Number.isFinite(evaluateNumericSample("1 / x", { x: 0 })), false);
  assert.equal(evaluateNumericOrNull("1 / x", { x: 0 }), null);
  assert.equal(evaluateNumericOrNull("'oops'", {}), null);
  assert.equal(evaluateNumericFormula("1 / x", { x: 0 }, 9), 9);
  assert.equal(evaluateFormula("sqrt(4) + pow(2, 3) + round(sin(0) + cos(0) + exp(0) + log(1), 2)", {}), 12);
  assert.equal(evaluateNumericOrNull("1e-3 * 1000", {}), 1);
  const halves = sampleCurve("1 / x", -1, 1, 5, {});
  assert.equal(halves.length, 5);
  assert.equal(halves[2].y, null);
  const segments = curveSegments(halves);
  assert.equal(segments.length, 2);
  assert.ok(segments.every((segment) => segment.every((point) => point.y !== null)));
  const evenPole = sampleCurve("1 / x", -1, 1, 80, {});
  assert.equal(curveSegments(evenPole).length, 2);
  assert.equal(curveSegments(sampleCurve("sin(x)", -2, 2, 40, {})).length, 1);
  const scaled = sampleCurve("x * gain", 0, 10, 3, { gain: 2 });
  assert.deepEqual(scaled.map((point) => point.y), [0, 10, 20]);
  const renamed = sampleCurve("t * gain", 0, 2, 3, { gain: 2 }, "t");
  assert.deepEqual(renamed.map((point) => point.y), [0, 2, 4]);
  const summary = curveSummary(scaled);
  assert.deepEqual(summary.map((point) => point.label), ["Start", "Midpoint", "End", "Minimum", "Maximum"]);
});

test("table sorting, filtering, status pills, and derived cells use real row values", () => {
  const rows = [
    { values: { name: "Beta", latency: 20, status: "ok" } },
    { values: { name: "Alpha", latency: 5, status: "warn" } },
    { values: { name: "Gamma", latency: 12, status: "ok" } },
  ];
  const columns = [
    { key: "name", label: "Name", sortable: true },
    { key: "latency", label: "Latency", precision: 1, sortable: true },
    { key: "double", label: "Double", formula: "latency * 2" },
  ];
  assert.deepEqual(sortTableRows(rows, columns, { key: "latency", direction: "asc" }).map((row) => row.values.latency), [5, 12, 20]);
  assert.deepEqual(sortTableRows(rows, columns, { key: "name", direction: "desc" }).map((row) => row.values.name), ["Gamma", "Beta", "Alpha"]);
  assert.deepEqual(filterTableRows(rows, "alp").map((row) => row.values.name), ["Alpha"]);
  assert.equal(filterTableRows(rows, "", "status", "ok").length, 2);
  assert.deepEqual(statusValues(rows, "status"), ["ok", "warn"]);
  assert.equal(resolveCell(rows[0], columns[2], {}), 40);
  assert.equal(formatCell(resolveCell(rows[0], columns[2], {}), 0), "40");
});

test("diagram compiler validates edges and variables and accepts label references", () => {
  const compiled = compileDiagram(DiagramInputSchema.parse(RECIPES.diagram));
  assert.ok(compiled.ok);
  const spec = UiSpecSchema.parse(compiled.spec);
  const graph = spec.blocks.find((block) => block.kind === "graph");
  assert.ok(graph?.kind === "graph");
  assert.equal(graph.nodes.length, RECIPES.diagram.nodes.length);
  assert.equal(graph.edges.length, RECIPES.diagram.edges!.length);

  const byLabel = compileDiagram(DiagramInputSchema.parse({
    title: "Trip", nodes: [{ label: "API" }, { label: "DB" }], edges: [{ from: "API", to: "DB" }],
  }));
  assert.ok(byLabel.ok);
  const byLabelGraph = byLabel.spec.blocks.find((block) => block.kind === "graph");
  assert.ok(byLabelGraph?.kind === "graph");
  assert.deepEqual(byLabelGraph.edges.map((edge) => [edge.from, edge.to]), [["api", "db"]]);

  const idWins = compileDiagram(DiagramInputSchema.parse({
    title: "Collisions",
    nodes: [{ id: "a", label: "A" }, { id: "b", label: "a" }],
    edges: [{ from: "a", to: "b" }],
  }));
  assert.ok(idWins.ok);
  const collisionGraph = idWins.spec.blocks.find((block) => block.kind === "graph");
  assert.ok(collisionGraph?.kind === "graph");
  assert.deepEqual(collisionGraph.edges.map((edge) => [edge.from, edge.to]), [["a", "b"]]);

  const failures: Array<[Record<string, unknown>, RegExp]> = [
    [{ nodes: [{ id: "a", label: "A" }], edges: [{ from: "a", to: "missing" }] }, /unknown target/],
    [{ nodes: [{ id: "a", label: "A", valueFormula: "ghost" }] }, /unknown variable "ghost"/],
    [{ nodes: [{ id: "a", label: "A" }], edges: [{ from: "a", to: "a", activeFormula: "nope" }] }, /unknown variable "nope"/],
  ];
  for (const [overrides, message] of failures) {
    const failed = compileDiagram(DiagramInputSchema.parse({ title: "Bad", ...overrides }));
    assert.equal(failed.ok, false);
    assert.match(failed.ok ? "" : failed.issues.join("\n"), message);
  }
});

test("graph, table, and curve blocks degrade to Markdown and tolerate partial streams", () => {
  const spec = UiSpecSchema.parse({
    title: "Visual contracts",
    blocks: [
      { kind: "controls", controls: [{ kind: "slider", id: "gain", label: "Gain", min: 0, max: 10, defaultValue: 2 }] },
      { kind: "plot", mode: "line", xMin: 0, xMax: 4, xVariable: "t", curves: [{ label: "Linear", formula: "t * gain" }] },
      { kind: "graph", nodes: [{ id: "a", label: "Alpha", role: "Source" }, { id: "b", label: "Beta" }], edges: [{ from: "a", to: "b", label: "call" }] },
      { kind: "table", columns: [
        { key: "name", label: "Name" },
        { key: "score", label: "Score", formula: "gain * 10" },
      ], rows: [{ values: { name: "Alpha" } }, { values: { name: "Beta" } }], filter: { key: "name" } },
    ],
  });
  const markdown = renderFallbackMarkdown(spec);
  for (const text of ["Linear", "Alpha", "Beta", "call", "Name", "Score", "20"]) assert.ok(markdown.includes(text), `missing ${text}`);
  assert.match(markdown, /\|\s*Point\s*\|\s*t\s*\|/);
  assert.ok(!/\|\s*Point\s*\|\s*x\s*\|/.test(markdown));

  const graphStream = parsePartialUiSpec({ title: "Graph", blocks: [
    { kind: "graph", nodes: [{ id: "a", label: "A" }], edges: [{ from: "a", to: "b" }, {}] },
  ] });
  assert.deepEqual(graphStream.blocks.map((block) => block.kind), ["graph"]);
  assert.equal(graphStream.pendingBlockCount, 1);
  const streamedGraph = graphStream.blocks[0];
  assert.ok(streamedGraph.kind === "graph");
  assert.equal(streamedGraph.edges.length, 1);

  const tableStream = parsePartialUiSpec({ title: "Table", blocks: [
    { kind: "table", columns: [{ key: "a", label: "A" }], rows: [{ values: { a: 1 } }, {}] },
  ] });
  assert.deepEqual(tableStream.blocks.map((block) => block.kind), ["table"]);
  assert.equal(tableStream.pendingBlockCount, 1);
  const streamedTable = tableStream.blocks[0];
  assert.ok(streamedTable.kind === "table");
  assert.equal(streamedTable.rows.length, 1);

  const curveStream = parsePartialUiSpec({ title: "Curves", blocks: [
    { kind: "plot", mode: "line", xMin: 0, xMax: 1, curves: [{ label: "ok", formula: "x" }, {}] },
  ] });
  assert.deepEqual(curveStream.blocks.map((block) => block.kind), ["plot"]);
  assert.equal(curveStream.pendingBlockCount, 1);
  const unfinished = parsePartialUiSpec({ title: "Incomplete", blocks: [
    { kind: "plot", mode: "line", curves: [{ label: "curve", formula: "x" }] },
  ] });
  assert.deepEqual(unfinished.blocks, []);
  assert.equal(unfinished.pendingBlockCount, 1);
});
