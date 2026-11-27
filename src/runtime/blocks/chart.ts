import { el } from "../core/dom.js";
import type { BlockRenderer } from "../core/types.js";
import { chartBaseline, distinctSeries, formatNumber, groupByLabel } from "../display.js";
import { evaluateFormula, evaluateNumericFormula, evaluateNumericOrNull } from "../formula.js";

const seriesTones = ["primary", "accent", "success", "warn"] as const;

function isBarActive(expr: string | undefined, scope: Record<string, number | string | boolean>): boolean {
  if (!expr) return false;
  const val = evaluateFormula(expr, scope);
  if (val === null) return false;
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val !== 0 && Number.isFinite(val);
  return val.length > 0 && val !== "false" && val !== "0";
}

export const renderChart: BlockRenderer<"chart"> = (block, context) => {
  const { bindings } = context;
  const wrap = el("div", `iui-chart ${block.mode ?? "bars"}`);
  const defaultUnit = block.unit ? ` ${block.unit}` : "";
  const fmt = (v: number, p?: number) => formatNumber(v, p ?? block.precision);

  if (block.mode === "stacked") {
    const ruler = el("div", "iui-chart-ruler");
    ruler.append(el("span", undefined, "0"), el("span", undefined, "25%"), el("span", undefined, "50%"), el("span", undefined, "75%"), el("span", undefined, "100%"));
    wrap.appendChild(ruler);
    const track = el("div", "iui-stacked-track");
    const legend = el("div", "iui-legend");
    const segs = block.bars.map((bar) => {
      const tone = bar.tone ?? "primary";
      const seg = el("div", `iui-stacked-seg ${tone}`);
      track.appendChild(seg);
      const item = el("span", "iui-legend-item");
      item.append(el("span", `iui-swatch ${tone}`), el("span", undefined, `${bar.label}: `));
      const valEl = el("strong");
      item.appendChild(valEl);
      legend.appendChild(item);
      return { bar, seg, valEl };
    });
    wrap.append(track, legend);
    bindings.push({
      update: (scope) => {
        const rawVals = segs.map((s) => s.bar.formula ? evaluateNumericOrNull(s.bar.formula, scope) : (s.bar.value ?? 0));
        const vals = rawVals.map((v) => v ?? 0);
        const dynamicMax = block.maxFormula
          ? evaluateNumericFormula(block.maxFormula, scope, block.max ?? 100)
          : (block.max ?? Math.max(1, vals.reduce((a, b) => a + b, 0)));
        segs.forEach((s, idx) => {
          s.seg.classList.toggle("active", isBarActive(s.bar.activeFormula, scope));
          const raw = rawVals[idx];
          if (raw === null) { s.seg.style.width = "0%"; s.valEl.textContent = "—"; return; }
          const val = Math.max(0, raw);
          s.seg.style.width = `${Math.min(100, (val / Math.max(0.0001, dynamicMax)) * 100).toFixed(1)}%`;
          s.valEl.textContent = `${fmt(val, s.bar.precision)}${s.bar.unit ? ` ${s.bar.unit}` : defaultUnit}`;
        });
      },
    });
    return wrap;
  }

  const seriesNames = distinctSeries(block.bars);
  const grouped = seriesNames.length > 0;
  if (grouped) {
    const seriesLegend = el("div", "iui-chart-series-legend");
    seriesNames.forEach((name, idx) => {
      const item = el("span", "iui-legend-item");
      item.append(el("span", `iui-swatch ${seriesTones[idx % seriesTones.length]}`), el("span", undefined, name));
      seriesLegend.appendChild(item);
    });
    wrap.appendChild(seriesLegend);
  }
  const showScale = block.scale ?? block.bars.length > 1;
  const ticks = showScale ? [el("span"), el("span"), el("span")] : [];
  if (showScale) {
    const ruler = el("div", "iui-chart-ruler iui-chart-scale");
    ruler.append(...ticks);
    wrap.appendChild(ruler);
  }
  const list = el("div", "iui-chart-bars");
  const hasTarget = block.target !== undefined || Boolean(block.targetFormula);
  const targetLine = hasTarget ? el("div", "iui-chart-target") : null;
  const targetBadge = hasTarget ? el("span", "iui-chart-target-label") : null;
  if (targetLine && targetBadge) {
    targetLine.appendChild(targetBadge);
    list.appendChild(targetLine);
  }
  type RowRef = { bar: (typeof block.bars)[number]; row: HTMLElement; fill: HTMLElement; valEl: HTMLElement; ratioEl: HTMLElement | null; defaultTone: (typeof seriesTones)[number] };
  const rows: RowRef[] = new Array(block.bars.length);
  const buildBarRow = (bar: (typeof block.bars)[number], index: number, sub: boolean) => {
    const seriesIdx = bar.series ? seriesNames.indexOf(bar.series) : -1;
    const defaultTone = seriesIdx >= 0 ? seriesTones[seriesIdx % seriesTones.length] : "primary";
    const row = el("div", sub ? "iui-bar-row iui-bar-subrow" : "iui-bar-row");
    const head = el("div", "iui-bar-head");
    const titleWrap = el("span", "iui-bar-title");
    titleWrap.appendChild(el("span", sub ? "iui-bar-series-tag" : undefined, sub ? (bar.series ?? bar.label) : bar.label));
    if (bar.note) titleWrap.appendChild(el("span", "iui-bar-note", bar.note));
    const rightWrap = el("span", "iui-bar-metrics");
    const valEl = el("span", "iui-control-val");
    const ratioEl = block.baseline ? el("span", "iui-bar-ratio") : null;
    rightWrap.append(valEl);
    if (ratioEl) rightWrap.append(ratioEl);
    head.append(titleWrap, rightWrap);
    const track = el("div", "iui-bar-track");
    const fill = el("div", `iui-bar-fill ${bar.tone ?? defaultTone}`);
    track.appendChild(fill);
    row.append(head, track);
    rows[index] = { bar, row, fill, valEl, ratioEl, defaultTone };
    return row;
  };
  if (grouped) {
    for (const group of groupByLabel(block.bars)) {
      const box = el("div", "iui-bar-group");
      box.appendChild(el("div", "iui-bar-group-label", group.label));
      for (const { item, index } of group.items) box.appendChild(buildBarRow(item, index, true));
      list.appendChild(box);
    }
  } else {
    block.bars.forEach((bar, index) => list.appendChild(buildBarRow(bar, index, false)));
  }
  wrap.appendChild(list);

  bindings.push({
    update: (scope) => {
      const rawVals = rows.map((r) => r.bar.formula ? evaluateNumericOrNull(r.bar.formula, scope) : (r.bar.value ?? 0));
      const vals = rawVals.map((v) => v ?? 0);
      const targetVal = block.targetFormula ? evaluateNumericOrNull(block.targetFormula, scope) : (block.target ?? null);
      const maxVal = block.maxFormula
        ? evaluateNumericFormula(block.maxFormula, scope, block.max ?? 100)
        : (block.max ?? Math.max(1, targetVal ?? 0, ...vals));
      const baseVal = chartBaseline(block.baseline, rawVals);
      const finite = rawVals.filter((v): v is number => v !== null && Number.isFinite(v));
      const bestVal = !block.better || !finite.length ? null
        : block.better === "low" ? Math.min(...finite) : Math.max(...finite);

      if (ticks.length === 3) {
        ticks[0].textContent = "0";
        ticks[1].textContent = `${fmt(maxVal / 2)}${defaultUnit}`;
        ticks[2].textContent = `${fmt(maxVal)}${defaultUnit}`;
      }
      if (targetLine && targetBadge) {
        if (targetVal !== null && Number.isFinite(targetVal)) {
          const pct = Math.max(0, Math.min(100, (targetVal / Math.max(0.0001, maxVal)) * 100));
          targetLine.hidden = false;
          targetLine.style.left = `${pct.toFixed(1)}%`;
          targetBadge.style.transform = pct < 12 ? "translateX(0)" : pct > 88 ? "translateX(-100%)" : "translateX(-50%)";
          targetBadge.textContent = `${block.targetLabel ?? "Target"}: ${fmt(targetVal)}${defaultUnit}`;
        } else {
          targetLine.hidden = true;
        }
      }

      rows.forEach((r, idx) => {
        r.row.classList.toggle("active", isBarActive(r.bar.activeFormula, scope));
        const raw = rawVals[idx];
        const isBest = raw !== null && bestVal !== null && raw === bestVal;
        r.row.classList.toggle("best", isBest);
        const tone = r.bar.tone ?? (!grouped && isBest ? "success" : r.defaultTone);
        r.fill.className = `iui-bar-fill ${tone}`;
        if (raw === null) {
          r.fill.style.width = "0%";
          r.valEl.textContent = "—";
          if (r.ratioEl) r.ratioEl.textContent = "";
          return;
        }
        const val = Math.max(0, raw);
        r.fill.style.width = `${Math.min(100, (val / Math.max(0.0001, maxVal)) * 100).toFixed(1)}%`;
        r.valEl.textContent = `${fmt(val, r.bar.precision)}${r.bar.unit ? ` ${r.bar.unit}` : defaultUnit}`;
        if (r.ratioEl) {
          if (baseVal && baseVal > 0) {
            const ratio = val / baseVal;
            r.ratioEl.textContent = `${formatNumber(ratio, ratio >= 10 ? 1 : 2)}×`;
            r.ratioEl.classList.toggle("baseline", Math.abs(ratio - 1) < 0.01);
          } else {
            r.ratioEl.textContent = "";
          }
        }
      });
    },
  });
  return wrap;
};
