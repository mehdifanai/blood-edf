#!/usr/bin/env node
/**
 * Fair pure-JavaScript (Node.js V8) peer implementation of EDF binary parser +
 * 16-bit LE physical scaling + Radix-2 Cooley-Tukey FFT + Hann Welch PSD + clinical bandpowers.
 * Uses identical synthetic 10s @ 256 Hz 2-channel EDF input and identical algorithm to blood-edf.
 */
import { performance } from "node:perf_hooks";

const TAU = Math.PI * 2;
const dec = new TextDecoder("ascii");

export function generateSyntheticEdf(fsHz = 256, durationSec = 10, f1 = 5.0, f2 = 10.0) {
  const ns = 2;
  const headerBytes = (ns + 1) * 256;
  const dataBytes = durationSec * ns * fsHz * 2;
  const buf = new Uint8Array(headerBytes + dataBytes);
  const view = new DataView(buf.buffer);
  let pos = 0;

  const putAscii = (s, width) => {
    for (let i = 0; i < width; i++) {
      buf[pos++] = i < s.length ? s.charCodeAt(i) : 32;
    }
  };

  putAscii("0", 8);
  putAscii("X X X X SYNTHETIC_WAVEFORM", 80);
  putAscii("Startdate 01-JAN-2026 X X blood-edf-0.9.0", 80);
  putAscii("01.01.26", 8);
  putAscii("00.00.00", 8);
  putAscii(String(headerBytes), 8);
  putAscii("", 44);
  putAscii(String(durationSec), 8);
  putAscii("1", 8);
  putAscii(String(ns), 4);

  putAscii("SYNTH CH1", 16);
  putAscii("SYNTH CH2", 16);
  putAscii("Synthetic sinusoidal oscillator", 80);
  putAscii("Synthetic quadrature oscillator", 80);
  putAscii("uV", 8);
  putAscii("uV", 8);
  putAscii("-200", 8);
  putAscii("-200", 8);
  putAscii("200", 8);
  putAscii("200", 8);
  putAscii("-32768", 8);
  putAscii("-32768", 8);
  putAscii("32767", 8);
  putAscii("32767", 8);
  putAscii("None (synthetic)", 80);
  putAscii("None (synthetic)", 80);
  putAscii(String(fsHz), 8);
  putAscii(String(fsHz), 8);
  putAscii("", 32);
  putAscii("", 32);

  for (let rec = 0; rec < durationSec; rec++) {
    const base = rec * fsHz;
    for (let k = 0; k < fsHz; k++) {
      const t = (base + k) / fsHz;
      const phys = Math.max(-200, Math.min(200, 100 * Math.sin(TAU * f1 * t) + 40 * Math.sin(TAU * f2 * t)));
      const dig = Math.max(-32768, Math.min(32767, Math.round(-32768 + ((phys + 200) / 400) * 65535)));
      view.setInt16(pos, dig, true);
      pos += 2;
    }
    for (let k = 0; k < fsHz; k++) {
      const t = (base + k) / fsHz;
      const phys = Math.max(-200, Math.min(200, 80 * Math.cos(TAU * f1 * t) + 30 * Math.sin(TAU * (f2 + 2) * t)));
      const dig = Math.max(-32768, Math.min(32767, Math.round(-32768 + ((phys + 200) / 400) * 65535)));
      view.setInt16(pos, dig, true);
      pos += 2;
    }
  }
  return buf;
}

function readTrim(buf, start, len) {
  return dec.decode(buf.subarray(start, start + len)).trim();
}

export function parseEdfAndExtractCh0(buf) {
  if (buf.length < 256) throw new Error("truncated");
  const headerBytes = Number.parseInt(readTrim(buf, 184, 8), 10);
  const numRecords = Number.parseInt(readTrim(buf, 236, 8), 10);
  const recDur = Number.parseFloat(readTrim(buf, 244, 8));
  const ns = Number.parseInt(readTrim(buf, 252, 4), 10);
  if (ns <= 0 || headerBytes !== 256 * (ns + 1)) throw new Error("invalid header");

  const offPhysMin = 256 + ns * (16 + 80 + 8);
  const offPhysMax = offPhysMin + ns * 8;
  const offDigMin = offPhysMax + ns * 8;
  const offDigMax = offDigMin + ns * 8;
  const offSpr = offDigMax + ns * (8 + 80);

  let bpr = 0;
  let ch0PhysMin = 0, ch0PhysMax = 0, ch0DigMin = 0, ch0DigMax = 0, ch0Spr = 0;
  for (let s = 0; s < ns; s++) {
    const physMin = Number.parseFloat(readTrim(buf, offPhysMin + s * 8, 8));
    const physMax = Number.parseFloat(readTrim(buf, offPhysMax + s * 8, 8));
    const digMin = Number.parseInt(readTrim(buf, offDigMin + s * 8, 8), 10);
    const digMax = Number.parseInt(readTrim(buf, offDigMax + s * 8, 8), 10);
    const spr = Number.parseInt(readTrim(buf, offSpr + s * 8, 8), 10);
    if (digMax <= digMin || spr <= 0) throw new Error("invalid signal");
    if (s === 0) {
      ch0PhysMin = physMin;
      ch0PhysMax = physMax;
      ch0DigMin = digMin;
      ch0DigMax = digMax;
      ch0Spr = spr;
    }
    bpr += spr * 2;
  }
  if (buf.length !== headerBytes + numRecords * bpr) throw new Error("length mismatch");

  const samples = new Float64Array(numRecords * ch0Spr);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const gain = (ch0PhysMax - ch0PhysMin) / (ch0DigMax - ch0DigMin);
  let outIdx = 0;
  for (let r = 0; r < numRecords; r++) {
    const recStart = headerBytes + r * bpr;
    for (let k = 0; k < ch0Spr; k++) {
      const dig = view.getInt16(recStart + k * 2, true);
      samples[outIdx++] = ch0PhysMin + (dig - ch0DigMin) * gain;
    }
  }
  return { fs: ch0Spr / recDur, samples };
}

