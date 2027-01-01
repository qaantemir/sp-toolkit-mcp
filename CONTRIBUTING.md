# Contributing

[Русский](CONTRIBUTING.ru.md) · [Documentation](docs/en/README.md)

Use synthetic examples. Read the [architecture and ADRs](docs/en/architecture.md),
[security boundaries](SECURITY.md) and [API policy](docs/en/release/public-api.md).
For a security defect use private reporting, not a public issue or PR.

## Local checks

Use Linux, Node.js 24 or 26, npm and Git. From a clean checkout:

```sh
npm ci --ignore-scripts
npm run build
npm run lint
npm run check
npm run docs:check
sha256sum -c docs/release/api-1.0.sha256
npm test
npm run test:pack
npm pack
npm audit
```

`npm test` builds first. Compose, external clients and benchmark tests are
conditional. The package check installs a freshly packed archive in an empty
directory, compares files and exercises stdio. Test remote asset installation
with `node scripts/registry-test.mjs` after packing. Use
`node scripts/release-dry-run.mjs` to build twice and generate release files.

## Real integration tests

Follow [the lab recipe](docs/en/testing.md) in an isolated machine with Docker
Compose, Python 3 and Chromium. Use the pinned, unmodified SP checkout
as `$sp`; its Dockerfile builds the server. `TEST_MODE` is for disposable
data only. Use fresh random lab credentials and bind to loopback. Run serially:

```sh
npm run test:integration
npm run test:coverage -- --maxWorkers=4
RUN_SP_LAB=1 npm run test:pack
python3 scripts/web-regression.py "$sp" base extended
```

The Web runner serves the prebuilt upstream Web app and needs port 4242 free.
Omit profile arguments for all 23. Include `after-completion` and `mcp-completion`
for recurrence changes. With [both clients installed](docs/en/clients.md) and
`HERMES_PYTHON` pointing to the Hermes environment, use
`RUN_SP_LAB=1 RUN_SP_CLIENTS=1 npm run test:pack`. Shut down only the
disposable lab you created with `docker compose down` (its database is temporary).

Never run live tests against personal data, untrusted PRs or shared CI.
Only a separately authorized operator may use the [cloud test protocol](docs/en/live.md)
with a dedicated synthetic account. Do not share credentials, payloads, private
IDs, database files, browser profiles, model transcripts or raw logs. Do not
disable encryption, reset a remote database or delete unrelated records.

## API and upstream changes

- Check [versions](docs/en/upstream-matrix.md), the [catalog](docs/en/research/operation-catalog.md)
  and [E2E criteria](docs/en/e2e-acceptance-matrix.md). Describe the action,
  upstream SHA, payload, reducers, effects, failure cases and invariants.
  Compare full and incremental replay and both directions with original SP.
- For each tool provide strict input validation, bounded output, errors,
  annotations, actual access control, positive and negative examples, state
  checks, `test/examples.ts`, contract tests and stdio + Compose evidence.
  Review all profiles, permission revocation, confirmations and retries.
  Update `npm run docs`, `scripts/matrix.mjs` (only verified evidence),
  `node scripts/matrix.mjs`, README, compatibility notes and CHANGELOG.
- Review snapshots and checksums explicitly. CI must detect drift. Removing
  tools, tightening required input, or changing the meaning of errors or CLI
  options requires a major release and migration notes after 1.0.
- To regenerate from the [exact pin](docs/en/upstream-compatibility.md), install
  the **upstream** lockfile with `npm ci --ignore-scripts` in its clean checkout.
  From this project run `node scripts/reducers.mjs "$sp"`,
  `node scripts/oracle.mjs "$sp" > test/oracle.js`,
  `node scripts/catalog.mjs "$sp" > docs/en/research/operation-catalog.md` and
  `node scripts/catalog.mjs "$sp" --ru > docs/ru/research/operation-catalog.md`.
  Compare the ten copied sources with `packages/{sync-core,shared-schema}/src`
  (the only allowed diff is [the Node adaptation](scripts/node-encryption.patch)),
  confirm the bundled dependency versions and licenses, SBOM and notices.
  Never hand-edit generated code. Update all pins together only after review.

## Documentation

Keep `name.md` and `name.ru.md` for root files.
Edit both `docs/en/name.md` (English) and `docs/ru/name.md` (Russian). Link to the
matching language, including section anchors, and add new pages to both
[indexes](docs/en/README.md). Keep identifiers, commands, results and evidence
consistent. The [Russian scenario table](docs/ru/release/agent-evaluation.md)
provides the actual evaluation inputs; the English version is for readers.
Translate tool descriptions in `scripts/tool-descriptions.ru.json`. Regenerate
both references with `npm run docs` and both matrices with `node scripts/matrix.mjs`.
Use `npm run docs:check` to check the references, page pairs and links.

Contribute only material you can license under [MIT](LICENSE); preserve
third-party attribution. Follow the [code of conduct](CODE_OF_CONDUCT.md).
