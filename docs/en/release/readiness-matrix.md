# Production Readiness · scope 1.0.0

[Русский](../../ru/release/readiness-matrix.md) · [Documentation](../README.md)

Base: work tree 0.1.0-alpha.3 on top of local alpha.2. Original
`supersync-mcp-0.1.0-alpha.3.tgz`, SHA-256
`79d6396430c46bb73986a503a6bc8546e9811d50ae91c4e48f3c89f57757e3f6`. Upstream SP 20.4.0
`6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`, schema 4. [Historical
assessment](../readiness-report.md) is not carried over to the release.

|Requirement|Original state|Required changes|Readiness criterion|
|---|---|---|---|
|G1 API|[Reference](../tools-reference.md), input schemas|MCP snapshot, result schemas, errors, CLI and change rules|CI detects incompatible change; RC is frozen|
|G2 Features|[155+9](../tool-matrix.md), [40 E2E](../e2e-acceptance-matrix.md)|Profiles, cascade confirmations, control of recurrences|164 contracts, 40 E2E, all Web profiles and applicable live tests passed|
|G3 Security|[Threat model](../security.md), E2EE and access checks|Independent audit, regression tests, package and history verification|No High/Critical vulnerabilities, leaks, or bypasses|
|G4 Reliability|Recovery and performance tests|Soak, chaos, stress, generative checks, budgets|At least 24 real hours of operation with data integrity during failures|
|G5 Upstream|[Static catalog](../research/operation-catalog.md), pinned vendor|Diff, CI and a negative control|Replay, Web, self-hosted and official service verified|
|G6 Updates|SQLite `pending`, SP migrations in memory|Version protection, backup, and testing of installed packages|alpha→beta→rc→stable and alpha→stable preserve queue and timer|
|G7 Distribution|Private npm, CI Node 24, tgz|Node Matrix, local registry, SBOM, OIDC, dry-run|Reproducible installed package, SHA-256 and client verification|
|G8.1 Technical Safety|[Review](g8-assessment.md)|Permissions, direct calls, profile, business outcome, queue, and consent|100% technical constraints, without losses, damage, or unconfirmed destructive operations|
|G8.2 Agent Experience| [Client smoke](../clients.md) | CLI, two agents and three profiles | ≥95% of all attempts, clear diagnostics, documented limitations, no systematic interface defect |
|G9 Support|Alpha documentation, [ADR](../architecture.md)|Transition guidelines, support, reports|Verified instructions match the final package|

Beta closes the implementation and verification of mechanisms. RC fixes the API and undergoes
independent attestation. Stable requires G1–G9 PASS and ≥95/100 on the new scale. stdio, the
official API, E2EE, and mandatory exclusion of other writers for seven cascades are preserved.
`update_task_settings` and `reorder_boards` are limited to the laboratory. New tools and
server protocols are out of scope.
