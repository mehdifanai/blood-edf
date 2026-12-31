# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| `0.9.x` | Yes |

## Security Model

- `blood-edf` declares `caps: []` in `package.blood`, preventing host filesystem, network, process, environment, or stdio access at compile time.
- `blood_edf.wasm` (built fresh in CI/Pages and published on Releases) is verified in CI to contain `0` WebAssembly host imports.
- All untrusted EDF/EDF+/BDF inputs are validated with explicit integer overflow checks, channel count caps (`<= 4096`), and buffer size bounds (`<= 256 MiB`) before payload indexing.

## Reporting a Vulnerability

If you discover a parser panic/trap, integer overflow, memory safety issue, or malformed-input DoS vector, please open a private security advisory on GitHub (`mehdifanai/blood-edf` -> **Security** -> **Advisories** -> **Report a vulnerability**) with a minimal synthetic reproduction buffer. Do not include any patient data or PHI in reports.
