#!/usr/bin/env node
/**
 * CI & local verification for zero-import `docs/blood_edf.wasm`.
 * Verifies:
 *   1. Exactly 0 WASM host imports (compile-time zero-capability sandbox).
 *   2. All 3 exported symbols exist: `edf_inspect`, `edf_psd_json`, `edf_synth_demo`.
 *   3. Round-trip synthetic EDF generation -> header inspection -> Welch PSD + bandpowers.
 *   4. Corrupt/truncated inputs fail closed with structured JSON (`ok: false`) and never trap.
 *   5. Prints exact raw, gzip (-9), and brotli (-11) artifact byte sizes.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const wasmPath = path.resolve(process.argv[2] || path.join(import.meta.dirname, "..", "docs", "blood_edf.wasm"));
const bytes = fs.readFileSync(wasmPath);
const mod = await WebAssembly.compile(bytes);
const imports = WebAssembly.Module.imports(mod);
if (imports.length !== 0) {
  throw new Error(`Expected 0 WASM host imports, got ${imports.length}: ${JSON.stringify(imports)}`);
}

const inst = await WebAssembly.instantiate(mod, {});
inst.exports.__wasm_call_ctors?.();
const { memory, blood_alloc, blood_free, edf_inspect, edf_psd_json, edf_synth_demo } = inst.exports;

for (const name of ["edf_inspect", "edf_psd_json", "edf_synth_demo", "blood_alloc", "blood_free"]) {
  if (typeof inst.exports[name] !== "function") {
    throw new Error(`Missing required WASM export: ${name}`);
  }
}

const dec = new TextDecoder();

function synthDemo(fsHz, durSec, f1Milli, f2Milli) {
  let outCap = 1024;
  let outPtr = blood_alloc(outCap, 16) >>> 0;
  try {
    let n = edf_synth_demo(fsHz, durSec, f1Milli, f2Milli, outPtr, outCap);
    if (n < -1) {
      blood_free(outPtr, outCap);
      outCap = -n + 64;
      outPtr = blood_alloc(outCap, 16) >>> 0;
      n = edf_synth_demo(fsHz, durSec, f1Milli, f2Milli, outPtr, outCap);
    }
    if (n <= 0) throw new Error(`edf_synth_demo returned ${n}`);
    return new Uint8Array(memory.buffer, outPtr, n).slice();
  } finally {
    if (outPtr) blood_free(outPtr, outCap);
  }
}

function callInspect(rawBytes) {
  const inPtr = blood_alloc(rawBytes.length || 1, 16) >>> 0;
  let outCap = 4096;
  let outPtr = blood_alloc(outCap, 16) >>> 0;
  try {
    new Uint8Array(memory.buffer).set(rawBytes, inPtr);
    let n = edf_inspect(inPtr, rawBytes.length, outPtr, outCap);
    if (n < 0) {
      blood_free(outPtr, outCap);
      outCap = -n + 64;
      outPtr = blood_alloc(outCap, 16) >>> 0;
      n = edf_inspect(inPtr, rawBytes.length, outPtr, outCap);
    }
    return JSON.parse(dec.decode(new Uint8Array(memory.buffer, outPtr, n)));
  } finally {
    blood_free(inPtr, rawBytes.length || 1);
    blood_free(outPtr, outCap);
  }
}

function callPsd(rawBytes, channel = 0, nperseg = 256) {
  const inPtr = blood_alloc(rawBytes.length || 1, 16) >>> 0;
  let outCap = 16384;
  let outPtr = blood_alloc(outCap, 16) >>> 0;
  try {
    new Uint8Array(memory.buffer).set(rawBytes, inPtr);
    let n = edf_psd_json(inPtr, rawBytes.length, channel, nperseg, outPtr, outCap);
    if (n < 0) {
      blood_free(outPtr, outCap);
      outCap = -n + 64;
      outPtr = blood_alloc(outCap, 16) >>> 0;
      n = edf_psd_json(inPtr, rawBytes.length, channel, nperseg, outPtr, outCap);
    }
    return JSON.parse(dec.decode(new Uint8Array(memory.buffer, outPtr, n)));
  } finally {
    blood_free(inPtr, rawBytes.length || 1);
    blood_free(outPtr, outCap);
  }
}

const synthTremor = synthDemo(256, 6, 5000, 10000);
const insp = callInspect(synthTremor);
const psd = callPsd(synthTremor, 0, 256);
const corrupt = callInspect(new Uint8Array([1, 2, 3, 4, 5]));
const truncated = callInspect(synthTremor.slice(0, 500));

const checks = [
  ["synth_byte_len", synthTremor.length === 768 + 6 * 2 * 256 * 2],
  ["inspect_ok", insp.ok === true && insp.format === "EDF" && insp.header.numSignals === 2],
  ["psd_ok", psd.ok === true && psd.welch.nperseg === 256 && psd.welch.freqsHz.length === 129],
  ["tremor_peak_5hz", Math.abs(psd.bands.tremorPeakHz - 5.0) <= 1.0],
  ["tremor_ratio_high", psd.bands.tremorBandRatio > 0.9],
  ["waveform_preview_present", Array.isArray(psd.waveformPreview?.samples) && psd.waveformPreview.samples.length > 100],
  ["corrupt_rejected_cleanly", corrupt.ok === false && corrupt.error?.code === "TRUNCATED_FILE"],
  ["truncated_rejected_cleanly", truncated.ok === false && truncated.error?.code === "TRUNCATED_FILE"],
];

const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
if (failed.length > 0) {
  console.error(`[FAIL] WASM verification failed: ${failed.join(", ")}`);
  process.exit(1);
}

const gzSize = zlib.gzipSync(bytes, { level: 9 }).length;
const brSize = zlib.brotliCompressSync(bytes, {
  params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
}).length;

console.log(
  `[PASS] WASM verification: ${checks.length}/${checks.length} checks ` +
  `(0 imports, raw=${bytes.length} B, gzip=${gzSize} B, brotli=${brSize} B)`
);
