import { el, icon } from "../core/dom.js";
import type { BlockRenderer } from "../core/types.js";

export const renderCompare: BlockRenderer<"compare"> = (block) => {
  const wrap = el("div", "iui-table-wrap");
  const table = el("table", "iui-table");
  const thead = el("thead");
  const headRow = el("tr");
  headRow.appendChild(el("th", undefined, "Criterion"));
  block.columns.forEach((col, idx) => {
    const th = el("th", block.recommendedIndex === idx ? "recommended" : undefined, col);
    th.scope = "col";
    if (block.recommendedIndex === idx) th.appendChild(el("span", "iui-recommended-badge", "Recommended"));
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = el("tbody");
  for (const row of block.rows) {
    const tr = el("tr");
    tr.appendChild(el("td", undefined, row.criterion));
    const maxNum = row.numericValues?.length ? Math.max(0.0001, ...row.numericValues) : 0;
    block.columns.forEach((_, idx) => {
      const td = el("td", row.winnerIndex === idx ? "winner" : undefined);
      if (block.recommendedIndex === idx) td.classList.add("recommended");
      const valSpan = el("span", undefined, row.values[idx] ?? "-");
      td.appendChild(valSpan);
      if (row.winnerIndex === idx) {
        td.appendChild(icon("check"));
        td.appendChild(el("span", "iui-sr-only", " (Best option)"));
      }
      const numVal = row.numericValues?.[idx];
      if (numVal !== undefined && Number.isFinite(numVal) && maxNum > 0) {
        const track = el("div", "iui-compare-bar-track");
        const fill = el("div", `iui-compare-bar-fill ${row.winnerIndex === idx ? "success" : "primary"}`);
        fill.style.width = `${Math.max(4, Math.min(100, (numVal / maxNum) * 100)).toFixed(1)}%`;
        track.appendChild(fill);
        td.appendChild(track);
      }
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
};
