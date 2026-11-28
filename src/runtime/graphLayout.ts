import type { GraphEdge, GraphNode } from "../schema/graph.js";

export interface GraphNodeBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  labelLines: string[];
  subtitleLines: string[];
}

export interface GraphEdgePath {
  from: string;
  to: string;
  label?: string;
  labelLines?: string[];
  labelWidth?: number;
  labelHeight?: number;
  d: string;
  arrow: string;
  labelX: number;
  labelY: number;
}

export interface GraphLayout {
  direction: "LR" | "TB";
  width: number;
  height: number;
  nodes: GraphNodeBox[];
  edges: GraphEdgePath[];
}

const PADDING = 18;
const NODE_GAP_LR = 24;
const NODE_GAP_TB = 28;
const EDGE_INSET = 8;

function charWidth(char: string, fontSize = 14): number {
  const scale = fontSize / 14;
  return (/[\u2E80-\uFFFF]|[^\u0000-\uFFFF]/u.test(char) ? 14 : 7.8) * scale;
}

function textWidth(text: string | undefined, fontSize = 14): number {
  if (!text) return 0;
  let width = 0;
  for (const char of text) width += charWidth(char, fontSize);
  return width;
}

export function fitGraphLabel(text: string, width: number, fontSize = 14): string {
  if (textWidth(text, fontSize) <= width) return text;
  let prefix = "";
  let remaining = width - charWidth("…", fontSize);
  for (const char of text) {
    remaining -= charWidth(char, fontSize);
    if (remaining < 0) break;
    prefix += char;
  }
  return `${prefix}…`;
}

function wrapLines(text: string, maxWidth: number, maxLines: number, fontSize = 14): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (textWidth(clean, fontSize) <= maxWidth || maxLines <= 1) {
    return [fitGraphLabel(clean, maxWidth, fontSize)];
  }
  const lines: string[] = [];
  let current = "";
  let lastBreak = -1;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = current + ch;
    if (textWidth(next, fontSize) > maxWidth && current.length > 0) {
      if (lines.length + 1 >= maxLines) {
        lines.push(fitGraphLabel(clean.slice(i - current.length).trimStart(), maxWidth, fontSize));
        return lines;
      }
      if (lastBreak > Math.floor(current.length * 0.45)) {
        lines.push(current.slice(0, lastBreak + 1).trimEnd());
        const carry = current.slice(lastBreak + 1).trimStart();
        current = carry + ch;
      } else {
        lines.push(current.trimEnd());
        current = ch.trimStart();
      }
      lastBreak = -1;
      continue;
    }
    current = next;
    if (" /·_,，、)".includes(ch) || (ch === "-" && clean[i + 1] !== ">")) lastBreak = current.length - 1;
  }
  if (current.trim()) lines.push(current.trim());
  return lines.slice(0, maxLines);
}

interface NodeSize {
  width: number;
  height: number;
  labelLines: string[];
  subtitleLines: string[];
}

function measureNode(node: GraphNode, maxWidth: number): NodeSize {
  const subtitle = [node.group, node.role].filter(Boolean).join(" · ");
  const iconPad = node.icon ? 22 : 0;
  const innerMax = maxWidth - 24;
  const labelLines = wrapLines(node.label, innerMax - iconPad, 2, 14);
  const subtitleLines = subtitle ? wrapLines(subtitle, innerMax, 2, 12) : [];
  const widestLabel = Math.max(0, ...labelLines.map((line) => textWidth(line, 14) + iconPad));
  const widestSub = Math.max(0, ...subtitleLines.map((line) => textWidth(line, 12)));
  const width = Math.max(116, Math.min(maxWidth, Math.ceil(Math.max(widestLabel, widestSub) + 26)));
  const height = 22 + labelLines.length * 18 + (subtitleLines.length ? 4 + subtitleLines.length * 15 : 0) + (node.valueFormula ? 18 : 0);
  return { width, height, labelLines, subtitleLines };
}

function edgeKey(edge: GraphEdge): string {
  return `${edge.from}\u0000${edge.to}`;
}

