#!/usr/bin/env python3
"""
Fair pure-Python 3 stdlib peer implementation of EDF binary parser +
16-bit LE physical scaling + Radix-2 Cooley-Tukey FFT + Hann Welch PSD + clinical bandpowers.
Uses identical synthetic 10s @ 256 Hz 2-channel EDF input and identical algorithm to blood-edf.
"""
import json
import math
import struct
import sys
import time

TAU = math.tau


def _pad(s: str, width: int) -> bytes:
    b = s.encode("ascii")[:width]
    return b + b" " * (width - len(b))


def generate_synthetic_edf(fs_hz: int = 256, duration_sec: int = 10, f1: float = 5.0, f2: float = 10.0) -> bytes:
    ns = 2
    header_bytes = (ns + 1) * 256
    parts = [
        _pad("0", 8),
        _pad("X X X X SYNTHETIC_WAVEFORM", 80),
        _pad("Startdate 01-JAN-2026 X X blood-edf-0.9.0", 80),
        _pad("01.01.26", 8),
        _pad("00.00.00", 8),
        _pad(str(header_bytes), 8),
        _pad("", 44),
        _pad(str(duration_sec), 8),
        _pad("1", 8),
        _pad(str(ns), 4),
        _pad("SYNTH CH1", 16),
        _pad("SYNTH CH2", 16),
        _pad("Synthetic sinusoidal oscillator", 80),
        _pad("Synthetic quadrature oscillator", 80),
        _pad("uV", 8),
        _pad("uV", 8),
        _pad("-200", 8),
        _pad("-200", 8),
        _pad("200", 8),
        _pad("200", 8),
        _pad("-32768", 8),
        _pad("-32768", 8),
        _pad("32767", 8),
        _pad("32767", 8),
        _pad("None (synthetic)", 80),
        _pad("None (synthetic)", 80),
        _pad(str(fs_hz), 8),
        _pad(str(fs_hz), 8),
        _pad("", 32),
        _pad("", 32),
    ]
    samples = []
    for rec in range(duration_sec):
        base = rec * fs_hz
        for k in range(fs_hz):
            t = (base + k) / fs_hz
            phys = max(-200.0, min(200.0, 100.0 * math.sin(TAU * f1 * t) + 40.0 * math.sin(TAU * f2 * t)))
            dig = max(-32768, min(32767, round(-32768 + ((phys + 200.0) / 400.0) * 65535.0)))
            samples.append(dig)
        for k in range(fs_hz):
            t = (base + k) / fs_hz
            phys = max(-200.0, min(200.0, 80.0 * math.cos(TAU * f1 * t) + 30.0 * math.sin(TAU * (f2 + 2.0) * t)))
            dig = max(-32768, min(32767, round(-32768 + ((phys + 200.0) / 400.0) * 65535.0)))
            samples.append(dig)
    parts.append(struct.pack(f"<{len(samples)}h", *samples))
    return b"".join(parts)


def parse_edf_and_extract_ch0(raw: bytes):
    if len(raw) < 256:
        raise ValueError("truncated")
    header_bytes = int(raw[184:192].decode("ascii").strip())
    num_records = int(raw[236:244].decode("ascii").strip())
    rec_dur = float(raw[244:252].decode("ascii").strip())
    ns = int(raw[252:256].decode("ascii").strip())
    if ns <= 0 or header_bytes != 256 * (ns + 1):
        raise ValueError("invalid header")

    off_phys_min = 256 + ns * (16 + 80 + 8)
    off_phys_max = off_phys_min + ns * 8
    off_dig_min = off_phys_max + ns * 8
    off_dig_max = off_dig_min + ns * 8
    off_spr = off_dig_max + ns * (8 + 80)

    bpr = 0
    ch0_pmin = ch0_pmax = ch0_dmin = ch0_dmax = ch0_spr = 0
    for s in range(ns):
        pmin = float(raw[off_phys_min + s * 8 : off_phys_min + (s + 1) * 8].decode("ascii").strip())
        pmax = float(raw[off_phys_max + s * 8 : off_phys_max + (s + 1) * 8].decode("ascii").strip())
        dmin = int(raw[off_dig_min + s * 8 : off_dig_min + (s + 1) * 8].decode("ascii").strip())
        dmax = int(raw[off_dig_max + s * 8 : off_dig_max + (s + 1) * 8].decode("ascii").strip())
        spr = int(raw[off_spr + s * 8 : off_spr + (s + 1) * 8].decode("ascii").strip())
        if dmax <= dmin or spr <= 0:
            raise ValueError("invalid signal")
        if s == 0:
            ch0_pmin, ch0_pmax, ch0_dmin, ch0_dmax, ch0_spr = pmin, pmax, dmin, dmax, spr
        bpr += spr * 2

    if len(raw) != header_bytes + num_records * bpr:
        raise ValueError("length mismatch")

    gain = (ch0_pmax - ch0_pmin) / (ch0_dmax - ch0_dmin)
    fmt = f"<{ch0_spr}h"
    samples = []
    for r in range(num_records):
        rec_start = header_bytes + r * bpr
        digs = struct.unpack_from(fmt, raw, rec_start)
        samples.extend(ch0_pmin + (d - ch0_dmin) * gain for d in digs)
    return ch0_spr / rec_dur, samples


