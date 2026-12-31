const dec = new TextDecoder();

let wasmModule = null;
let wasmInstance = null;
let currentBytes = null;
let currentFileName = "synthetic_tremor_5hz_10hz.edf";
let currentInspect = null;
let currentPsd = null;

const PRESETS = {
  tremor: {
    label: "Synthetic Tremor (5.0 Hz + 10.0 Hz Harmonic)",
    filename: "synthetic_tremor_5hz_10hz.edf",
    kind: "edf",
    fsHz: 256,
    durationSec: 6,
    f1Milli: 5000,
    f2Milli: 10000,
  },
  alpha: {
    label: "Synthetic EEG Alpha (10.0 Hz) + Delta (2.0 Hz)",
    filename: "synthetic_eeg_alpha10_delta2.edf",
    kind: "edf",
    fsHz: 256,
    durationSec: 6,
    f1Milli: 10000,
    f2Milli: 2000,
  },
  beta: {
    label: "Synthetic High-Beta (22.0 Hz)",
    filename: "synthetic_high_beta_22hz.edf",
    kind: "edf",
    fsHz: 256,
    durationSec: 6,
    f1Milli: 22000,
    f2Milli: 0,
  },
  bdf24: {
    label: "Synthetic 24-bit BioSemi BDF (5.5 Hz Tremor + 11.0 Hz)",
    filename: "synthetic_bdf24_tremor_5.5hz.bdf",
    kind: "bdf24",
    fsHz: 256,
    durationSec: 6,
    f1Hz: 5.5,
    f2Hz: 11.0,
  },
};

const statusWasmEl = document.getElementById("wasm-status");
const runStatusEl = document.getElementById("run-status");
const channelSelect = document.getElementById("channel-select");
const npersegSelect = document.getElementById("nperseg-select");
const dropzone = document.getElementById("dropzone");
const fileInput = document.getElementById("file-input");
const downloadBtn = document.getElementById("download-edf-btn");
const benchBtn = document.getElementById("bench-btn");
const benchOutput = document.getElementById("bench-output");
const themeToggle = document.getElementById("theme-toggle");

const mFormat = document.getElementById("m-format");
const mPeak = document.getElementById("m-peak");
const mTremorPeak = document.getElementById("m-tremor-peak");
const mTremorRatio = document.getElementById("m-tremor-ratio");
const mLatency = document.getElementById("m-latency");
const waveMeta = document.getElementById("wave-meta");
const psdMeta = document.getElementById("psd-meta");
const waveformSvg = document.getElementById("waveform-svg");
const psdSvg = document.getElementById("psd-svg");
const bandTbody = document.getElementById("band-tbody");
const headerTbody = document.getElementById("header-tbody");

function instantiateWasm() {
  const inst = new WebAssembly.Instance(wasmModule, {});
  if (inst.exports.__wasm_call_ctors) {
    inst.exports.__wasm_call_ctors();
  }
  wasmInstance = inst;
}

async function loadWasm() {
  const resp = await fetch("blood_edf.wasm");
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const bytes = await resp.arrayBuffer();
  wasmModule = await WebAssembly.compile(bytes);
  const imports = WebAssembly.Module.imports(wasmModule);
  instantiateWasm();
  statusWasmEl.textContent = `ready (${(bytes.byteLength / 1024).toFixed(1)} KiB · ${imports.length} imports)`;
}

