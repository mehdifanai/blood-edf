# Architecture — `blood-edf` v0.9.0

## Design Goals

1. **Zero Ambient Authority (`caps: []`):** Untrusted binary biosignal files should never be parsed by code that holds filesystem, network, process, or environment capabilities. Blood enforces `caps: []` in `package.blood` at compile time, and the WebAssembly target links with `0` host imports.
2. **Fail-Closed Binary Validation:** Every header field, integer offset, digital calibration bound (`dig_max > dig_min`), physical range (`phys_max != phys_min`), sample rate, and record byte length is checked with explicit overflow guards before indexing payload slices.
3. **Pure-Language Scientific DSP:** Zero C/Fortran FFI dependencies. Radix-2 FFT, periodic Hann windowing, constant-detrended 50%-overlap Welch PSD, and trapezoidal clinical bandpower integration run identically across native x86-64/ARM64 and `wasm32-unknown-unknown`.

## Module Layout

| File | Namespace | Responsibility |
|---|---|---|
| `package.blood` | manifest | Pins Blood `0.0.28`, `caps: []`, FFI WASM exports, `verify` test dep |
| `lib.blood` | `blood_edf` | Public data structures, `EdfError`, algebraic effects (`SignalSourceCap`, `SpectralPolicyCap`), orchestration, deterministic JSON serialization |
| `parser.blood` | `blood_edf` | Strict EDF / EDF+C / EDF+D / 24-bit BDF parser, `i16`/`i24` LE physical scaling, synthetic EDF & BDF generators |
| `dsp.blood` | `blood_edf` | Iterative Radix-2 Cooley-Tukey FFT, Hann/Rectangular windows, precomputed-twiddle Welch PSD, trapezoidal clinical bandpower integrator |
| `wasm_bridge.blood` | `blood_edf_wasm` | Zero-import WASM C-ABI boundary (`edf_inspect`, `edf_psd_json`, `edf_synth_demo`) using negative-length buffer negotiation |
| `verify_tests.blood` | `blood_edf` | 26 tests including 4 randomized `pkg/verify` property checks (640 randomized trials) |
| `bench_edf.blood` | `blood_edf` | `blood bench` microbenchmarks (parse/extract, Welch PSD, end-to-end) |
| `examples/edf_cli.blood` | `main` | Zero-capability native self-check binary covering EDF, BDF-24, effects, and FFT |

## Compile-Time Algebraic Effect Boundary

```text
+----------------------------------------------------------------------+
| Caller / WASM Host / Native Main                                     |
|   provides: InMemorySignalSourceCap(bytes)                           |
|             DefaultHannSpectralPolicy | CustomHannSpectralPolicy(n)  |
+----------------------------------+-----------------------------------+
                                   | needs { SignalSourceCap, SpectralPolicyCap }
                                   v
+----------------------------------------------------------------------+
| blood_edf (caps: [] — zero host I/O, zero FFI, 0 WASM imports)       |
|   1. parse_edf(raw)           -> EdfFile | EdfError                  |
|   2. extract_channel_physical -> Vec<f64> (i16 LE / i24 LE scaling)  |
|   3. welch_psd_with_window    -> PsdResult (precomputed FFT twiddles)|
|   4. extract_bandpowers       -> BandPowerSummary (EEG + 3-12 Hz)    |
+----------------------------------------------------------------------+
```

## Binary Validation Invariants

1. `raw.len() >= 256` and `raw.len() <= 256 MiB` (DoS guard).
2. Bytes `[0..8]` must be ASCII `"0       "` (EDF/EDF+) or `0xFF + "BIOSEMI"` (24-bit BDF).
3. `1 <= num_signals <= 4096` and `header_bytes == 256 * (num_signals + 1)`.
4. `num_data_records >= 1` and `record_duration_sec > 0.0` (finite).
5. Per signal: `dig_max > dig_min` within 16-bit (`[-32768, 32767]`) or 24-bit (`[-8388608, 8388607]`) signed limits; `phys_max != phys_min`; `1 <= samples_per_record <= 1,048,576`.
6. Exact payload size check using checked 64-bit arithmetic: `raw.len() == header_bytes + num_data_records * bytes_per_record`.

## WASM C-ABI Protocol

All three WASM exports (`edf_inspect`, `edf_psd_json`, `edf_synth_demo`) follow a deterministic two-call buffer contract:
- On success, writes output bytes into caller-allocated `out` (`blood_alloc`) and returns `bytes_written >= 0`.
- If `out` is too small, writes nothing and returns `-required_bytes`, allowing the host to reallocate and retry cleanly without globals or host imports.
- Parse and DSP failures serialize structured `{"ok":false,"error":{"code":"...","message":"..."}}` JSON rather than trapping the WASM instance.
