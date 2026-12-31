<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/logo-light.svg">
    <img alt="blood-edf" src="docs/assets/logo-dark.svg" width="280">
  </picture>
</p>

# blood-edf

<p align="center">
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/Release-v0.9.1-c81634" alt="Release v0.9.1" /></a>
  <a href="https://blood-lang.org"><img src="https://img.shields.io/badge/Blood-0.0.28-c81634" alt="Blood 0.0.28" /></a>
  <a href="https://github.com/mehdifanai/blood-edf/actions/workflows/ci.yml"><img src="https://github.com/mehdifanai/blood-edf/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
  <a href="https://github.com/mehdifanai/blood-edf/actions/workflows/blood-scan.yml"><img src="https://github.com/mehdifanai/blood-edf/actions/workflows/blood-scan.yml/badge.svg?branch=main" alt="Blood Scan" /></a>
  <a href="https://mehdifanai.github.io/blood-edf/"><img src="https://img.shields.io/badge/WASM-0_host_imports-141312?labelColor=c81634" alt="Zero-import WASM" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-141312" alt="MIT License" /></a>
</p>

Zero-capability (`caps: []`) pure-Blood (`v0.0.28`) binary parser, synthetic generator, iterative Radix-2 FFT, and Welch Power Spectral Density (PSD) engine for **EDF**, **EDF+ (C/D)**, and **24-bit BioSemi BDF** biosignal recordings.

Compiled to an **86.9 KiB (`38.6 KiB` Brotli) zero-import WebAssembly** module (`blood_edf.wasm`, built fresh in CI/Pages and published on Releases) for 100% client-side browser inspection with zero host I/O, zero network imports, and zero PHI.