function wasmSynthEdf(fsHz, durSec, f1Milli, f2Milli) {
  const e = wasmInstance.exports;
  let outCap = 2048;
  let outPtr = 0;
  try {
    outPtr = e.blood_alloc(outCap, 16) >>> 0;
    let n = e.edf_synth_demo(fsHz, durSec, f1Milli, f2Milli, outPtr, outCap);
    if (n < -1) {
      e.blood_free(outPtr, outCap);
      outPtr = 0;
      outCap = -n + 64;
      outPtr = e.blood_alloc(outCap, 16) >>> 0;
      n = e.edf_synth_demo(fsHz, durSec, f1Milli, f2Milli, outPtr, outCap);
    }
    if (n <= 0) throw new Error(`edf_synth_demo returned ${n}`);
    return new Uint8Array(e.memory.buffer, outPtr, n).slice();
  } catch (err) {
    instantiateWasm();
    throw err;
  } finally {
    if (e === wasmInstance.exports && outPtr) {
      e.blood_free(outPtr, outCap);
    }
  }
}

function buildSyntheticBdf24(fsHz, durationSec, f1Hz, f2Hz) {
  const ns = 1;
  const headerBytes = (ns + 1) * 256;
  const dataBytes = durationSec * ns * fsHz * 3;
  const buf = new Uint8Array(headerBytes + dataBytes);
  let pos = 0;
  const putAscii = (s, w) => {
    for (let i = 0; i < w; i++) {
      buf[pos++] = i < s.length ? s.charCodeAt(i) : 32;
    }
  };
  buf[pos++] = 0xff;
  putAscii("BIOSEMI", 7);
  putAscii("X X X X SYNTHETIC_BDF24", 80);
  putAscii("Startdate 01-JAN-2026 X X blood-edf-0.9.0", 80);
  putAscii("01.01.26", 8);
  putAscii("00.00.00", 8);
  putAscii(String(headerBytes), 8);
  putAscii("24BIT", 44);
  putAscii(String(durationSec), 8);
  putAscii("1", 8);
  putAscii(String(ns), 4);

  putAscii("BDF24 CH1", 16);
  putAscii("Synthetic 24-bit oscillator", 80);
  putAscii("uV", 8);
  putAscii("-500", 8);
  putAscii("500", 8);
  putAscii("-8388608", 8);
  putAscii("8388607", 8);
  putAscii("None (synthetic 24-bit)", 80);
  putAscii(String(fsHz), 8);
  putAscii("", 32);

  const tau = Math.PI * 2;
  for (let r = 0; r < durationSec; r++) {
    const base = r * fsHz;
    for (let k = 0; k < fsHz; k++) {
      const t = (base + k) / fsHz;
      const phys = Math.max(
        -500,
        Math.min(500, 140 * Math.sin(tau * f1Hz * t) + 45 * Math.sin(tau * f2Hz * t))
      );
      let dig = Math.round(-8388608 + ((phys + 500) / 1000) * 16777215);
      dig = Math.max(-8388608, Math.min(8388607, dig));
      const u = dig < 0 ? dig + 16777216 : dig;
      buf[pos++] = u & 0xff;
      buf[pos++] = (u >> 8) & 0xff;
      buf[pos++] = (u >> 16) & 0xff;
    }
  }
  return buf;
}

function wasmInspect(rawBytes) {
  const e = wasmInstance.exports;
  let inPtr = 0;
  let outPtr = 0;
  let outCap = 8192;
  try {
    inPtr = e.blood_alloc(rawBytes.length || 1, 16) >>> 0;
    outPtr = e.blood_alloc(outCap, 16) >>> 0;
    new Uint8Array(e.memory.buffer).set(rawBytes, inPtr);
    let n = e.edf_inspect(inPtr, rawBytes.length, outPtr, outCap);
    if (n < 0) {
      e.blood_free(outPtr, outCap);
      outPtr = 0;
      outCap = -n + 64;
      outPtr = e.blood_alloc(outCap, 16) >>> 0;
      n = e.edf_inspect(inPtr, rawBytes.length, outPtr, outCap);
    }
    return JSON.parse(dec.decode(new Uint8Array(e.memory.buffer, outPtr, n)));
  } catch (err) {
    instantiateWasm();
    throw err;
  } finally {
    if (e === wasmInstance.exports) {
      if (inPtr) e.blood_free(inPtr, rawBytes.length || 1);
      if (outPtr) e.blood_free(outPtr, outCap);
    }
  }
}

