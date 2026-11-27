import type { CalculatorInput, DecisionInput, DiagramInput } from "./compile.js";
import type { UiSpec } from "./schema/uiSpec.js";

export const MARKUP_RECIPES = {
  guide: "Lead with one clear visual (comparison bar chart, curve, graph, or bar-enabled table). Aim for about 450px in chat; keep detailed explanation in surrounding prose.",
  benchmark: {
    title: "Kernel latency comparison",
    subtitle: "Lower is better; ratios compare against the fastest implementation.",
    markup: `<chart unit="ms" better="low" baseline="min" target={4} targetLabel="SLA">
  <bar label="Triton fused" value={1.8} note="best"/>
  <bar label="PyTorch compile" value={3.2}/>
  <bar label="PyTorch eager" value={8.4}/>
</chart>
<table>
  <column key="impl" label="Implementation" sortable/>
  <column key="ms" label="Latency" unit="ms" bar sortable/>
  <column key="bw" label="Bandwidth" unit="GB/s" bar sortable/>
  <row><cell key="impl" value="Triton fused"/><cell key="ms" value={1.8}/><cell key="bw" value={680}/></row>
  <row><cell key="impl" value="PyTorch compile"/><cell key="ms" value={3.2}/><cell key="bw" value={410}/></row>
  <row><cell key="impl" value="PyTorch eager"/><cell key="ms" value={8.4}/><cell key="bw" value={165}/></row>
</table>`,
  },
  bars: {
    title: "Stage latency breakdown",
    markup: `<plot mode="bar" orientation="horizontal" unit="ms" xLabel="Elapsed time (ms)">
  <point label="Tokenize" value={2.4} tone="primary"/>
  <point label="Prefill" value={38.5} tone="warn"/>
  <point label="Decode (128 tok)" value={19.2} tone="accent"/>
  <point label="Post-process" value={1.1} tone="success"/>
</plot>`,
  },
  grouped: {
    title: "FP16 vs FP8 latency by backend",
    markup: `<chart unit="ms" better="low" baseline="min">
  <bar label="vLLM" series="FP16" value={56.4}/>
  <bar label="vLLM" series="FP8" value={24.5}/>
  <bar label="SGLang" series="FP16" value={51.0}/>
  <bar label="SGLang" series="FP8" value={27.1}/>
</chart>`,
  },
  flow: {
    title: "From request to response",
    subtitle: "How a local request reaches the model.",
    markup: `<box align="center" gap="sm">
  <box tint="primary" align="center" radius="lg" padding="sm" gap="none">
    <icon name="terminal" tint="primary"/>
    <title>Client</title>
    <caption>Sends the request</caption>
  </box>
  <icon name="arrow-down" label="Then"/>
  <box tint="accent" align="center" radius="lg" padding="sm" gap="none">
    <icon name="server" tint="accent"/>
    <title>Runtime</title>
    <caption>Queues and batches the input</caption>
  </box>
  <icon name="arrow-down" label="Then"/>
  <box tint="success" align="center" radius="lg" padding="sm" gap="none">
    <icon name="cpu" tint="success"/>
    <title>Model</title>
    <caption>Generates the response</caption>
  </box>
</box>`,
  },
  curve: {
    title: "How steep is this line?",
    subtitle: "Change the slope or intercept to see the result at x = 2.",
    markup: `<slider id="a" label="Slope" min={-5} max={5} step={0.5} default={2}/>
<slider id="b" label="Intercept" min={-4} max={4} step={0.5} default={1}/>
<plot mode="line" xMin={-4} xMax={4} xLabel="x" yLabel="f(x)">
  <curve label="f(x)" formula={a * x + b}/>
</plot>
<stats>
  <stat label="f(2)" formula={2 * a + b} tone="primary"/>
</stats>`,
  },
  diagram: {
    title: "Where does a request go?",
    markup: `<graph>
  <node id="client" label="Client" icon="terminal" detail="Sends the request"/>
  <node id="runtime" label="Runtime" icon="server" detail="Queues and batches the input"/>
  <node id="model" label="Model" icon="cpu" detail="Generates the response"/>
  <edge from="client" to="runtime"/>
  <edge from="runtime" to="model"/>
</graph>`,
  },
  table: {
    title: "Compare worker capacity",
    markup: `<slider id="batch" label="Batch size" min={1} max={8} default={2}/>
<table>
  <column key="worker" label="Worker"/>
  <column key="slots" label="Batch capacity" align="end" formula={slots * batch}/>
  <row><cell column="worker" value="Worker A"/><cell column="slots" value={3}/></row>
  <row><cell column="worker" value="Worker B"/><cell column="slots" value={5}/></row>
</table>`,
  },
  stepper: {
    title: "Step through a 3-stage trace",
    markup: `<slider id="step" label="Step" min={1} max={3} default={1}/>
<var id="stage" formula={step == 1 ? 'parse' : step == 2 ? 'compile' : 'emit'}/>
<actions>
  <button action="step_var" label="Prev" var="step" delta={-1}/>
  <button action="step_var" label="Next" var="step" delta={1}/>
  <button action="set_var" label="Reset" var="step" value={1}/>
</actions>
<code language="ts" activeLineFormula={step}>const ast = parse(src);
const ir = lower(ast);
return emit(ir);</code>
<stats>
  <stat label="Current stage" formula={stage} tone="accent"/>
</stats>`,
  },
  ieee754: {
    title: "IEEE 754 single-precision float (32-bit)",
    markup: `<bits selectVar="part">
  <field id="sign" label="Sign" bits={1} value="0" tone="warn" detail="1 bit: 0 = positive, 1 = negative"/>
  <field id="exp" label="Exponent" bits={8} value="127 (bias 127)" tone="primary" detail="8 bits: unbiased exponent = raw - 127"/>
  <field id="frac" label="Mantissa" bits={23} value="0.5 (1.5 × 2^0)" tone="success" detail="23 bits: fractional precision with implicit leading 1"/>
</bits>`,
  },
};

