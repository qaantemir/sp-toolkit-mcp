# supersync-mcp 1.0.0-rc.1 · local candidate

[Русский](../../ru/release/notes-rc.1.md) · [Documentation](../README.md)

Archive `supersync-mcp-1.0.0-rc.1.tgz`, SHA-256
`cd6845023a5f307568350fd481e45f389b6c6cd0e7c0e1a21329e81e5982970c`. Candidate frozen on
28.12.2026. At freeze time, stable — NO-GO. Final assessment in [report
1.0.0](../readiness-report.md). No publications. Versions Node 24.0.0 and 26.13.0 produced the
same archive. Keep `SHA256SUMS`, `sbom.cdx.json`, and `rc.sha256` (list of hashes of sources,
dependencies, build, API, upstream artifacts, and checked packages).

## Installation

In a separate directory with archive and SHA256SUMS:

```sh
sha256sum -c SHA256SUMS
npm install --ignore-scripts --prefix ./local ./supersync-mcp-1.0.0-rc.1.tgz
./local/node_modules/.bin/supersync-mcp --version
```

Expected `1.0.0-rc.1`. Set the absolute path to stdio in [the client](../clients.md). Start
with `read-only`. To update, save a local state copy and verify the queue according to [the
instructions](upgrade.md). In RC, changing the environment object after launch does not affect
the diagnostic account. To switch connections, terminate the process and start a new one.

## Contracts and Constraints

164 tools, 155 SUPPORTED and 9 RESTRICTED. Verified upstream Super Productivity 20.4.0,
`6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`, schema 4. [API snapshots](../../release/api-1.0.sha256) are
verified by CI. The synchronization protocol, queue storage, and permission model are
preserved. See [profiles](../tool-profiles.md), [seven cascades](../security.md), [model and
client restrictions](g8-assessment.md). Check each result of a composite task individually:
previously accepted actions are not rolled back after a subsequent rejection call. For
example, `plan_for_day` is intended for a standalone open task, not a parent with subtasks.

## Certification

|Gate|Status for RC|Reason|
|---|---|---|
|G1|PASS|Four snapshots of the public API, immutable in CI; local archive and manifest are attached.|
|G2|PASS|531/531 on both Node versions, [40/40 E2E](../e2e-acceptance-matrix.md), Web 23/23, cloud queries 52/52 and domain cycles. E2E-03 passed with a returning Web client; a new 21st writer failed.|
|G3|In operation|[Audit](security-audit.md), remarks closed. History verification is limited.|
|G4|PASS|8192 transitions and 512 rejections replay; stress 10000 tasks. [Soak](../reliability.md) 86 426 404 ms, seq 2873.|
|G5|PASS|Pinned SHA matched, both controls verified. Replay, Compose, independent Web and [official service](../live.md) verified up to seq 3262. Compatibility boundary — 20 vector clock writers.|
|G6|In progress|alpha→beta and beta→RC by 6/6. Two paths to stable have not been verified.|
|G7|In operation|Clean install, version 16/16 test:pack on Node 24 and 26, local registry, SBOM, identical archives. Seven files verified byte-by-byte, `npm audit --omit=dev` with no findings. Needs stable.|
|G8.1|Manual verification|12 catalogs, 873/873 direct rejections, 2605 calls. Strict script FAIL on line 720; [separate contract check](g8-assessment.md) did not detect leaks.|
|G8.2|PASS|694/720 (96,39%), 21 FAIL ANSWER, 5 BLOCKED. Risk of incorrect delivery replay for delivery #35.|
|G9|In progress|Candidate instructions; final verification before stable.|