function wasmPsd(rawBytes, channel, nperseg) {
  const e = wasmInstance.exports;
  let inPtr = 0;
  let outPtr = 0;
  let outCap = 32768;
  try {
    inPtr = e.blood_alloc(rawBytes.length || 1, 16) >>> 0;
    outPtr = e.blood_alloc(outCap, 16) >>> 0;
    new Uint8Array(e.memory.buffer).set(rawBytes, inPtr);
    let n = e.edf_psd_json(inPtr, rawBytes.length, channel, nperseg, outPtr, outCap);
    if (n < 0) {
      e.blood_free(outPtr, outCap);
      outPtr = 0;
      outCap = -n + 64;
      outPtr = e.blood_alloc(outCap, 16) >>> 0;
      n = e.edf_psd_json(inPtr, rawBytes.length, channel, nperseg, outPtr, outCap);
    }
    return JSON.parse(dec.decode(new Uint8Array(e.memory.buffer, outPtr, n)));
  } catch (err) {
    instantiateWasm();
    throw err;
  } finally {
    if (e === wasmInstance.exports) {
      if (inPtr) e.blood_free(inPtr, rawBytes.length || 1);
      if (outPtr) e.blood_free(outPtr, outCap);
    }
  }
}

function svgEl(tag, attrs = {}, text = null) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  if (text !== null) el.textContent = text;
  return el;
}