export const SVG_EXAMPLES: Record<string, UiSpec> = {
  capacity: {
    title: "Capacity allocation", subtitle: "Illustrative units, not measured memory usage.",
    blocks: [
      { kind: "controls", controls: [{ kind: "slider", id: "used", label: "Used", min: 0, max: 12, defaultValue: 4 }] },
      { kind: "stats", items: [{ label: "Used", formula: "used", unit: "GB" }] },
      { kind: "svg", width: 280, height: 64, elements: [
        { type: "rect", x: 10, y: 8, width: 240, height: 20, rx: 4, fill: "muted", opacity: 0.2 },
        { type: "rect", x: 10, y: 8, widthFormula: "used * 20", height: 20, rx: 4, fill: "primary" },
        { type: "text", x: 10, y: 52, textFormula: "used + ' / 12 GB'", fontSize: 14 },
      ] },
    ],
  },
  flow: {
    title: "Request flow", blocks: [{ kind: "svg", width: 300, height: 100, elements: [
      { type: "rect", x: 10, y: 20, width: 90, height: 40, rx: 5, fill: "primary", opacity: 0.25 },
      { type: "text", x: 55, y: 45, text: "Request", textAnchor: "middle", fontSize: 13 },
      { type: "line", x1: 110, y1: 40, x2: 180, y2: 40, stroke: "muted", strokeWidth: 2 },
      { type: "polygon", points: "180,35 188,40 180,45", fill: "muted" },
      { type: "rect", x: 198, y: 20, width: 90, height: 40, rx: 5, fill: "accent", opacity: 0.25 },
      { type: "text", x: 243, y: 45, text: "Worker", textAnchor: "middle", fontSize: 13 },
    ] }],
  },
  size: {
    title: "Reactive dimensions", blocks: [
      { kind: "controls", controls: [{ kind: "slider", id: "size", label: "Size", min: 10, max: 100, defaultValue: 40 }] },
      { kind: "svg", width: 240, height: 140, elements: [
        { type: "rect", x: 10, y: 10, widthFormula: "size * 2", heightFormula: "size", rx: 4, fill: "success", opacity: 0.5 },
        { type: "text", x: 10, y: 130, textFormula: "size * 2 + ' × ' + size", fontSize: 14 },
      ] },
    ],
  },
};

