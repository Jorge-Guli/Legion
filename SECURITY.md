# Security policy

[English](SECURITY.md) | [Español](SECURITY.es.md)

Legion stores API keys and handles AI CLI sessions, so we take security seriously.

## Supported versions

While Legion is in beta (`0.x`), only the latest version published in [Releases](https://github.com/Jorge-Guli/Legion/releases) gets security fixes.

## Reporting a vulnerability

**Do not open a public issue.** Use GitHub's private reporting:

1. Go to the repository's [Security](https://github.com/Jorge-Guli/Legion/security) tab.
2. Click **Report a vulnerability**.

If you cannot use GitHub, email jorgeguli@outlook.com with the subject `[Legion security]`.

Reports are welcome in English or Spanish. If you can, include:

- Legion and Windows versions.
- Which component is affected (daemon, app, account proxy, FreeLLMAPI, a CLI adapter).
- Steps to reproduce it or a proof of concept.
- What an attacker could achieve.

## What to expect

- Acknowledgement within 7 days.
- An assessment and a plan within 30 days.
- We let you know when the fix ships and, if you want, credit you in the release notes.

## Scope

We are especially interested in:

- Access to the local API (`127.0.0.1:4780`) or the account proxy without the right token.
- API key leaks (in responses, logs or unencrypted files).
- Command execution without the approval that the session's permission mode requires.
- Problems in the encryption (`AES-256-GCM`, `<dataDir>/.legion.key`).

Out of scope: vulnerabilities in the official CLIs (Claude Code, Codex, Antigravity), Qwen Code or FreeLLMAPI, which should be reported to their own projects, and attacks that require prior access to the person's Windows account.
