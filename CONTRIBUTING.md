# Contributing to `blood-edf`

Contributions that improve EDF/EDF+/BDF specification conformance, DSP accuracy, formal property coverage, or benchmark reproducibility are welcome.

## Ground Rules

1. **Zero PHI / Zero Clinical Data:** Never commit real patient recordings, hospital identifiers, or restricted datasets. All tests, fixtures, and demos must use synthetic mathematical waveforms only.
2. **Preserve `caps: []`:** The core `blood_edf` package must keep `caps: []` in `package.blood` and compile to a `0`-import `wasm32-unknown-unknown` binary.
3. **Verify Before Opening a PR:**
   ```sh
   blood check
   blood lint
   blood test --release
   blood build --opt z --lto full --target wasm32-unknown-unknown --emit cdylib -o docs/blood_edf.wasm
   node bench/verify_wasm.mjs docs/blood_edf.wasm
   ```
4. **Pull Request Scope:** Open focused pull requests against `main` with regression tests (or `pkg/verify` properties) covering every behavioral change.