/** Deterministic DFS that classifies back edges so layering never loops on cycles. */
function findBackEdges(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): Set<string> {
  const outgoing = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    const list = outgoing.get(edge.from);
    if (list) list.push(edge);
    else outgoing.set(edge.from, [edge]);
  }
  const state = new Map<string, 0 | 1 | 2>();
  const back = new Set<string>();
  const visit = (id: string) => {
    state.set(id, 1);
    for (const edge of outgoing.get(id) ?? []) {
      const target = state.get(edge.to) ?? 0;
      if (target === 1) back.add(edgeKey(edge));
      else if (target === 0) visit(edge.to);
    }
    state.set(id, 2);
  };
  for (const node of nodes) {
    if ((state.get(node.id) ?? 0) === 0) visit(node.id);
  }
  return back;
}

function assignLayers(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): Map<string, number> {
  const outgoing = new Map<string, GraphEdge[]>();
  const indegree = new Map<string, number>(nodes.map((node) => [node.id, 0]));
  for (const edge of edges) {
    const list = outgoing.get(edge.from);
    if (list) list.push(edge);
    else outgoing.set(edge.from, [edge]);
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  }
  const layer = new Map<string, number>(nodes.map((node) => [node.id, 0]));
  const queue = nodes.filter((node) => indegree.get(node.id) === 0).map((node) => node.id);
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head];
    for (const edge of outgoing.get(id) ?? []) {
      layer.set(edge.to, Math.max(layer.get(edge.to) ?? 0, (layer.get(id) ?? 0) + 1));
      const next = (indegree.get(edge.to) ?? 0) - 1;
      indegree.set(edge.to, next);
      if (next === 0) queue.push(edge.to);
    }
  }
  return layer;
}

function sortLayer(
  ids: string[],
  neighbors: ReadonlyMap<string, string[]>,
  positions: ReadonlyMap<string, number>,
  order: ReadonlyMap<string, number>,
  groups: ReadonlyMap<string, string>,
): string[] {
  const score = (id: string) => {
    const adjacent = neighbors.get(id) ?? [];
    if (!adjacent.length) return order.get(id) ?? 0;
    return adjacent.reduce((sum, other) => sum + (positions.get(other) ?? 0), 0) / adjacent.length;
  };
  const group = (id: string) => groups.get(id) ?? "";
  return [...ids].sort((a, b) => score(a) - score(b)
    || group(a).localeCompare(group(b))
    || (order.get(a) ?? 0) - (order.get(b) ?? 0));
}

function layerGroups(nodes: readonly GraphNode[], edges: readonly GraphEdge[], back: ReadonlySet<string>): string[][] {
  const dag = edges.filter((edge) => !back.has(edgeKey(edge)));
  const layer = assignLayers(nodes, dag);
  const layers: string[][] = [];
  for (const node of nodes) {
    const index = layer.get(node.id) ?? 0;
    if (!layers[index]) layers[index] = [];
    layers[index].push(node.id);
  }
  const compact = layers.filter((ids) => ids?.length);
  const order = new Map<string, number>();
  nodes.forEach((node, index) => order.set(node.id, index));
  const groups = new Map<string, string>();
  for (const node of nodes) if (node.group) groups.set(node.id, node.group);
  const predecessors = new Map<string, string[]>();
  const successors = new Map<string, string[]>();
  for (const edge of dag) {
    predecessors.set(edge.to, [...(predecessors.get(edge.to) ?? []), edge.from]);
    successors.set(edge.from, [...(successors.get(edge.from) ?? []), edge.to]);
  }
  for (let pass = 0; pass < 2; pass++) {
    const positions = new Map<string, number>();
    compact.forEach((ids) => ids.forEach((id, index) => positions.set(id, index)));
    for (let index = 1; index < compact.length; index++) {
      compact[index] = sortLayer(compact[index], predecessors, positions, order, groups);
    }
    compact.forEach((ids) => ids.forEach((id, index) => positions.set(id, index)));
    for (let index = compact.length - 2; index >= 0; index--) {
      compact[index] = sortLayer(compact[index], successors, positions, order, groups);
    }
  }
  return compact;
}