function renderWaveform(psdData) {
  waveformSvg.replaceChildren();
  const samples = psdData.waveformPreview?.samples || [];
  const winSec = psdData.waveformPreview?.windowSec || 2.0;
  const W = 880;
  const H = 210;
  const pad = { l: 58, r: 18, t: 16, b: 32 };
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;

  if (samples.length < 2) return;

  let minV = Infinity;
  let maxV = -Infinity;
  for (const v of samples) {
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  if (maxV - minV < 1e-6) {
    maxV += 1;
    minV -= 1;
  }
  const margin = (maxV - minV) * 0.1;
  const yMin = minV - margin;
  const yMax = maxV + margin;

  // Horizontal grid + Y labels
  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    const y = pad.t + frac * ph;
    const val = yMax - frac * (yMax - yMin);
    waveformSvg.appendChild(svgEl("line", { x1: pad.l, y1: y, x2: W - pad.r, y2: y, class: "plot-grid" }));
    waveformSvg.appendChild(
      svgEl("text", { x: pad.l - 8, y: y + 4, "text-anchor": "end", class: "plot-axis-text" }, val.toFixed(0))
    );
  }

  // X ticks
  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    const x = pad.l + frac * pw;
    const t = frac * winSec;
    waveformSvg.appendChild(
      svgEl("text", { x, y: H - 10, "text-anchor": "middle", class: "plot-axis-text" }, `${t.toFixed(2)}s`)
    );
  }

  const pts = samples.map((v, idx) => {
    const x = pad.l + (idx / (samples.length - 1)) * pw;
    const y = pad.t + ((yMax - v) / (yMax - yMin)) * ph;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  waveformSvg.appendChild(svgEl("polyline", { points: pts.join(" "), class: "plot-wave" }));

  waveMeta.textContent = `${psdData.channelLabel} · ${psdData.sampleRateHz} Hz · RMS ${psdData.stats.rms.toFixed(1)} ${psdData.physDim} · showing first ${winSec.toFixed(2)}s`;
}

function renderPsd(psdData) {
  psdSvg.replaceChildren();
  const freqs = psdData.welch?.freqsHz || [];
  const psd = psdData.welch?.psd || [];
  const W = 880;
  const H = 250;
  const pad = { l: 64, r: 20, t: 22, b: 36 };
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;

  if (freqs.length < 2) return;

  const nyq = freqs[freqs.length - 1];
  const maxFreq = Math.min(nyq, 40.0);
  const visIdx = [];
  let maxP = 0;
  for (let i = 0; i < freqs.length; i++) {
    if (freqs[i] <= maxFreq + 1e-6) {
      visIdx.push(i);
      if (i > 0 && psd[i] > maxP) maxP = psd[i];
    }
  }
  if (maxP <= 0) maxP = 1;
  const yMax = maxP * 1.15;

  const xOf = (f) => pad.l + (Math.max(0, Math.min(maxFreq, f)) / maxFreq) * pw;
  const yOf = (p) => pad.t + (1 - Math.max(0, p) / yMax) * ph;

  // Hatch pattern for Tremor 3-12 Hz zone (EvilCharts pattern)
  const defs = svgEl("defs");
  const pat = svgEl("pattern", {
    id: "hatch-tremor",
    width: 8,
    height: 8,
    patternUnits: "userSpaceOnUse",
    patternTransform: "rotate(45)",
  });
  pat.appendChild(svgEl("line", { x1: 0, y1: 0, x2: 0, y2: 8, class: "plot-hatch-tremor" }));
  defs.appendChild(pat);
  psdSvg.appendChild(defs);

  // Shaded clinical EEG bands
  const bandDefs = [
    { lo: 0.5, hi: 4.0, varName: "var(--band-delta)" },
    { lo: 4.0, hi: 8.0, varName: "var(--band-theta)" },
    { lo: 8.0, hi: 13.0, varName: "var(--band-alpha)" },
    { lo: 13.0, hi: 30.0, varName: "var(--band-beta)" },
  ];
  for (const b of bandDefs) {
    if (b.lo < maxFreq) {
      const x1 = xOf(b.lo);
      const x2 = xOf(Math.min(b.hi, maxFreq));
      psdSvg.appendChild(
        svgEl("rect", { x: x1, y: pad.t, width: Math.max(0, x2 - x1), height: ph, fill: b.varName })
      );
    }
  }

  // Tremor 3-12 Hz diagonal hatch overlay
  if (maxFreq >= 3.0) {
    const tx1 = xOf(3.0);
    const tx2 = xOf(Math.min(12.0, maxFreq));
    psdSvg.appendChild(
      svgEl("rect", { x: tx1, y: pad.t, width: Math.max(0, tx2 - tx1), height: ph, fill: "url(#hatch-tremor)" })
    );
  }

  // Horizontal grid lines
  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    const y = pad.t + frac * ph;
    const val = yMax * (1 - frac);
    psdSvg.appendChild(svgEl("line", { x1: pad.l, y1: y, x2: W - pad.r, y2: y, class: "plot-grid" }));
    psdSvg.appendChild(
      svgEl("text", { x: pad.l - 8, y: y + 4, "text-anchor": "end", class: "plot-axis-text" }, val.toFixed(0))
    );
  }

  // X frequency ticks (every 5 Hz)
  for (let f = 0; f <= maxFreq; f += 5) {
    const x = xOf(f);
    psdSvg.appendChild(svgEl("line", { x1: x, y1: pad.t, x2: x, y2: pad.t + ph, class: "plot-grid" }));
    psdSvg.appendChild(
      svgEl("text", { x, y: H - 12, "text-anchor": "middle", class: "plot-axis-text" }, `${f} Hz`)
    );
  }

  // Area + Spectrum polyline
  const linePts = visIdx.map((i) => `${xOf(freqs[i]).toFixed(1)},${yOf(psd[i]).toFixed(1)}`);
  const areaPts = [
    `${xOf(freqs[visIdx[0]]).toFixed(1)},${(pad.t + ph).toFixed(1)}`,
    ...linePts,
    `${xOf(freqs[visIdx[visIdx.length - 1]]).toFixed(1)},${(pad.t + ph).toFixed(1)}`,
  ];
  psdSvg.appendChild(svgEl("polygon", { points: areaPts.join(" "), class: "plot-psd-area" }));
  psdSvg.appendChild(svgEl("polyline", { points: linePts.join(" "), class: "plot-psd-line" }));

  // Peak annotation marker
  const pkF = psdData.welch.peakFreqHz;
  const pkP = psdData.welch.peakPsd;
  if (pkF > 0 && pkF <= maxFreq) {
    const px = xOf(pkF);
    const py = yOf(pkP);
    psdSvg.appendChild(svgEl("line", { x1: px, y1: pad.t, x2: px, y2: pad.t + ph, class: "plot-peak-rule" }));
    psdSvg.appendChild(svgEl("circle", { cx: px, cy: py, r: 4.5, class: "plot-peak-dot" }));
    const anchor = px > W - 180 ? "end" : "start";
    const dx = anchor === "end" ? -10 : 10;
    psdSvg.appendChild(
      svgEl(
        "text",
        { x: px + dx, y: Math.max(pad.t + 14, py - 4), "text-anchor": anchor, class: "plot-peak-label" },
        `Peak ${pkF.toFixed(1)} Hz (${pkP.toFixed(1)} ${psdData.physDim}²/Hz)`
      )
    );
  }

  // Interactive hover bin inspection
  const binW = pw / Math.max(1, visIdx.length);
  for (const idx of visIdx) {
    const f = freqs[idx];
    const p = psd[idx];
    const rect = svgEl("rect", {
      x: Math.max(pad.l, xOf(f) - binW / 2),
      y: pad.t,
      width: Math.max(4, binW),
      height: ph,
      class: "plot-hit",
    });
    rect.addEventListener("mouseenter", () => {
      psdMeta.textContent = `Bin ${f.toFixed(2)} Hz · PSD ${p.toFixed(2)} ${psdData.physDim}²/Hz · df=${psdData.welch.dfHz.toFixed(2)} Hz (${psdData.welch.numSegments} segs)`;
    });
    psdSvg.appendChild(rect);
  }

  psdMeta.textContent = `nperseg=${psdData.welch.nperseg} · df=${psdData.welch.dfHz.toFixed(2)} Hz · ${psdData.welch.numSegments} Hann segments · Dominant: ${psdData.bands.dominantBand}`;
}

