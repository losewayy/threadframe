import { el } from "./dom.js";
import { svgCanvas, svgNode, svgText, vectorColors } from "./svg.js";
import type { BlockRenderContext } from "./types.js";
import { evaluateNumericFormula } from "../formula.js";
import { plotValues } from "../vector.js";
import { distinctSeries, formatNumber, groupByLabel } from "../display.js";
import type { UiBlock } from "../../schema/uiSpec.js";

type PlotBlock = Extract<UiBlock, { kind: "plot" }>;

const tones = ["primary", "accent", "success", "warn"] as const;

function truncateLabel(label: string, maxChars = 16): string {
  return label.length > maxChars ? `${label.slice(0, maxChars - 1)}…` : label;
}

/** Horizontal SVG bar plot supporting both single-series and grouped multi-series comparisons. */
export function renderHorizontalBarPlot(block: PlotBlock, context: BlockRenderContext): HTMLElement {
  const points = block.points ?? [];
  const wrap = el("div", "iui-plot bar horizontal");
  const unit = block.unit ? ` ${block.unit}` : "";
  const format = (value: number) => formatNumber(value, block.precision);
  const seriesNames = distinctSeries(points);
  const grouped = seriesNames.length > 0;
  if (grouped) {
    const legend = el("div", "iui-chart-series-legend");
    seriesNames.forEach((name, idx) => {
      const item = el("span", "iui-legend-item");
      item.append(el("span", `iui-swatch ${tones[idx % tones.length]}`), el("span", undefined, name));
      legend.appendChild(item);
    });
    wrap.appendChild(legend);
  }

  const groups = grouped ? groupByLabel(points) : points.map((point, index) => ({ label: point.label, items: [{ item: point, index }] }));
  const subRowH = grouped ? 20 : 32;
  const groupGap = grouped ? 10 : 0;
  const width = 440;
  const top = 14;
  const left = 112;
  const right = 344;
  let cursorY = top;
  const layoutRows = groups.map((group) => {
    const startY = cursorY;
    const rows = group.items.map(({ item, index }, subIdx) => {
      const y = startY + subIdx * subRowH;
      return { point: item, index, y, height: subRowH - (grouped ? 4 : 10) };
    });
    cursorY = startY + group.items.length * subRowH + groupGap;
    return { label: group.label, startY, midY: startY + (group.items.length * subRowH) / 2, rows };
  });
  const bottom = Math.max(top + 32, cursorY - groupGap);
  const height = bottom + 34;
  const canvas = svgCanvas(width, height, block.title ?? "Horizontal bar chart");
  const readout = el("div", "iui-plot-readout", "Hover or focus a bar to inspect it.");
  readout.setAttribute("role", "status");

  const refs = Array.from({ length: 5 }, (_, index) => {
    const x = left + (index / 4) * (right - left);
    const line = svgNode("line", "iui-plot-reference");
    line.setAttribute("x1", String(x));
    line.setAttribute("x2", String(x));
    line.setAttribute("y1", String(top - 4));
    line.setAttribute("y2", String(bottom));
    const tick = svgText(x, bottom + 16, "", "iui-plot-x-tick");
    tick.setAttribute("text-anchor", index === 0 ? "start" : index === 4 ? "end" : "middle");
    canvas.append(line, tick);
    return tick;
  });

  let numbers: number[] = [];
  let focused = -1;
  const targets: SVGElement[] = new Array(points.length);
  const refresh = () => {
    targets.forEach((node, index) => {
      const pt = points[index];
      const prefix = pt.series ? `${pt.label} (${pt.series})` : pt.label;
      node.setAttribute("aria-label", `${prefix}: ${format(numbers[index] ?? 0)}${unit}`);
    });
    if (focused < 0) {
      readout.textContent = "Hover or focus a bar to inspect it.";
    } else {
      const pt = points[focused];
      const prefix = pt.series ? `${pt.label} · ${pt.series}` : pt.label;
      readout.textContent = `${prefix}: ${format(numbers[focused] ?? 0)}${unit}`;
    }
  };

  const bars: Array<{ index: number; rect: SVGElement; tip: SVGElement; valText: SVGElement }> = [];
  for (const group of layoutRows) {
    canvas.appendChild(svgText(left - 8, group.midY + 4, truncateLabel(group.label), "iui-plot-y-tick"));
    for (const row of group.rows) {
      const sIdx = row.point.series ? seriesNames.indexOf(row.point.series) : row.index;
      const color = vectorColors[row.point.tone ?? tones[(sIdx >= 0 ? sIdx : row.index) % tones.length]];
      const rect = svgNode("rect", "iui-plot-bar");
      rect.setAttribute("y", String(row.y + (grouped ? 2 : 5)));
      rect.setAttribute("height", String(row.height));
      rect.setAttribute("rx", "4");
      rect.setAttribute("fill", color);
      rect.setAttribute("tabindex", "0");
      rect.setAttribute("role", "img");
      const tip = svgNode("title");
      rect.appendChild(tip);
      const valText = svgText(left + 6, row.y + (grouped ? 13 : 19), "", "iui-plot-bar-val");
      valText.setAttribute("text-anchor", "start");
      canvas.append(rect, valText);

      targets[row.index] = rect;
      const show = () => { focused = row.index; refresh(); };
      const hide = () => { if (document.activeElement !== rect) { focused = -1; refresh(); } };
      rect.addEventListener("mouseenter", show);
      rect.addEventListener("focus", show);
      rect.addEventListener("mouseleave", hide);
      rect.addEventListener("blur", () => { focused = -1; refresh(); });
      bars.push({ index: row.index, rect, tip, valText });
    }
  }

  if (block.xLabel) canvas.appendChild(svgText((left + right) / 2, height - 4, block.xLabel, "iui-plot-axis-label"));

  context.bindings.push({
    update: (scope) => {
      const values = plotValues(points, scope);
      numbers = values;
      const upper = block.maxFormula ? evaluateNumericFormula(block.maxFormula, scope, block.max ?? 0) : block.max ?? 0;
      const min = block.yMin ?? Math.min(0, ...values);
      const max = block.yMax ?? Math.max(1, upper, ...values);
      const span = max - min || 1;
      const xAt = (value: number) => left + ((value - min) / span) * (right - left);
      const zeroX = xAt(Math.max(min, 0));

      for (const { index, rect, tip, valText } of bars) {
        const val = values[index];
        const endX = xAt(val);
        const barX = Math.min(zeroX, endX);
        const barW = Math.max(2, Math.abs(endX - zeroX));
        rect.setAttribute("x", String(barX));
        rect.setAttribute("width", String(barW));
        valText.setAttribute("x", String(Math.min(width - 6, barX + barW + 6)));
        valText.textContent = `${format(val)}${unit}`;
        const pt = points[index];
        tip.textContent = `${pt.label}${pt.series ? ` (${pt.series})` : ""}: ${format(val)}${unit}`;
      }
      refs.forEach((tick, index) => { tick.textContent = format(min + (index / 4) * span); });
      refresh();
    },
  });

  wrap.append(canvas, readout);
  return wrap;
}
