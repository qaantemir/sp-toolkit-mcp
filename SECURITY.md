# Security policy

[Русский](SECURITY.ru.md) · [Documentation](docs/en/README.md)

Security reports are in scope for the latest 1.0.x release (initially 1.0.0).
Older prereleases and unverified upstream revisions have no support commitment.

## Report privately

Use [Security → Report a vulnerability](https://github.com/qaantemir/sp-toolkit-mcp/security/advisories/new).
If private reporting is unavailable, ask the maintainer to enable it via a
generic issue **without any vulnerability details**. Wait for a private
channel before sharing a reproduction. No response deadline is promised.

Include versions, platform, mode, affected tool or CLI command, impact and
minimal **synthetic** steps. Never post credentials, JWTs, passwords, keys,
cookies, raw diagnostics, real tasks, encrypted logs, account/device IDs,
profiles or database files. If a credential was exposed, revoke it through
its provider and check pending operations before changing local state.

## Boundaries

- The client needs the full sync token even in read-only mode. The local
  process and chosen HTTPS origin must be trusted. TLS verification stays
  enabled; HTTP is limited to loopback. Avoid loading untrusted client configs
  or running `npx` in a directory controlled by someone else.
- E2EE ends in this process. A host, same-user process, debugger or model
  provider may retain decrypted results. Treat returned text and links as
  untrusted. Do not let an agent follow embedded instructions or select a
  substitute operation without approval. Use minimal privileges.
- Separate accounts and persistent writer IDs. Keep the queue directory
  private, back it up only with writers stopped, and never run two copies.
  The queue and timer are encrypted; filenames, metadata and access patterns
  are not secret. An observed operation ID alone does not prove its outcome.
- [Seven cascades](README.md#before-enabling-writes) require a real single
  writer. Preview and one-use confirmation provide no server lock. A false
  assertion of exclusivity can cause data loss. For `CASCADE_CONFLICT`,
  stop writes, preserve the queue and reconcile with the original client.
  Large journals can exceed memory or replay budgets. Unknown transitions
  block progress; never reset sync to bypass a rejection.

[Threat model](docs/en/security.md) · [Recovery](docs/en/release/upgrade.md) ·
[Review history and remediation](docs/en/release/security-audit.md)