function cubicPoint(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

interface EdgeLabelMeta {
  lines: string[];
  width: number;
  height: number;
}

function measureEdgeLabel(label: string | undefined, maxLineWidth: number): EdgeLabelMeta | undefined {
  if (!label?.trim()) return undefined;
  const lines = wrapLines(label, maxLineWidth, 2, 11.5);
  const width = Math.ceil(Math.max(...lines.map((line) => textWidth(line, 11.5))) + 14);
  const height = lines.length * 14 + 6;
  return { lines, width, height };
}

function routeEdge(
  source: GraphNodeBox,
  target: GraphNodeBox,
  edge: GraphEdge,
  direction: "LR" | "TB",
  backward: boolean,
  labelMeta: EdgeLabelMeta | undefined,
  tBias: number,
  backSlot: number,
): GraphEdgePath {
  let d: string;
  let arrow: string;
  let labelX: number;
  let labelY: number;
  if (direction === "LR") {
    if (!backward) {
      const sx = source.x + source.width;
      const sy = source.y + source.height / 2;
      const tx = target.x;
      const ty = target.y + target.height / 2;
      const mid = (sx + tx) / 2;
      d = `M${sx},${sy} C${mid},${sy} ${mid},${ty} ${tx},${ty}`;
      arrow = `${tx},${ty} ${tx - EDGE_INSET},${ty - 4} ${tx - EDGE_INSET},${ty + 4}`;
      labelX = cubicPoint(sx, mid, mid, tx, tBias);
      labelY = cubicPoint(sy, sy, ty, ty, tBias);
    } else {
      const sx = source.x + source.width / 2;
      const sy = source.y + source.height;
      const tx = target.x + target.width / 2;
      const ty = target.y + target.height;
      const bottom = Math.max(sy, ty) + 28 + backSlot * 24;
      d = `M${sx},${sy} C${sx},${bottom} ${tx},${bottom} ${tx},${ty}`;
      arrow = `${tx},${ty} ${tx - 4},${ty + EDGE_INSET} ${tx + 4},${ty + EDGE_INSET}`;
      labelX = (sx + tx) / 2;
      labelY = bottom - 12;
    }
  } else if (!backward) {
    const sx = source.x + source.width / 2;
    const sy = source.y + source.height;
    const tx = target.x + target.width / 2;
    const ty = target.y;
    const mid = (sy + ty) / 2;
    d = `M${sx},${sy} C${sx},${mid} ${tx},${mid} ${tx},${ty}`;
    arrow = `${tx},${ty} ${tx - 4},${ty - EDGE_INSET} ${tx + 4},${ty - EDGE_INSET}`;
    labelX = cubicPoint(sx, sx, tx, tx, tBias);
    labelY = cubicPoint(sy, mid, mid, ty, tBias);
  } else {
    const sx = source.x + source.width;
    const sy = source.y + source.height / 2;
    const tx = target.x + target.width;
    const ty = target.y + target.height / 2;
    const right = Math.max(sx, tx) + 34 + backSlot * 28;
    d = `M${sx},${sy} C${right},${sy} ${right},${ty} ${tx},${ty}`;
    arrow = `${tx},${ty} ${tx + EDGE_INSET},${ty - 4} ${tx + EDGE_INSET},${ty + 4}`;
    labelX = right - 4;
    labelY = (sy + ty) / 2;
  }
  return {
    from: edge.from,
    to: edge.to,
    ...(edge.label ? { label: edge.label } : {}),
    ...(labelMeta ? { labelLines: labelMeta.lines, labelWidth: labelMeta.width, labelHeight: labelMeta.height } : {}),
    d,
    arrow,
    labelX,
    labelY,
  };
}

function resolveLabelCollisions(
  edges: GraphEdgePath[],
  nodes: readonly GraphNodeBox[],
  direction: "LR" | "TB",
): { extraRight: number; extraBottom: number } {
  const placed: Array<{ x: number; y: number; w: number; h: number }> = nodes.map((n) => ({
    x: n.x - 4, y: n.y - 4, w: n.width + 8, h: n.height + 8,
  }));
  const overlaps = (ax: number, ay: number, aw: number, ah: number) =>
    placed.some((b) => ax < b.x + b.w && ax + aw > b.x && ay < b.y + b.h && ay + ah > b.y);

  const offsets: Array<readonly [number, number]> = direction === "LR"
    ? [...Array.from({ length: 30 }, (_, i): readonly [number, number] => {
        const yStep = i === 0 ? 0 : Math.ceil(i / 2) * 14 * (i % 2 === 1 ? 1 : -1);
        return [0, yStep];
      }), [40, 0], [-40, 0], [40, 28], [-40, -28]]
    : [0, -18, 18, -36, 36, -54, 54].flatMap((dy) =>
        [0, 36, -36, 72, -72, 108, -108, 144, -144].map((dx): readonly [number, number] => [dx, dy]));

  let extraRight = 0;
  let extraBottom = 0;
  for (const edge of edges) {
    if (!edge.labelLines?.length || !edge.labelWidth || !edge.labelHeight) continue;
    const w = edge.labelWidth;
    const h = edge.labelHeight;
    let cx = edge.labelX;
    let cy = edge.labelY;
    for (const [dx, dy] of offsets) {
      const tryX = Math.max(PADDING / 2 + w / 2, cx + dx);
      const tryY = Math.max(PADDING / 2 + h / 2, cy + dy);
      if (!overlaps(tryX - w / 2, tryY - h / 2, w, h)) {
        cx = tryX;
        cy = tryY;
        break;
      }
    }
    edge.labelX = cx;
    edge.labelY = cy;
    placed.push({ x: edge.labelX - w / 2 - 2, y: edge.labelY - h / 2 - 2, w: w + 4, h: h + 4 });
    extraRight = Math.max(extraRight, edge.labelX + w / 2 + PADDING);
    extraBottom = Math.max(extraBottom, edge.labelY + h / 2 + PADDING);
  }
  return { extraRight, extraBottom };
}

function layoutInDirection(
  nodes: readonly GraphNode[],
  valid: readonly GraphEdge[],
  back: ReadonlySet<string>,
  layers: string[][],
  direction: "LR" | "TB",
): GraphLayout {
  const maxBranch = Math.max(...layers.map((ids) => ids.length));
  const maxNodeWidth = direction === "LR" ? 236 : maxBranch >= 4 ? 172 : 240;
  const sizes = new Map(nodes.map((node) => [node.id, measureNode(node, maxNodeWidth)]));
  const layerOf = new Map<string, number>();
  layers.forEach((ids, idx) => ids.forEach((id) => layerOf.set(id, idx)));

  const edgeLabels = valid.map((edge) => measureEdgeLabel(edge.label, direction === "LR" ? 132 : 128));
  const layerGaps: number[] = Array.from({ length: Math.max(0, layers.length - 1) }, () => (direction === "LR" ? 64 : 60));
  const gapCounts = new Map<number, number>();
  valid.forEach((edge, idx) => {
    const meta = edgeLabels[idx];
    if (!meta) return;
    const fromL = layerOf.get(edge.from) ?? 0;
    const toL = layerOf.get(edge.to) ?? 0;
    if (toL === fromL + 1) {
      gapCounts.set(fromL, (gapCounts.get(fromL) ?? 0) + 1);
      const count = gapCounts.get(fromL)!;
      const required = direction === "LR"
        ? meta.width + 32
        : meta.height * (count > 2 ? 2.4 : 1.3) + 32;
      layerGaps[fromL] = Math.max(layerGaps[fromL], Math.ceil(required));
    } else if (toL > fromL + 1) {
      layerGaps[fromL] = Math.max(layerGaps[fromL], direction === "LR" ? 84 : 68);
    }
  });

  const nodeGap = direction === "LR" ? NODE_GAP_LR : NODE_GAP_TB;
  const layerExtent = layers.map((ids) => Math.max(...ids.map((id) =>
    direction === "LR" ? sizes.get(id)!.width : sizes.get(id)!.height)));
  const layerCross = layers.map((ids) => ids.reduce((sum, id, index) => {
    const size = sizes.get(id)!;
    return sum + (direction === "LR" ? size.height : size.width) + (index ? nodeGap : 0);
  }, 0));

  const main = PADDING * 2 + layerExtent.reduce((sum, v) => sum + v, 0) + layerGaps.reduce((sum, v) => sum + v, 0);
  const hasBack = valid.some((edge) => {
    const sL = layerOf.get(edge.from) ?? 0;
    const tL = layerOf.get(edge.to) ?? 0;
    return tL <= sL || back.has(edgeKey(edge));
  });
  const cross = PADDING * 2 + Math.max(...layerCross) + (hasBack ? 44 : 14);
  const boxes = new Map<string, GraphNodeBox>();
  let mainOffset = PADDING;
  layers.forEach((ids, layerIndex) => {
    let crossOffset = PADDING + (cross - PADDING * 2 - layerCross[layerIndex]) / 2;
    for (const id of ids) {
      const size = sizes.get(id)!;
      const box: GraphNodeBox = direction === "LR"
        ? {
            id,
            x: mainOffset + (layerExtent[layerIndex] - size.width) / 2,
            y: crossOffset,
            width: size.width,
            height: size.height,
            labelLines: size.labelLines,
            subtitleLines: size.subtitleLines,
          }
        : {
            id,
            x: crossOffset,
            y: mainOffset + (layerExtent[layerIndex] - size.height) / 2,
            width: size.width,
            height: size.height,
            labelLines: size.labelLines,
            subtitleLines: size.subtitleLines,
          };
      boxes.set(id, box);
      crossOffset += (direction === "LR" ? size.height : size.width) + nodeGap;
    }
    mainOffset += layerExtent[layerIndex] + (layerGaps[layerIndex] ?? 0);
  });

  const gapSlots = new Map<string, number>();
  let backSlot = 0;
  const nodeBoxes = nodes.map((node) => boxes.get(node.id)!);
  const edgePaths = valid.map((edge, idx) => {
    const source = boxes.get(edge.from)!;
    const target = boxes.get(edge.to)!;
    const backward = (direction === "LR" ? target.x <= source.x : target.y <= source.y) || back.has(edgeKey(edge));
    const gapKey = `${layerOf.get(edge.from) ?? 0}-${layerOf.get(edge.to) ?? 0}`;
    const slot = gapSlots.get(gapKey) ?? 0;
    gapSlots.set(gapKey, slot + 1);
    const biases = [0.5, 0.38, 0.62, 0.44, 0.56];
    const tBias = edgeLabels[idx] ? biases[slot % biases.length] : 0.5;
    return routeEdge(source, target, edge, direction, backward, edgeLabels[idx], tBias, backward ? backSlot++ : 0);
  });

  const { extraRight, extraBottom } = resolveLabelCollisions(edgePaths, nodeBoxes, direction);
  return {
    direction,
    width: Math.ceil(Math.max(direction === "LR" ? main : cross, extraRight)),
    height: Math.ceil(Math.max(direction === "LR" ? cross : main, extraBottom)),
    nodes: nodeBoxes,
    edges: edgePaths,
  };
}

/**
 * Deterministic layered layout for a directed graph. Cycles are layered by ignoring
 * DFS back edges, while every valid edge is still routed for display.
 */
export function layoutGraph(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  direction: "auto" | "LR" | "TB" = "auto",
): GraphLayout {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const valid = edges.filter((edge) => edge.from !== edge.to && byId.has(edge.from) && byId.has(edge.to));
  const back = findBackEdges(nodes, valid);
  const layers = layerGroups(nodes, valid, back);
  if (direction === "LR" || direction === "TB") {
    return layoutInDirection(nodes, valid, back, layers, direction);
  }
  const lr = layoutInDirection(nodes, valid, back, layers, "LR");
  if (lr.width <= 720) return lr;
  const tb = layoutInDirection(nodes, valid, back, layers, "TB");
  return tb.width < lr.width ? tb : lr;
}