def fft_radix2(re, im):
    n = len(re)
    j = 0
    for i in range(1, n):
        bit = n >> 1
        while j & bit:
            j ^= bit
            bit >>= 1
        j ^= bit
        if i < j:
            re[i], re[j] = re[j], re[i]
            im[i], im[j] = im[j], im[i]

    length = 2
    while length <= n:
        half = length >> 1
        angle = -TAU / length
        wlen_re = math.cos(angle)
        wlen_im = math.sin(angle)
        for start in range(0, n, length):
            wr = 1.0
            wi = 0.0
            for k in range(half):
                u = start + k
                v = u + half
                vr = re[v]
                vi = im[v]
                tr = vr * wr - vi * wi
                ti = vr * wi + vi * wr
                re[v] = re[u] - tr
                im[v] = im[u] - ti
                re[u] += tr
                im[u] += ti
                wr, wi = wr * wlen_re - wi * wlen_im, wr * wlen_im + wi * wlen_re
        length <<= 1


def welch_psd_and_bands(samples, fs: float, nperseg: int = 256):
    win = [0.5 * (1.0 - math.cos(TAU * k / nperseg)) for k in range(nperseg)]
    win_energy = sum(w * w for w in win)
    step = nperseg >> 1
    n_bins = (nperseg >> 1) + 1
    accum = [0.0] * n_bins
    segs = 0
    n_samp = len(samples)

    off = 0
    while off + nperseg <= n_samp:
        seg = samples[off : off + nperseg]
        mean = sum(seg) / nperseg
        re = [(seg[k] - mean) * win[k] for k in range(nperseg)]
        im = [0.0] * nperseg
        fft_radix2(re, im)
        for k in range(n_bins):
            accum[k] += re[k] * re[k] + im[k] * im[k]
        segs += 1
        off += step

    df = fs / nperseg
    scale = 1.0 / (fs * win_energy * segs)
    tremor_peak_hz = 0.0
    tremor_peak_psd = -1.0
    for k in range(n_bins):
        factor = 1.0 if (k == 0 or k == n_bins - 1) else 2.0
        p = accum[k] * scale * factor
        f = k * df
        if 3.0 <= f <= 12.0 and p > tremor_peak_psd:
            tremor_peak_psd = p
            tremor_peak_hz = f
    return tremor_peak_hz, tremor_peak_psd


def main():
    iters = int(sys.argv[1]) if len(sys.argv) > 1 else 55
    raw = generate_synthetic_edf(256, 10, 5.0, 10.0)
    # Warmup
    for _ in range(3):
        fs, samples = parse_edf_and_extract_ch0(raw)
        welch_psd_and_bands(samples, fs, 256)

    samples_ns = []
    checksum = 0.0
    batch = max(3, iters // 11)
    for _ in range(11):
        t0 = time.perf_counter_ns()
        for _ in range(batch):
            fs, samples = parse_edf_and_extract_ch0(raw)
            peak_hz, _ = welch_psd_and_bands(samples, fs, 256)
            checksum += peak_hz
        dt = time.perf_counter_ns() - t0
        samples_ns.append(dt / batch)

    samples_ns.sort()
    median_ns = samples_ns[len(samples_ns) // 2]
    p95_ns = samples_ns[min(len(samples_ns) - 1, int(len(samples_ns) * 0.95))]
    print(json.dumps({
        "peer": "python3-stdlib",
        "pythonVersion": sys.version.split()[0],
        "fileBytes": len(raw),
        "medianUs": round(median_ns / 1000.0, 2),
        "p95Us": round(p95_ns / 1000.0, 2),
        "opsPerSec": round(1e9 / median_ns),
        "checksum": round(checksum, 2),
    }))


if __name__ == "__main__":
    main()
