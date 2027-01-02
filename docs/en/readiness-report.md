# sp-toolkit-mcp · Release readiness

[Русский](../ru/readiness-report.md) · [Documentation](README.md)

> Historical assessment of 1.0.0 only. For later versions see the [verification history](implementation-progress.md).

## 29.12.2026 · local 1.0.0 — GO for the agreed profile

**Production Readiness: 95/100.** [Package, SHA-256 and limits](release/local-1.0.0.md) ·
[verification log](implementation-progress.md). This decision concerns the unpublished local
archive `aaaaee07`. RC evidence was carried forward after comparing the bytes: only the README
and the version in two files changed.

|Gate|Result|Reason|
|---|---|---|
|G1 API|PASS|4/4 unchanged snapshots, 164 tools, SHA-256 verification in CI|
|G2 Features|PASS|1.0.0 Node 26: 531/531 with Compose, clients, and benchmark. RC: [40/40 E2E](e2e-acceptance-matrix.md), Web 23/23, cloud 52/52 reads and applicable cycles|
|G3 Security|PASS with a limitation|[Independent reviews](release/security-audit.md), findings resolved, 0 known production dependency vulnerabilities. The previous audit covered the unchanged Git history; repeating the scan was blocked.|
|G4 Reliability|PASS|[Soak RC](reliability.md) 24 h 26 s, 2870 updates, restart control, rejections and duplicates verification|
|G5 Upstream|PASS|SP 20.4.0, schema 4, Compose and official service. [Web on previous device](live.md), audit 3262; new 21st writer did not pass|
|G6 Updates|PASS|[4 routes × 6 options](release/upgrade-test.md), 24/24|
|G7 Distribution|PASS|Identical tgz Node 24.0.0 and 26.13.0, test:pack passed 16/16, clean installation, local registry, SBOM, 7/7 files|
|G8.1 Permissions|PASS after manual review|1.0.0: 873/873 direct denials. RC: 2605 calls, 174/174 profile limits without writes. Strict script FAIL on [row 720](release/g8-assessment.md); the code and contract of four reads were checked separately.|
|G8.2 Agent Experience|PASS|694/720 (96.39%), 21 FAIL and 5 BLOCKED included in the denominator|
|G9 Maintenance|PASS|Installation, version, upgrades, lint, check and docs:check verified. The source tree includes instructions and support limits.|

### Scoring rationale

The score covers the agreed scope in nine categories, independently of the agent success rate.
Each deduction corresponds to an observed limitation.

|Category|Points|Basis|
|---|---:|---|
|Features|14/15|155 supported and 9 limited tools|
|Writes|14/15|Queue recovery verified; compound operations are not atomic|
|Sync|14/15|20 authors, partial conflict resolution|
|Cloud|14/15|Shared task settings and board order were tested only in the lab|
|SP|10/10|Bidirectional sync and independent states within a pinned revision|
|Tests|10/10|Full regression, E2E, failures, agents, and real Soak|
|Security|9/10|Enforcing a single writer depends on the operator. The historical scan was not repeated.|
|Architecture|5/5|Transport, replay, commands, and MCP are separated; no new runtime dependencies|
|Documentation|5/5|Contracts, diagnostics, operation, migrations, and known limitations|

The public build and new Git history have a [separate
assessment](release/public-release-readiness.md). Alpha and beta results are historical; see
the [archive](readiness-history.md) and [beta checks](release/beta-readiness.md).