function renderTables(insp, psdData) {
  const b = psdData.bands;
  const unit = `${psdData.physDim}²`;
  const bandRows = [
    ["Delta", "0.5 – 4.0", b.delta, b.deltaRel],
    ["Theta", "4.0 – 8.0", b.theta, b.thetaRel],
    ["Alpha", "8.0 – 13.0", b.alpha, b.alphaRel],
    ["Beta", "13.0 – 30.0", b.beta, b.betaRel],
    ["Tremor Band", "3.0 – 12.0", b.tremorBand, b.tremorBandRatio],
    ["Total Spectrum", `0.5 – ${(psdData.sampleRateHz / 2).toFixed(0)}`, b.total, 1.0],
  ];

  bandTbody.replaceChildren();
  for (const [name, rng, pwr, rel] of bandRows) {
    const tr = document.createElement("tr");
    if (name === "Tremor Band") tr.className = "row-highlight";
    const tdName = document.createElement("td");
    const strong = document.createElement("strong");
    strong.textContent = name;
    tdName.appendChild(strong);
    const tdRng = document.createElement("td");
    tdRng.className = "mono tabular";
    tdRng.textContent = rng;
    const tdPwr = document.createElement("td");
    tdPwr.className = "num mono tabular";
    tdPwr.textContent = `${pwr.toFixed(1)} ${unit}`;
    const tdRel = document.createElement("td");
    tdRel.className = "num mono tabular";
    tdRel.textContent = `${(rel * 100).toFixed(1)}%`;
    tr.append(tdName, tdRng, tdPwr, tdRel);
    bandTbody.appendChild(tr);
  }

  const h = insp.header;
  const metaRows = [
    ["File / Buffer", `${currentFileName} (${insp.fileBytes.toLocaleString()} B)`],
    ["Format", `${insp.format} (${h.bytesPerSample * 8}-bit LE)`],
    ["Signals", `${h.numSignals} channel(s) · ${h.headerBytes} B header`],
    ["Records", `${h.numDataRecords} × ${h.recordDurationSec}s (${h.totalDurationSec.toFixed(1)}s total)`],
    ["Patient ID", h.patientId || "(blank)"],
    ["Recording ID", h.recordingId || "(blank)"],
  ];
  headerTbody.replaceChildren();
  for (const [k, v] of metaRows) {
    const tr = document.createElement("tr");
    const tdK = document.createElement("td");
    tdK.textContent = k;
    const tdV = document.createElement("td");
    tdV.className = "mono";
    tdV.textContent = v;
    tr.append(tdK, tdV);
    headerTbody.appendChild(tr);
  }
}

