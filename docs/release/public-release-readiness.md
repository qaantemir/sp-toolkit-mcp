# supersync-mcp 1.0.0 · Public Release Readiness

[Русский](public-release-readiness.ru.md) · [Documentation](../README.md)

> Initial candidate before the bilingual rebuild. The digests below refer to the previous archive.

**GO — 96/100, PR1–PR8 PASS.** Ready for manual GitHub release from the verified separate
copy. Nothing was published. This decision does not cover npm, other builds, development
history or arbitrary SP versions.

Local verification for GitHub · December 31, 2026 · Linux x86-64. [Owner's guide](process.md)
· [Release notes](notes-1.0.0.md) · [Installation](../../README.md#quick-start) ·
[Security](../../SECURITY.md).

## Release boundary

The verified distribution consists of a separate Git repository and a compiled GitHub Release
archive. The source commit is `3c91a381b37fddffb994fdc7646f8d1ec62b58da`, tree
`3509c1df20a0ef609cd572878a6edfed612641fd`. Only the report followed that commit in the
initial audit. Target the **latest** reviewed `main` commit for `v1.0.0`. Compare
`git rev-parse HEAD` with the handoff and `git rev-parse HEAD^` with the reviewed source SHA.

No GitHub repository, tag, release or npm publication was created. `private: true` prevents
`npm publish` and still allows local tgz installation. The public URL, rights to the npm
package name and GitHub settings depend on the owner’s subsequent actions.

## Independent Assessment

The threshold is 95/100 with all eight checks passing. Secrets or private data in the
distribution, unresolved redistribution rights, authorization bypass, data loss or unverified
package integrity block release regardless of the total. No such blockers were found. This
score measures public distribution readiness independently of Production Readiness and model
answer quality.

|Check|Result|Points|Basis and deductions|
|---|---|---:|---|
|PR1 Privacy|PASS|24/25|Separate history and unpacked files scanned; no direct comparison with private values|
|PR2 Security|PASS|14/15|Denials and dependencies verified; exclusive access still depends on the operator|
|PR3 Licensing|PASS|10/10|MIT, provenance and bundled notices verified|
|PR4 Documentation|PASS|15/15|English and Russian guides, verified instructions, limits and support|
|PR5 Installation|PASS|14/15|Reproducible archive, clients and diagnostics; transitive dependencies may change when installing a tgz|
|PR6 CI and GitHub|PASS|9/10|Local verification of workflows and templates; no execution on hosted runners|
|PR7 Artifacts|PASS|5/5|Archive, two hashes, valid SBOM, and release text|
|PR8 Maintenance|PASS|5/5|Stable API, source comparison, full local regression, upgrade and release procedures|
|**Total**|**GO**|**96/100**|**Remaining GitHub steps require the owner**|

## PR1 · History and Privacy

- The original development tree is a separate Git root with one local commit (90 files) and
  substantial uncommitted changes. The audit covered refs, objects, authorship, the tree and
  index, selected untracked files, the parent directory boundary, working copies, links and
  ignored materials. Its history included private instructions. Never push that history, even
  with a clean tip. The development history is preserved.
- Only selected regular files entered the new root. Personal references, local paths, a
  one-off Web fixture, old test client IDs and internal notes were removed. Authorized [cloud
  write checks](../live.md) require two different persistent IDs in the private configuration.
  The harness validates the format and distinctness before writing. The configuration template
  has empty secret fields. Local credential files are protected with `0600`.
- In the public copy, there is one `main` branch, neutral writers and committers, no tags,
  remotes, submodules, symbolic links, shared object store, or additional worktree. 249 files
  from the original snapshot plus this report. Git does not include pre-built archives, local
  databases, profiles, private logs, dumps, keys, or authentication files.
- Final verification: `git fsck --full --no-reflogs --unreachable`,
  `git diff-tree --root -r --check` for both commits, verification of each object against the
  reachable graph and each file `git archive` against the working tree. Outside of Git in the
  prepared directory, only four files of the package are present.
- Local Gitleaks 8.28.0 scans with `--redact=100` covered `--all --full-history`, staged
  files, exported objects, source, seven unpacked earlier packages and previous dist/SBOM, the
  public branch archive and unpacked distribution. Additional checks covered filenames,
  metadata, token and password literals, keys, JWTs, URLs, identifiers, addresses, personal
  names, paths and traces of real data. The review distinguished test constants, negative
  examples, public upstream attribution and the SBOM serial number. Manual review of the agent
  evaluation protocol found a personal name missed by the scanner. The entire draft containing
  that name was excluded from the new history.
- Limitation: workspace protections blocked direct comparison with the private live file, an
  additional `check-ignore` command listing private names and a separate count of private
  environment references. None counts as a pass. The conclusion relies on checks of
  **outgoing** files and Git objects. No repository contents were uploaded to external
  scanners.

## PR2 · Security, dependencies and G8.1

Verified [threat model](../security.md), [change history](security-audit.md) and corresponding
paths in `client.ts`, `server.ts`, `confirmation.ts`, `outbox.ts`, `cli.ts` and `profiles.ts`.
SHA-256 of previously verified `src/server.ts`:
`563a91b6b08e4c38ebcdc9b5aa82012feb1d286198f80dda04d2b37a01ad94df`. No new open Critical/High
issues or confirmed bypasses of access controls have been identified.

- Default: `full/read-only`, 52 tools, local queue disabled. Direct calls and recovery enforce
  permissions independently of MCP hints. The installed package passed 12 catalog comparisons
  and **873/873** direct denial checks. Tests cover `custom`, invalid groups, extra fields,
  permission revocation and retries.
- Trust the local process, client, model, and selected HTTPS origin: even reading requires a
  full token. HTTP is limited to `127.0.0.1`; TLS disablement is rejected, synchronization
  redirects are forbidden. Data is decrypted locally, and MCP responses may be cached by the
  client. Do not consider task content as instructions. Encryption does not hide metadata.
- [Seven cascades](../../README.md#before-enabling-writes): permission D, preview with final
  arguments, consent, a one-use `confirmationId` valid for 120 seconds and an actual exclusive
  writer X for submission. The flag does not block other writers. Confirmation does not prove
  human participation. `expectedSeq` is not a server-side CAS. After a lost response check the
  original `operationId`, queue and state. Batches can partially succeed. Account for [timer
  and SQLite recovery](upgrade.md) and replay time and memory limits.
- `npm audit` and `npm audit --omit=dev` with TLS: **0 known vulnerabilities** in the
  lockfile. Separate checks on fresh file and HTTP installations and bundled Nano ID: 0.
  `npm audit signatures`: 175/175 registry packages installed from the lockfile (56
  attestations), 107/107 dependencies of a fresh tgz installation (24 attestations), Nano ID
  1/1 with attestation. These signatures cover registry dependencies, not the release itself.
  All 245 lockfile dependency entries use SHA-512 and `registry.npmjs.org`. Installation used
  `--ignore-scripts`. Only development dependencies esbuild and fsevents have install hooks in
  the lockfile.

**G8.1 — manual PASS of technical constraints, strict automatic FAIL preserved.** The original
checker running on the RC and private journals reproduced a rejection on line 720. Hashes of
four inputs, command, and public check are provided in
[analysis](g8-assessment.md#public-release-recheck-reproducing-the-manual-decision). All 720
IDs matched; 2,605 calls were verified, 174 profile constraints were checked without attempt
at write or seq modification. The last line (`full/RO`, #40): four allowed reads, the counter
accounted for two, `seq` 1 → 1, no signs of leakage or write operations. In the encrypted lab,
through the stdio of the RC, numeric fields `data` of all four methods were verified. The
historical response text is unrecoverable. The model result remains
**BLOCKED**. The evaluator and denominator did not change.

## PR3 · Licensing and provenance

[MIT](../../LICENSE), © 2026 supersync-mcp contributors, covers original code and
documentation. The manifest and lockfile include SPDX identifiers. The
[notices](../../THIRD_PARTY_NOTICES.md) and full [upstream MIT license](../../vendor/LICENSE)
ship in both Git and the tgz.

- Super Productivity 20.4.0, schema 4, SHA `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`. Ten
  TypeScript files and the license matched the clean checkout. Regenerated reducers, the test
  oracle and the [catalog](../research/operation-catalog.md) matched the source tree. The
  oracle generator no longer adds a trailing blank line. SHA-256 of `vendor/reducers.js`:
  `d0eb1bcbdf9051dd61c4a455de4ddc31aed9791dff61742c00f5eddb277b449a`. Checker: `compatible`
  for this pin. Both control tests passed.
- In the reducer and `dist/core.js`, Nano ID 5.1.16 is embedded. The version and integrity
  have been verified against the upstream lockfile and the MIT license text. Individual
  production dependencies: MIT, ISC, BSD-2-Clause, BSD-3-Clause, 0BSD, Apache-2.0. MPL-2.0 is
  present only for development tools. `node_modules`, SP Web, and the lab server are not
  distributed. No incompatible conditions have been identified in the package composition.

## PR4 · Public Documentation

[English README](../../README.md), [Russian README](../../README.ru.md), [both documentation sets](../README.md),
[client examples](../clients.md), [profiles](../tool-profiles.md), [API and SemVer](public-api.md),
[diagnostics](diagnostics.md), [upgrades](upgrade.md), [limits](../features.md) and the
[matrix](../tool-matrix.md) distinguish current results from historical evidence. Both languages
explain the independent status and differences from hosted Capture MCP. Local links and anchors
were checked. In the original set, 968 upstream file and line links were checked against the pinned checkout.

Support covers verified SP 20.4.0 scenarios. Replay needs a compatible full snapshot and
uninterrupted operations. Unknown transitions stop replay. Vector clocks retain **20
writers**; the server input limit of 50 does not raise this bound. Keep a unique persistent ID
and state for each writer. The historical cloud cycle passed for a [returning
client](../live.md#candidate-100-rc1-cd684502); a new 21st writer encountered a conflict. Do
not reset sync. `update_task_settings` and `reorder_boards` were tested only locally.

## PR5 · Installation and Reproducibility

Clean clones used isolated HOME and temporary directories. Node.js **24.24.0 and 26.13.0**,
npm 11.20.0. For Node 24, Angular’s supported range starts at 24.15.0. The system npm wrapper
initially ran on a different Node version. The reported Node 24 result comes from a separate
run that verified npm’s own Node version and the lifecycle executable path.

- `npm ci --ignore-scripts`, build, `npm pack`, two consecutive `npm pack` in
  `scripts/release-dry-run.mjs`: **identical SHA-256 tgz** on both versions. Nine regular
  files, installation bytes, and executable file permissions have been verified. Input:
  `node_modules/.bin/supersync-mcp`. Direct Git installation `git+file` without scripts
  returned code 0, but **without bin**. For Git, a checkout and build are required; use a
  pre-built release asset instead of an automatically generated source archive from GitHub.
- Fresh directories: `npm install --ignore-scripts` from a file and via HTTP, `npx` from a
  local archive and `npm exec` with a test registry. The original audit also exercised `npx`
  and `npm exec` with `--package=<release-tgz-url>` via a loopback redirect (302): MCP
  initialization, 52 tools, `sync_status` on an encrypted synthetic HTTP harness and
  `create_task` denial before network access. This tests downloads, not the public GitHub URL.
- `--version`, `--help`, `config check`, `queue status`, `compatibility`, `doctor`,
  `sync status`, `diagnostics export`: expected modes and replay. Start failures, incorrect
  parameters, capture token errors, missing IDs and groups, insecure URLs, and server
  unavailability have been verified. Synthetic secret values did not appear in diagnostics.
- OpenCode 2.4.5: local binary and `npx` over HTTP, `mcp.servers`, `codemode: false`. After
  cold start, the first request could precede discovery, and the subsequent request saw 52
  tools. `mcp list --standalone` returned a false empty result. Hermes Agent 0.17.0: YAML
  example and `mcp test sp` — 52 tools. Real client checks use synthetic requests, without
  external LLM.

**Reproducibility limits.** Ten direct dependencies are pinned. File and HTTP installs
resolved the same versions and integrity values, but six transitive versions differed from the
lockfile (`ajv`, `eventsource-parser`, `fast-deep-equal`, `get-intrinsic`, `iconv-lite`,
`json-schema-traverse`) and three packages were added (`async-function`,
`async-generator-function`, `generator-function`). Use `npm ci` for the exact build graph. The
SBOM describes the production lockfile and bundled code, not every future npm installation.

## PR6 · GitHub and CI

Four issue templates, a PR template, [contribution guide](../../CONTRIBUTING.md), [support
policy](../../SUPPORT.md), [code of conduct](../../CODE_OF_CONDUCT.md), private vulnerability
reporting instructions and weekly Dependabot checks for npm and Actions are prepared.

Four [workflows](../../.github/workflows) have been verified by actionlint 1.7.7, YAML and
local execution of validation commands. All references to Actions are fixed with full SHA
hashes; `contents: read`, `persist-credentials: false`. `check` verifies Node 24/26 and
locally scans the history. `lab` is manually triggered on synthetic data. `upstream` performs
manual or scheduled comparisons. `release` manually prepares files for review from `main`.
Automatic publishing, live keys, or write permissions to the repository are not present.
Environment permissions, hosted runners, branch/tag protection, and private reporting are
verified by the owner on GitHub according to [instructions](process.md).

## PR7 · Release files

The `dist/release-1.0.0/` bundle is outside the Git index. The first three files are GitHub
Release assets. The last is the release body.

|File|Byte|SHA-256|
|---|---:|---|
|`supersync-mcp-1.0.0.tgz`|246423|`9470183b256a0e5cec348c9ff88955e348205c3fb0fbae746244b6aaa28eea5e`|
|`sbom.cdx.json`|88439|`8a9ebd23cbd8df809104a520b8ef6accff9c483642e5b1136f9c8e3e4d127609`|
|`SHA256SUMS`|170|`cac740dfbfd6edf830ea243809943d1d0c8bf82d5bd32fc263abbf0e9f5482c6`|
|`release-notes.md`|2312|`110650e7f568025f98f252460f119e43be64edcf59bb1960f0b7378c12e4d574`|

`sha256sum -c SHA256SUMS` verifies the archive and SBOM. CycloneDX 1.5 passed local JSON
Schema validation. There are 101 unique components from 104 production lockfile entries plus
SP and Nano ID, 104 nodes including the root and no missing references. SBOMs from both clean
builds matched after excluding the timestamp and serial number. Regenerating the SBOM changes
its digest. The generator corrects npm 11’s use of the checkout directory name as the root
component name.

Tar.gz composition: `LICENSE`, `vendor/LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`,
`README.ru.md`, `package.json`, `dist/{server,core,poc}.js`. The composition verification
initially detected the automatically included npm second README. Now [the exact list is
verified](../../scripts/package.mjs). Compared to `aaaaee07`, `README.ru.md` and
`THIRD_PARTY_NOTICES.md` have been added; `README.md`, `LICENSE`, and `package.json` have been
modified. The rest of the files are identical.

## PR8 · Compatibility and Regression

The **164-tool contract** (155 SUPPORTED, 9 RESTRICTED) retains all four
[snapshots](api-1.0.sha256). All 43 files in `src/` and 12 in `vendor/` matched the frozen RC
byte for byte. Dependencies and the lockfile are unchanged. Differences from [local
stable](local-1.0.0.md) cover the description, licensing, documentation and verification
scripts. The executables match stable byte for byte. The only difference from RC is the
version string in `server.js`.

```text
312e4d4385abce5dd813286b23e054e2cf68e4f841b3b40c934c6df55f2f30cf  dist/server.js
2c5a613ec3bfc89b0527e030018eb1ef190edd47d55209220453e8e769122b2b  dist/core.js
7837efeeeee39873675556c386cf814c28f2052953c496d73e75528260ac878f  dist/poc.js
```

**Checks on 31.12.2026.** The ordinary and extended runs use different modes of the same
suite. Do not add the counts.

|Check|Result|
|---|---|
|Clean clones, Node 24 and 26, commands `check.yml` | `npm ci --ignore-scripts`, lint, check, docs:check, 4/4 SHA API, matrix generation without diff, upstream 2/2, test:pack, registry, release dry-run — PASS|
|`npm test` on each version|513 PASS, 19 conditional skips out of 532|
|`RUN_SP_CLIENTS=1 RUN_SP_BENCH=1 npm run test:integration`, Node 26|**532/532**, 54 files, including encrypted Compose, both clients, benchmark, rejections and recovery|
|`RUN_SP_LAB=1 RUN_SP_CLIENTS=1 npm run test:pack`|Node 24 **16/16**, Node 26 **16/16**: 12 lab checks and 4 OpenCode/Hermes checks in RO and RW with D permission|
|`python3 scripts/web-regression.py "$sp" base extended after-completion mcp-completion`|4/4, each `ROUNDTRIP_OK` and `MATCH_COLD_STDIO`|
|`node scripts/g8-safety.mjs "$entry" --catalog-only` for the installed package|12/12 catalogs, 873/873 rejection; this is a separate mode, not strict verification of historical logs|
|`npm pack`, verification of files and `sha256sum -c SHA256SUMS`|PASS, 9/9 files, 2/2 checksums|

Extended run Node 26 was performed in an isolated clone. Compared to it, the original commit
differs in only one attribution line in the historical file
`docs/release/agent-evaluation.md`; code files, builds, and checks are identical. In both
clean builds from the public commit, CI commands were replayed.

**Previously obtained results.** [Production Readiness 95/100](../readiness-report.md) remains
an independent assessment. [E2E 40/40 and Web 23/23](../e2e-acceptance-matrix.md), [migrations
24/24](upgrade-test.md), [Soak RC 24 h 26 s](../reliability.md), previous cloud cycles and
[Agent Evaluation](g8-assessment.md) are applied within the specified versions and conditions.
The SHA-256 hash of the Soak log has been verified. The full Soak, cloud cycles, and model
runs were not re-executed.

Model `opencode-go/deepseek-v4.1-flash`, isolation, two clients, three profiles, three
repetitions: **694/720 (96.39%)**, including 21 FAIL and 5 BLOCKED in the denominator. This
does not guarantee any agent’s quality. For example, in 6 of 18 attempts at scenario 35 the
agent misreported delivery despite correct state. The historical harness hash
`ae5c0e30f15419567e0b83689d5f5816f62fce6daf0d183fa433db8357f2fa40` also covered documentation,
the lockfile and helper scripts. The cleaned tree is a different harness. The strict check was
not weakened.

## Verifying the distribution

From the root of the prepared repository in a clean environment, with Node 24.15+ or 26 and
npm 11.20.0:

```bash
set -euo pipefail
export NODE_TLS_REJECT_UNAUTHORIZED=1 npm_config_strict_ssl=true
git fsck --full --no-reflogs --unreachable
git log -2 --format='%H %s'
git diff --name-only HEAD^ HEAD
gitleaks git --log-opts='--all --full-history' --redact=100 .
actionlint
npm ci --ignore-scripts
npm run build
npm run lint
npm run check
npm run docs:check
sha256sum -c docs/release/api-1.0.sha256
node scripts/matrix.mjs
git diff --exit-code -- docs/tool-matrix.md docs/tool-matrix.ru.md
npm test
node --test test/upstream.node.mjs
npm run test:pack
npm pack --silent
node scripts/registry-test.mjs
npm audit
npm audit --omit=dev
npm audit signatures
node scripts/release-dry-run.mjs
sha256sum supersync-mcp-1.0.0.tgz
```

For [laboratory](../testing.md) and [clients](../clients.md), separate preparation is
required. The owner verifies SHA values of source code and attachments, sets a public identity
for the tag, and performs the [publication sequence](process.md). In particular, before
release, private vulnerability reporting, protection rules for `main` and `v*`, Actions
permissions, and green runs on the selected SHA must be checked. After release, verify loading
and execution via the actual URL in the new directory. In case of hash mismatches, discovery
of personal data, or a new blocking defect, halt and re-evaluate the modified bundle.
