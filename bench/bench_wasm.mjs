#!/usr/bin/env node
/**
 * Benchmark zero-import `docs/blood_edf.wasm` inside Node.js V8 on the exact same
 * 10s @ 256 Hz 2-channel synthetic EDF workload (`edf_psd_json`, including full JSON output).
 */
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

const wasmPath = path.resolve(process.argv[2] || path.join(import.meta.dirname, "..", "docs", "blood_edf.wasm"));
const iters = Number.parseInt(process.argv[3] || "550", 10);

const bytes = fs.readFileSync(wasmPath);
const mod = await WebAssembly.compile(bytes);
const inst = await WebAssembly.instantiate(mod, {});
inst.exports.__wasm_call_ctors?.();
const { memory, blood_alloc, blood_free, edf_psd_json, edf_synth_demo } = inst.exports;

// Generate 10s @ 256 Hz synthetic EDF via WASM
let synthCap = 12000;
let synthPtr = blood_alloc(synthCap, 16) >>> 0;
let synthLen = edf_synth_demo(256, 10, 5000, 10000, synthPtr, synthCap);
if (synthLen < 0) {
  blood_free(synthPtr, synthCap);
  synthCap = -synthLen + 64;
  synthPtr = blood_alloc(synthCap, 16) >>> 0;
  synthLen = edf_synth_demo(256, 10, 5000, 10000, synthPtr, synthCap);
}
const raw = new Uint8Array(memory.buffer, synthPtr, synthLen).slice();
blood_free(synthPtr, synthCap);

const inPtr = blood_alloc(raw.length, 16) >>> 0;
const outCap = 32768;
const outPtr = blood_alloc(outCap, 16) >>> 0;
new Uint8Array(memory.buffer).set(raw, inPtr);

// Warmup
for (let i = 0; i < 20; i++) {
  const n = edf_psd_json(inPtr, raw.length, 0, 256, outPtr, outCap);
  if (n <= 0) throw new Error(`edf_psd_json warmup failed: ${n}`);
}

const samplesNs = [];
let checksum = 0;
const batch = Math.max(10, Math.floor(iters / 11));
for (let r = 0; r < 11; r++) {
  const t0 = performance.now();
  for (let i = 0; i < batch; i++) {
    const n = edf_psd_json(inPtr, raw.length, 0, 256, outPtr, outCap);
    checksum += n;
  }
  const dtMs = performance.now() - t0;
  samplesNs.push((dtMs * 1e6) / batch);
}

blood_free(inPtr, raw.length);
blood_free(outPtr, outCap);

samplesNs.sort((a, b) => a - b);
const medianNs = samplesNs[Math.floor(samplesNs.length / 2)];
const p95Ns = samplesNs[Math.min(samplesNs.length - 1, Math.floor(samplesNs.length * 0.95))];

console.log(JSON.stringify({
  peer: "blood-wasm-v8",
  wasmBytes: bytes.length,
  fileBytes: raw.length,
  medianUs: +(medianNs / 1000).toFixed(2),
  p95Us: +(p95Ns / 1000).toFixed(2),
  opsPerSec: Math.round(1e9 / medianNs),
  checksum,
}));