- **Interactive WASM Playground:** [mehdifanai.github.io/blood-edf](https://mehdifanai.github.io/blood-edf/)
- **Architecture:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **Benchmark Methodology:** [bench/README.md](bench/README.md)

## Why `blood-edf`?

Clinical and neurophysiology biosignal files (EEG, EMG, tremor accelerometry, polysomnography) are frequently sensitive and historically parsed with C extensions that have full ambient process authority. In Blood, `package.blood` declares `caps: []`, which statically forbids the entire library from accessing the filesystem, network, clock, environment, or stdio. Callers inject data sources and DSP settings strictly via compile-time algebraic effects (`SignalSourceCap` and `SpectralPolicyCap`), and the WebAssembly build exports 3 C-ABI entrypoints with **0 host imports**.

## Features (`v0.9.0`)

- **Strict Binary Parser (`parser.blood`):**
  - Parses official 256-byte fixed headers (`version`, `patient_id`, `recording_id`, `start_date`, `start_time`, `header_bytes`, `reserved` detecting `EDF+C`, `EDF+D`, and `0xFF+"BIOSEMI"` 24-bit BDF, `num_data_records`, `record_duration_sec`, `num_signals`) and columnar `num_signals × 256`-byte signal headers.
  - Fail-closed bounds and overflow validation: rejects truncated buffers, invalid version headers, `num_signals <= 0`, `header_bytes != 256 * (num_signals + 1)`, `dig_max <= dig_min`, `phys_max == phys_min`, `samples_per_record <= 0`, `record_duration_sec <= 0`, and payload length mismatches with typed `EdfError`.
  - Linear physical sample extraction (`Vec<f64>`) for both **16-bit LE two's complement (EDF/EDF+)** and **24-bit LE two's complement (BDF)** via:
    `phys_min + (dig - dig_min) * (phys_max - phys_min) / (dig_max - dig_min)`.
  - Spec-compliant synthetic EDF (`generate_synthetic_edf`) and 24-bit BDF (`generate_synthetic_bdf`) generators using deterministic mathematical waveforms only (zero PHI).
- **Pure-Blood DSP & Spectral Engine (`dsp.blood`):**
  - Iterative in-place Radix-2 Cooley-Tukey FFT (`fft_radix2`, pure `std.f64.sin_cos`, zero FFI).
  - Periodic Hann windowing (`hann_window`) and 50%-overlap constant-detrended Welch PSD (`welch_psd`) with precomputed bit-reversal and stage twiddle tables.
  - Clinical neurophysiology bandpower integration (`extract_bandpowers`): Delta (`0.5–4 Hz`), Theta (`4–8 Hz`), Alpha (`8–13 Hz`), Beta (`13–30 Hz`), plus Tremor band (`3–12 Hz`) peak frequency, band share, and peak-to-total power ratio.
- **Compile-Time Algebraic Effects (`lib.blood`):**
  - `service SignalSourceCap` with `InMemorySignalSourceCap`
  - `service SpectralPolicyCap` with `DefaultHannSpectralPolicy` and `CustomHannSpectralPolicy`
- **Property & Unit Verification (`verify_tests.blood`):**
  - 26 passing tests (`blood test --release`), including 4 randomized `pkg/verify` property checks (640 randomized trials): never-trap parser fuzzing, EDF generate→parse round-trip (`< 0.05` uV), pure sine Welch peak accuracy (`±1` bin), and FFT Parseval energy conservation (`< 1e-9` relative error).

## Quick Start

```sh
# 1. Verify toolchain, static checks, lint, and full release test suite (26 tests)
blood check
blood lint
blood test --release

# 2. Run native -O3 microbenchmarks
blood bench

# 3. Build & run the zero-capability native self-check binary
blood build --release --opt 3 --lto full -o edf_cli examples/edf_cli.blood
./edf_cli

# 4. Build & verify the zero-import WebAssembly artifact
blood build --opt z --lto full --target wasm32-unknown-unknown --emit cdylib -o blood_edf.wasm
node bench/verify_wasm.mjs blood_edf.wasm
```

### Library Example (Pure Blood)

```blood
let raw = blood_edf.generate_synthetic_edf(256u64, 6u64, 5.0, 10.0)?

let report = provide {
    blood_edf.InMemorySignalSourceCap(raw),
    blood_edf.DefaultHannSpectralPolicy,
} {
    blood_edf.analyze_signal_source("synthetic_tremor", 0u64)?
}
// report.bands.tremor_peak_hz == 5.0
// report.bands.tremor_band_ratio > 0.90
```

## Benchmarks (`Windows x64`, `v0.9.0`)

Identical 10-second, 2-channel, 256 Hz synthetic EDF (`11,008` B) → strict parse → 2,560-sample `i16` LE physical extraction → Hann Welch PSD (`nperseg = 256`, 19 segments) → clinical bandpowers:

![blood-edf v0.9.0 peer benchmarks](docs/assets/benchmarks.svg)

| Implementation | Target / Runtime | Median | p95 | Throughput | Notes |
|---|---|---:|---:|---:|---|
| **`blood-edf` Native** | `blood bench -O3` | **32.87 µs** | 33.44 µs | **30,424 ops/s** | Pure Blood, `caps: []`, 4.4 MiB RSS |
| **`blood-edf` WASM** | `blood_edf.wasm` (V8) | **66.48 µs** | 81.16 µs | **15,043 ops/s** | 86.9 KiB raw (`38.6 KiB` br), `0` imports, includes JSON output |
| **Node.js V8 JS** | `bench/peer_node.mjs` | **74.53 µs** | 78.47 µs | **13,417 ops/s** | Warmed `Float64Array` JIT, no JSON encoding |
| **Python 3 stdlib** | `bench/peer_py.py` | **3,229.10 µs** | 3,280.82 µs | **310 ops/s** | Pure Python stdlib (`struct` + `math`) |

Full methodology, micro-stage timings, and scope disclosures are in [bench/README.md](bench/README.md).

## Interactive Playground Preview

<p>
  <img src="docs/assets/playground_dark.png" alt="blood-edf WASM Playground in Dark Mode" width="49%">
  <img src="docs/assets/playground_light.png" alt="blood-edf WASM Playground in Light Mode" width="49%">
</p>

## Privacy & Clinical Scope Notice

`blood-edf` is an open-source biosignal container parser and spectral DSP library. All bundled presets, tests, and benchmarks use **100% synthetic mathematical sine waveforms** and contain zero protected health information (PHI). The browser playground runs entirely client-side inside a zero-import WebAssembly sandbox; local files dropped into the UI never leave your device. Not a medical device or diagnostic system.

## License

MIT — Copyright (c) 2026 Mehdi Fanai. See [LICENSE](LICENSE).