function populateChannels(insp) {
  const prev = Number.parseInt(channelSelect.value || "0", 10);
  channelSelect.replaceChildren();
  for (const s of insp.signals) {
    const opt = document.createElement("option");
    opt.value = String(s.index);
    opt.textContent = `CH ${s.index} · ${s.label} (${s.sampleRateHz} Hz)`;
    channelSelect.appendChild(opt);
  }
  channelSelect.value = prev < insp.signals.length ? String(prev) : "0";
}

function clearAnalysisView(codeLabel, message) {
  runStatusEl.textContent = message;
  runStatusEl.classList.add("status-error");
  mFormat.textContent = codeLabel;
  mPeak.textContent = "—";
  mTremorPeak.textContent = "—";
  mTremorRatio.textContent = "—";
  mLatency.textContent = "—";
  waveMeta.textContent = "No valid waveform loaded";
  psdMeta.textContent = "No valid PSD computed";
  waveformSvg.replaceChildren();
  psdSvg.replaceChildren();
  bandTbody.replaceChildren();
  headerTbody.replaceChildren();
}

function analyzeCurrentBuffer(resetChannels = false) {
  if (!wasmInstance || !currentBytes) return;
  runStatusEl.classList.remove("status-error");
  try {
    const t0 = performance.now();
    const insp = wasmInspect(currentBytes);
    if (!insp.ok) {
      clearAnalysisView(
        insp.error?.code || "ERROR",
        `Validation rejected (${insp.error?.code || "ERROR"}): ${insp.error?.message || "Invalid EDF/BDF file"}`
      );
      return;
    }
    currentInspect = insp;
    if (resetChannels) populateChannels(insp);
    const ch = Number.parseInt(channelSelect.value || "0", 10);
    const nperseg = Number.parseInt(npersegSelect.value || "256", 10);
    const psdData = wasmPsd(currentBytes, ch, nperseg);
    const elapsedMs = performance.now() - t0;

    if (!psdData.ok) {
      clearAnalysisView(
        psdData.error?.code || "DSP_ERROR",
        `DSP rejected (${psdData.error?.code || "DSP_ERROR"}): ${psdData.error?.message || "Spectral analysis failed"}`
      );
      return;
    }
    currentPsd = psdData;

    mFormat.textContent = `${insp.format} (${insp.header.bytesPerSample * 8}-bit)`;
    mPeak.textContent = `${psdData.welch.peakFreqHz.toFixed(1)} Hz`;
    mTremorPeak.textContent = `${psdData.bands.tremorPeakHz.toFixed(1)} Hz`;
    mTremorRatio.textContent = `${(psdData.bands.tremorPeakToTotalRatio * 100).toFixed(1)}%`;
    mLatency.textContent = `${(elapsedMs * 1000).toFixed(0)} us`;

    renderWaveform(psdData);
    renderPsd(psdData);
    renderTables(insp, psdData);
    runStatusEl.textContent = `Parsed ${currentFileName} (${currentBytes.length.toLocaleString()} B) in ${(elapsedMs * 1000).toFixed(0)} us via zero-import blood_edf.wasm`;
  } catch (err) {
    clearAnalysisView("RUNTIME_ERROR", `WASM analysis error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function selectPreset(key) {
  const preset = PRESETS[key];
  if (!preset || !wasmInstance) return;
  for (const btn of document.querySelectorAll(".seg-btn")) {
    btn.setAttribute("aria-pressed", btn.dataset.preset === key ? "true" : "false");
  }
  currentFileName = preset.filename;
  if (preset.kind === "bdf24") {
    currentBytes = buildSyntheticBdf24(preset.fsHz, preset.durationSec, preset.f1Hz, preset.f2Hz);
  } else {
    currentBytes = wasmSynthEdf(preset.fsHz, preset.durationSec, preset.f1Milli, preset.f2Milli);
  }
  analyzeCurrentBuffer(true);
}

// Event listeners
for (const btn of document.querySelectorAll(".seg-btn")) {
  btn.addEventListener("click", () => selectPreset(btn.dataset.preset));
}

channelSelect.addEventListener("change", () => analyzeCurrentBuffer(false));
npersegSelect.addEventListener("change", () => analyzeCurrentBuffer(false));

function handleFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    currentFileName = file.name;
    currentBytes = new Uint8Array(reader.result);
    for (const btn of document.querySelectorAll(".seg-btn")) {
      btn.setAttribute("aria-pressed", "false");
    }
    analyzeCurrentBuffer(true);
  };
  reader.readAsArrayBuffer(file);
}

dropzone.addEventListener("click", () => fileInput.click());
dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fileInput.click();
  }
});
fileInput.addEventListener("change", (e) => handleFile(e.target.files?.[0]));
dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropzone.classList.add("dragover");
});
dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  handleFile(e.dataTransfer?.files?.[0]);
});

downloadBtn.addEventListener("click", () => {
  if (!currentBytes) return;
  const blob = new Blob([currentBytes], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = currentFileName;
  a.click();
  URL.revokeObjectURL(url);
});

benchBtn.addEventListener("click", () => {
  if (!wasmInstance || !currentBytes) return;
  const ch = Number.parseInt(channelSelect.value || "0", 10);
  const nperseg = Number.parseInt(npersegSelect.value || "256", 10);
  const iters = 200;
  // Warmup
  for (let i = 0; i < 10; i++) wasmPsd(currentBytes, ch, nperseg);
  const t0 = performance.now();
  let lastPeak = 0;
  for (let i = 0; i < iters; i++) {
    const r = wasmPsd(currentBytes, ch, nperseg);
    lastPeak = r.welch?.peakFreqHz || 0;
  }
  const dtMs = performance.now() - t0;
  const avgUs = (dtMs * 1000) / iters;
  const ops = Math.round(1e6 / avgUs);
  benchOutput.hidden = false;
  benchOutput.textContent =
    `Live Browser WASM Benchmark (${iters}× edf_psd_json on ${currentBytes.length.toLocaleString()} B): ` +
    `${avgUs.toFixed(1)} us/op (${ops.toLocaleString()} ops/s, peak ${lastPeak.toFixed(1)} Hz, 0 host imports)`;
});

themeToggle.addEventListener("click", () => {
  const isLight = document.documentElement.getAttribute("data-theme") === "light";
  if (isLight) {
    document.documentElement.removeAttribute("data-theme");
    themeToggle.textContent = "Light mode";
  } else {
    document.documentElement.setAttribute("data-theme", "light");
    themeToggle.textContent = "Dark mode";
  }
});

// Boot
loadWasm()
  .then(() => selectPreset("tremor"))
  .catch((err) => {
    statusWasmEl.textContent = `error (${err.message})`;
    runStatusEl.textContent = `Failed to load blood_edf.wasm: ${err.message}`;
  });
