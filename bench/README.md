# Benchmarks — `blood-edf` v0.9.0

Fair, reproducible peer benchmarks comparing `blood-edf` (pure Blood `v0.0.28`, native `-O3` and zero-import `wasm32`) against pure JavaScript (Node.js V8 JIT) and pure Python 3 stdlib on an identical biosignal processing workload.

## Workload Specification (Zero PHI)

Every implementation processes the **exact same 10-second, 2-channel, 256 Hz synthetic EDF binary (`11,008` bytes)** containing deterministic mathematical sine waves (`100*sin(2π·5t) + 40*sin(2π·10t)` uV on Channel 0):

1. Strict EDF binary fixed-header + columnar signal-header parsing & structural validation.
2. Channel 0 16-bit little-endian two's complement decoding and linear physical scaling (`2,560` `f64` samples).
3. Periodic Hann windowing (`nperseg = 256`, 50% overlap, 19 segments, constant detrend) + iterative Radix-2 Cooley-Tukey FFT.
4. One-sided Welch Power Spectral Density (`129` frequency bins, `df = 1.0 Hz`) + clinical bandpower & tremor peak (`3–12 Hz`) extraction.

## Results (`Windows x64`, `v0.9.0`)

| Implementation | Target / Runtime | Median Latency | p95 Latency | Throughput | Peak RSS / Size | Notes |
|---|---|---:|---:|---:|---|---|
| **`blood-edf` Native** | Blood `0.0.28` (`blood bench -O3`) | **32.87 µs** | 33.44 µs | **30,424 ops/s** | 4.4 MiB RSS | Pure Blood, `caps: []`, precomputed Welch twiddles |
| **`blood-edf` WASM** | `docs/blood_edf.wasm` in Node.js V8 (`v24.24.0`) | **66.48 µs** | 81.16 µs | **15,043 ops/s** | 86.9 KiB raw (`38.6 KiB` br) | `0` imports; **includes** JSON serialization (~4.4 KB) + WASM linear-memory copy |
| **Node.js V8 JS** | Pure JS `Float64Array` (`bench/peer_node.mjs`) | **74.53 µs** | 78.47 µs | **13,417 ops/s** | — | Warmed-up V8 JIT; returns JS object (no JSON serialization) |
| **Python 3 stdlib** | Pure Python 3.15 (`bench/peer_py.py`) | **3,229.10 µs** | 3,280.82 µs | **310 ops/s** | — | `struct.unpack_from` + pure-Python Radix-2 FFT (no C/NumPy/SciPy) |

### Micro-Stage Breakdown (`blood bench -O3`)

| Stage | Median | p95 | Peak RSS |
|---|---:|---:|---:|
| `blood_edf.bench_edf_parse_extract` (11 KiB EDF parse + 2,560-sample `i16` LE scale) | 3.15 µs | 3.19 µs | 4.4 MiB |
| `blood_edf.bench_welch_psd_2560` (19× 256-pt Radix-2 FFT + Hann Welch PSD + bandpowers) | 29.43 µs | 30.11 µs | 4.3 MiB |
| `blood_edf.bench_end_to_end_edf_welch` (Full end-to-end pipeline) | 32.87 µs | 33.44 µs | 4.4 MiB |

### Optimization Audit (Profile → Optimize → Rerun)

Initial unoptimized `v0.9.0` baseline measured `45.47 µs` native and `82.49 µs` WASM. Precomputing bit-reversal indices and butterfly twiddle tables once per Welch call (`dsp.blood`) and removing a redundant second EDF parse inside `psd_edf_bytes_into` (`lib.blood`) improved native latency by **27.7%** (`45.47 → 32.87 µs`) and WASM latency by **19.4%** (`82.49 → 66.48 µs`), while shrinking `blood_edf.wasm` from `92,565 B` to `89,000 B`.

### Scope Disclosures

- `blood-edf` WASM (`66.48 µs`) runs through `edf_psd_json`, which performs full UTF-8 JSON encoding of 129 frequency/PSD bins, bandpowers, and a 400-point waveform preview plus WASM boundary copies; `peer_node.mjs` (`74.53 µs`) returns an in-memory object without JSON serialization.
- `peer_py.py` uses Python 3 standard library only (`struct`, `math`) to compare pure-language implementations without C/Fortran FFT bindings (C-backed NumPy/SciPy would narrow Python's gap on FFTs while adding native binary dependencies).

## Reproducing Locally

```sh
blood bench
node bench/verify_wasm.mjs docs/blood_edf.wasm
node bench/bench_wasm.mjs docs/blood_edf.wasm 1100
node bench/peer_node.mjs 2200
python3 bench/peer_py.py 55
```
