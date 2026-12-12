# Security Policy

## Reporting a vulnerability

Please report security vulnerabilities **privately** — do not open a public
issue.

- Use GitHub's [private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/repository-security-policies/configuring-private-vulnerability-reporting-for-a-repository)
  for this repository (**Security** tab → **Report a vulnerability**), or
- Email the maintainer directly if you prefer.

Include as much detail as you can: the affected version/commit, a reproduction
or proof of concept, and the impact you observed.

## Scope

This is a desktop application (Tauri 2 + WebView2 on Windows). The attack
surface is primarily:

- **Parsing untrusted model files** — STL (binary/ASCII), OBJ, GLB, glTF, 3MF,
  and `.swh` project files. Malformed geometry, extreme values, or crafted
  containers (e.g. a 3MF ZIP with unexpected members) are the most likely
  vectors.
- **Image inputs** — heightmap/lithophane sources and custom environment
  images.
- **The Rust ↔ JS boundary** — file I/O, native dialogs and batch processing.

## Supported versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | ✅        |

## Response

This is a small open-source project maintained on a best-effort basis. I will
acknowledge reports and aim to ship fixes for genuine vulnerabilities, but
there is no formal SLA. Thank you for helping keep users safe.