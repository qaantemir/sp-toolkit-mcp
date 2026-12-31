# 1.0.0-beta.1 · Intermediate report

[Русский](../../ru/release/beta-readiness.md) · [Documentation](../README.md)

Historical state slice before API freeze. [Current candidate](notes-rc.1.md). Results below
are not automatically transferred to RC or stable.

[Local build `427c6512`](notes-beta.1.md): clarified descriptions of archiving and
diagnostics, consent added for item №25 in G8. 24/24 catalogs verified in OpenCode and Hermes.
Explicit change in client descriptions confirmed on `47efb1f5`. [Proofs by
revision](../implementation-progress.md).

|Gate|Status|Evidence and missing checks|
|---|---|---|
|G1|BLOCKED|[164 input contracts](../../release/tools.json), [overall response](../../release/response.json), [commands and composite operations](../../release/command-results.json), [reading](../../release/read-results.json). Emergency scenarios check and final freeze are required.|
|G2|BLOCKED|`819ae981`: Web 23/23, including both completion and multi-web. [E2E 26–39](../e2e-acceptance-matrix.md) confirmed, cloud evidence required for 01–25 and 40 of this revision.|
|G3|BLOCKED|[Independent review](security-audit.md) `9f0ba345`: no High/Critical in checked scope. Low issue fixed in `01fb9245`. Verification of history and RC audit is required.|
|G4|BLOCKED|[Short checks](../reliability.md), [pairwise measurements](performance.md). No daily result for the final package and full matrix of failures.|
|G5|BLOCKED|SP 20.4.0. On `47efb1f5` continuous `calendar-edges` and cloud Web roundtrip passed, audit seq 2471. Final upstream verification and release package attestation are required.|
|G6|BLOCKED|[Alpha→beta](upgrade-test.md) on `999353d5`: 6/6, including rollback to write and stale copy. No transitions through RC and to stable.|
|G7|BLOCKED|[Build](process.md) `758fedab`: two identical archives, SBOM, local registry. 528/528 on Node 24 and 26, `test:pack` 16/16 on Node 26. The final package still needs verification.|
|G8|BLOCKED until RC|[Review of 31 rejections](g8-assessment.md): `999353d5`, historical FAIL (164/174 profile-limit). G8.1: no violations of rights in selection found. G8.2: 689/720 (95.69%), 25 FAIL and 6 BLOCKED preserved. Final build verification required.|
|G9|BLOCKED|[Journal](../implementation-progress.md), [diagnostics](diagnostics.md), [update](upgrade.md). Verification of all instructions is required after API freezing.|

Final scores on the beta stage were not assigned. The server-side CAS is missing: the operator
ensures exclusive access, and conflict detection does not invalidate already accepted entries.
