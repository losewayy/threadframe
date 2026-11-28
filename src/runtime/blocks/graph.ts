import { el, icon } from "../core/dom.js";
import { svgCanvas, svgNode, svgText } from "../core/svg.js";
import type { BlockRenderer } from "../core/types.js";
import { evaluateFormula, evaluateNumericOrNull, type VarScope } from "../formula.js";
import { formatNumber } from "../display.js";
import { fitGraphLabel, layoutGraph } from "../graphLayout.js";

function active(expr: string, scope: VarScope): boolean {
  const value = evaluateFormula(expr, scope);
  if (value === null) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0 && Number.isFinite(value);
  return value.length > 0 && value !== "false" && value !== "0";
}

function appendLines(x: number, y: number, lines: readonly string[], lineHeight: number, className: string): SVGTextElement {
  const text = svgText(x, y, lines[0] ?? "", className);
  if (lines.length > 1) {
    text.textContent = "";
    lines.forEach((line, idx) => {
      const span = svgNode("tspan");
      span.setAttribute("x", String(x));
      if (idx > 0) span.setAttribute("dy", String(lineHeight));
      span.textContent = line;
      text.appendChild(span);
    });
  }
  return text;
}

export const renderGraph: BlockRenderer<"graph"> = (block, context) => {
  const { state, bindings } = context;
  const key = state.containerKey(block);
  const layout = layoutGraph(block.nodes, block.edges, block.direction);
  const wrap = el("div", "iui-graph-block");
  const viewport = el("div", "iui-graph-viewport");
  const canvas = svgCanvas(layout.width, layout.height, block.title ?? "Node graph");
  canvas.setAttribute("role", "group");
  canvas.classList.add("iui-graph");
  canvas.style.setProperty("--iui-graph-width", `${layout.width}px`);
  const byId = new Map(block.nodes.map((node) => [node.id, node]));
  const edgeViews = layout.edges.map((route) => {
    const edge = block.edges.find((candidate) => candidate.from === route.from && candidate.to === route.to);
    const path = svgNode("path", `iui-graph-edge${edge?.dashed ? " dashed" : ""}`);
    path.setAttribute("d", route.d);
    path.setAttribute("fill", "none");
    const arrow = svgNode("polygon", "iui-graph-arrow");
    arrow.setAttribute("points", route.arrow);
    canvas.append(path, arrow);
    let pill: SVGRectElement | undefined;
    let label: SVGTextElement | undefined;
    if (route.labelLines?.length && route.labelWidth && route.labelHeight) {
      pill = svgNode("rect", "iui-graph-edge-pill");
      pill.setAttribute("x", String(route.labelX - route.labelWidth / 2));
      pill.setAttribute("y", String(route.labelY - route.labelHeight / 2));
      pill.setAttribute("width", String(route.labelWidth));
      pill.setAttribute("height", String(route.labelHeight));
      pill.setAttribute("rx", "6");
      const firstY = route.labelY - ((route.labelLines.length - 1) * 14) / 2 + 4;
      label = appendLines(route.labelX, firstY, route.labelLines, 14, "iui-graph-edge-label");
      label.setAttribute("text-anchor", "middle");
    }
    return { edge, path, arrow, pill, label };
  });
  const detail = el("div", "iui-graph-detail");
  detail.setAttribute("role", "status");
  const nodeViews = layout.nodes.map((box) => {
    const node = byId.get(box.id)!;
    const subtitle = [node.group, node.role].filter(Boolean).join(" · ");
    const group = svgNode("g", `iui-graph-node ${node.tone ?? "primary"}`);
    group.setAttribute("tabindex", "0");
    group.setAttribute("role", "button");
    group.setAttribute("aria-label", `${node.label}${subtitle ? `, ${subtitle}` : ""}`);
    const boxRect = svgNode("rect", "iui-graph-box");
    boxRect.setAttribute("x", String(box.x));
    boxRect.setAttribute("y", String(box.y));
    boxRect.setAttribute("width", String(box.width));
    boxRect.setAttribute("height", String(box.height));
    boxRect.setAttribute("rx", "12");
    group.appendChild(boxRect);
    const labelY = box.y + 23;
    const iconWidth = node.icon ? 22 : 0;
    if (node.icon) {
      const pictogram = icon(node.icon);
      pictogram.classList.add("iui-graph-icon");
      pictogram.setAttribute("x", String(box.x + 12));
      pictogram.setAttribute("y", String(labelY - 13));
      pictogram.setAttribute("width", "16");
      pictogram.setAttribute("height", "16");
      group.appendChild(pictogram);
    }
    group.appendChild(appendLines(box.x + 12 + iconWidth, labelY, box.labelLines, 18, "iui-graph-label"));
    const subStartY = labelY + (box.labelLines.length - 1) * 18 + 18;
    if (box.subtitleLines.length) {
      group.appendChild(appendLines(box.x + 12, subStartY, box.subtitleLines, 15, "iui-graph-role"));
    }
    const valueY = subStartY + (box.subtitleLines.length ? box.subtitleLines.length * 15 + 2 : 0);
    const value = node.valueFormula ? svgText(box.x + 12, valueY, "", "iui-graph-value") : undefined;
    if (value) group.appendChild(value);
    group.addEventListener("click", () => selectNode(node.id, true));
    group.addEventListener("keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      if (key !== "Enter" && key !== " ") return;
      event.preventDefault();
      selectNode(node.id, true);
    });
    canvas.appendChild(group);
    return { node, group, value, valueWidth: box.width - 24 };
  });
  const selectNode = (id: string, emit = false) => {
    state.nodeSelections.set(key, id);
    for (const view of nodeViews) {
      const selected = view.node.id === id;
      view.group.classList.toggle("selected", selected);
      view.group.setAttribute("aria-pressed", String(selected));
      if (selected) {
        const description = view.node.detail ?? view.node.role;
        detail.hidden = !description;
        detail.textContent = description ? `${view.node.label}: ${description}` : "";
      }
    }
    if (emit && block.selectVar) {
      state.scope[block.selectVar] = id;
      state.notifyScopeChange();
    }
  };
  const initialId = (block.selectVar ? String(state.scope[block.selectVar] ?? "") : "") || state.nodeSelections.get(key);
  const initial = nodeViews.find((view) => view.node.id === initialId) ?? nodeViews[0];
  if (initial) selectNode(initial.node.id);
  if (block.selectVar) {
    const varName = block.selectVar;
    context.syncControls.push((scope) => {
      const target = String(scope[varName] ?? "");
      if (target && nodeViews.some((view) => view.node.id === target)) selectNode(target);
    });
  }
  // Draw edge pills and labels after nodes/paths so edge text stays readable above lines.
  for (const view of edgeViews) {
    if (view.pill) canvas.appendChild(view.pill);
    if (view.label) canvas.appendChild(view.label);
  }
  viewport.appendChild(canvas);
  wrap.appendChild(viewport);
  if (block.caption) wrap.appendChild(el("p", "iui-vector-caption", block.caption));
  wrap.appendChild(detail);
  bindings.push({
    update: (scope) => {
      for (const { node, value, valueWidth } of nodeViews) {
        if (value && node.valueFormula) {
          const num = evaluateNumericOrNull(node.valueFormula, scope);
          const result = num === null ? "—" : `${formatNumber(num)}${node.unit ? ` ${node.unit}` : ""}`;
          value.textContent = fitGraphLabel(result, valueWidth, 12);
        }
      }
      for (const view of edgeViews) {
        const on = view.edge?.activeFormula ? active(view.edge.activeFormula, scope) : false;
        view.path.classList.toggle("active", on);
        view.arrow.classList.toggle("active", on);
        view.pill?.classList.toggle("active", on);
        view.label?.classList.toggle("active", on);
      }
    },
  });
  return wrap;
};