function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while ((j & bit) !== 0) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = -TAU / len;
    const wlenRe = Math.cos(angle);
    const wlenIm = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let wr = 1.0, wi = 0.0;
      for (let k = 0; k < half; k++) {
        const u = start + k;
        const v = u + half;
        const vr = re[v], vi = im[v];
        const tr = vr * wr - vi * wi;
        const ti = vr * wi + vi * wr;
        re[v] = re[u] - tr;
        im[v] = im[u] - ti;
        re[u] += tr;
        im[u] += ti;
        const nwr = wr * wlenRe - wi * wlenIm;
        wi = wr * wlenIm + wi * wlenRe;
        wr = nwr;
      }
    }
  }
}

export function welchPsdAndBands(samples, fs, nperseg = 256) {
  const win = new Float64Array(nperseg);
  let winEnergy = 0;
  for (let k = 0; k < nperseg; k++) {
    const w = 0.5 * (1 - Math.cos((TAU * k) / nperseg));
    win[k] = w;
    winEnergy += w * w;
  }
  const step = nperseg >> 1;
  const nBins = (nperseg >> 1) + 1;
  const accum = new Float64Array(nBins);
  const re = new Float64Array(nperseg);
  const im = new Float64Array(nperseg);
  let segs = 0;

  for (let off = 0; off + nperseg <= samples.length; off += step) {
    let mean = 0;
    for (let k = 0; k < nperseg; k++) mean += samples[off + k];
    mean /= nperseg;
    for (let k = 0; k < nperseg; k++) {
      re[k] = (samples[off + k] - mean) * win[k];
      im[k] = 0;
    }
    fftRadix2(re, im);
    for (let k = 0; k < nBins; k++) {
      accum[k] += re[k] * re[k] + im[k] * im[k];
    }
    segs++;
  }

  const df = fs / nperseg;
  const scale = 1.0 / (fs * winEnergy * segs);
  const psd = new Float64Array(nBins);
  let tremorPeakHz = 0, tremorPeakPsd = -1;
  for (let k = 0; k < nBins; k++) {
    const factor = k === 0 || k === nBins - 1 ? 1.0 : 2.0;
    psd[k] = accum[k] * scale * factor;
    const f = k * df;
    if (f >= 3.0 && f <= 12.0 && psd[k] > tremorPeakPsd) {
      tremorPeakPsd = psd[k];
      tremorPeakHz = f;
    }
  }
  return { tremorPeakHz, tremorPeakPsd, nBins };
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("peer_node.mjs")) {
  const iters = Number.parseInt(process.argv[2] || "2000", 10);
  const raw = generateSyntheticEdf(256, 10, 5.0, 10.0);

  // Warmup V8 JIT
  for (let i = 0; i < 100; i++) {
    const { fs, samples } = parseEdfAndExtractCh0(raw);
    welchPsdAndBands(samples, fs, 256);
  }

  const samplesNs = [];
  let checksum = 0;
  for (let r = 0; r < 11; r++) {
    const batch = Math.max(20, Math.floor(iters / 11));
    const t0 = performance.now();
    for (let i = 0; i < batch; i++) {
      const { fs, samples } = parseEdfAndExtractCh0(raw);
      const res = welchPsdAndBands(samples, fs, 256);
      checksum += res.tremorPeakHz;
    }
    const dtMs = performance.now() - t0;
    samplesNs.push((dtMs * 1e6) / batch);
  }
  samplesNs.sort((a, b) => a - b);
  const medianNs = samplesNs[Math.floor(samplesNs.length / 2)];
  const p95Ns = samplesNs[Math.min(samplesNs.length - 1, Math.floor(samplesNs.length * 0.95))];
  console.log(JSON.stringify({
    peer: "node-v8-js",
    nodeVersion: process.version,
    fileBytes: raw.length,
    medianUs: +(medianNs / 1000).toFixed(2),
    p95Us: +(p95Ns / 1000).toFixed(2),
    opsPerSec: Math.round(1e9 / medianNs),
    checksum: +checksum.toFixed(2),
  }));
}
