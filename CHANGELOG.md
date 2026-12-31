# Changelog

All notable changes to `blood-edf` are documented in this file.

## [0.9.1] - 2026-12-31

### Changed
- Removed committed `docs/blood_edf.wasm` binary from Git tracking and ignored `.blood-db/` and `*.wasm` so the repository stays pure-source (clearing the `NATIVE_BINARY_COMMITTED` scanner finding).
- Built and verified `blood_edf.wasm` fresh from source in GitHub Pages (`pages.yml`), CI (`ci.yml`, Linux `wasm32` build + benchmark), and Releases (`release.yml`).
- Unified `release.yml` onto the two-job SHA-pinned matrix publishing `blood-edf-cli-linux-x64`, `blood-edf-cli-macos-arm64`, `blood_edf.wasm`, and per-platform `SHA256SUMS-*.txt` checksums.
- Added standard CI, Blood Scan, release, WASM, and license badge row to `README.md` and updated WASM build instructions to reference freshly built `blood_edf.wasm`.

## [0.9.0] - 2026-12-31

### Added
- **Zero-Capability Pure-Blood Core (`caps: []`, Blood `v0.0.28`):**
  - Strict binary parser (`parser.blood`) for 16-bit EDF, EDF+C, EDF+D, and 24-bit BioSemi BDF (`0xFF + "BIOSEMI"`) headers, columnar signal descriptors, checked arithmetic bounds, and typed `EdfError` taxonomy.
  - Linear physical sample extraction (`extract_channel_physical`) for 16-bit LE and 24-bit LE two's complement encodings.
  - Spec-compliant synthetic EDF (`generate_synthetic_edf`) and 24-bit BDF (`generate_synthetic_bdf`) generators using deterministic mathematical waveforms only (zero PHI).
- **Pure-Blood DSP & Spectral Engine (`dsp.blood`):**
  - Iterative in-place Radix-2 Cooley-Tukey FFT (`fft_radix2`), periodic Hann windowing (`hann_window`), 50%-overlap constant-detrended Welch PSD (`welch_psd`) with precomputed bit-reversal and stage twiddle tables.
  - Clinical bandpower extraction (`extract_bandpowers`): Delta (`0.5–4 Hz`), Theta (`4–8 Hz`), Alpha (`8–13 Hz`), Beta (`13–30 Hz`), and Tremor (`3–12 Hz`) peak frequency, band share, and peak-to-total power ratio.
- **Compile-Time Algebraic Effects (`lib.blood`):**
  - `service SignalSourceCap` (`InMemorySignalSourceCap`) and `service SpectralPolicyCap` (`DefaultHannSpectralPolicy`, `CustomHannSpectralPolicy`).
- **Zero-Import WebAssembly Bridge (`wasm_bridge.blood` → `docs/blood_edf.wasm`):**
  - Exports `edf_inspect`, `edf_psd_json`, and `edf_synth_demo` with `0` host imports (`89,000 B` raw, `45,288 B` gzip, `39,491 B` Brotli).
- **Property Checks & Unit Tests (`verify_tests.blood`):**
  - 26 passing tests (`blood test --release`) including 4 randomized `pkg/verify` property checks (parser never-trap fuzzing, EDF generate→parse `< 0.05` uV round-trip, sine Welch PSD `±1`-bin peak accuracy, and FFT Parseval energy conservation).
- **Peer Benchmarks (`bench/`):**
  - `blood bench` (`-O3`), zero-import WASM (`bench_wasm.mjs`), pure Node.js V8 (`peer_node.mjs`), and pure Python 3 stdlib (`peer_py.py`) harnesses with reproducible methodology and SVG chart (`docs/assets/benchmarks.svg`).
- **Interactive Client-Side Playground (`docs/`):**
  - Dark & Light theme UI with synthetic Tremor, EEG Alpha+Delta, High-Beta, and 24-bit BDF presets, local `.edf`/`.bdf` drag-and-drop inspector, handcrafted SVG waveform & Welch PSD spectrum plots, clinical bandpower table, and live browser WASM benchmark.
- **CI, Security Scan & Pages Workflows:**
  - SHA-pinned `.github/workflows/{ci.yml, blood-scan.yml, pages.yml, release.yml}`.