/** Minimal copy-paste recipes for the shortcut tools. */
export const RECIPES: { calculator: CalculatorInput; decision: DecisionInput; diagram: DiagramInput } = {
  calculator: {
    title: "GPU memory and throughput budget",
    subtitle: "Tune quantization, context, and batching before choosing runtime flags.",
    inputs: [
      { id: "quant", kind: "select", label: "Weights format", options: ["Q4_K", "Q8_0", "FP16"], defaultValue: "Q4_K" },
      { id: "context", kind: "slider", label: "Context window", min: 2, max: 64, step: 2, defaultValue: 16, unit: "K" },
      { id: "batch", kind: "slider", label: "Concurrent sequences", min: 1, max: 8, defaultValue: 2 },
      { id: "flash", kind: "toggle", label: "KV cache compression", defaultValue: true },
    ],
    metrics: [
      { label: "Estimated VRAM", formula: "round((quant == 'FP16' ? 15.2 : (quant == 'Q8_0' ? 8.6 : 4.6)) + context * batch * (flash ? 0.045 : 0.072) + 0.8, 1)", unit: "GB", precision: 1, warnAbove: 12 },
    ],
    bars: [
      { label: "Weights", formula: "quant == 'FP16' ? 15.2 : (quant == 'Q8_0' ? 8.6 : 4.6)", unit: "GB" },
      { label: "KV cache", formula: "round(context * batch * (flash ? 0.045 : 0.072), 1)", unit: "GB", tone: "accent" },
    ],
    template: "llama-server -m <model> -c {{context}}K --parallel {{batch}}",
    templateLanguage: "bash",
  },
  decision: {
    title: "Choose a serving stack",
    subtitle: "Single 12 GB GPU, mostly local single-user workloads.",
    options: [
      { id: "llamacpp", label: "llama.cpp", description: "Zero-Python binary, offload support.", recommended: true },
      { id: "vllm", label: "vLLM", description: "Mature paged attention serving stack." },
      { id: "sglang", label: "SGLang", description: "Prefix reuse for high-concurrency traffic." },
    ],
    criteria: [
      { label: "Single consumer GPU", values: ["Native", "Heavier base footprint", "CUDA-focused"], winner: 0 },
      { label: "High concurrency", values: ["Basic slot batching", "PagedAttention", "RadixAttention"], winner: 2 },
      { label: "Cross-platform", values: ["CUDA, Metal, Vulkan, CPU", "CUDA / ROCm", "CUDA primary"], winner: 0 },
    ],
  },
  diagram: {
    title: "Reactive request path",
    subtitle: "Toggle KV cache compression to highlight the secondary path.",
    direction: "LR",
    nodes: [
      { id: "client", label: "Client", role: "Browser" },
      { id: "api", label: "API", role: "Node service" },
      { id: "worker", label: "GPU worker", role: "CUDA", valueFormula: "panel * 4", unit: "ms" },
      { id: "cache", label: "KV cache", role: "Memory pool" },
    ],
    edges: [
      { from: "client", to: "api", label: "HTTP" },
      { from: "api", to: "worker", label: "batch" },
      { from: "worker", to: "cache", label: "paged" },
      { from: "cache", to: "api", label: "reuse", dashed: true, activeFormula: "compress" },
    ],
    inputs: [
      { kind: "toggle", id: "compress", label: "KV cache compression", defaultValue: false },
      { kind: "slider", id: "panel", label: "Batch panel", min: 1, max: 16, defaultValue: 4, unit: "ms" },
    ],
  },
};
