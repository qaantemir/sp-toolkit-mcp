# Working on sp-toolkit-mcp

[Русский](AGENTS.ru.md) · [Documentation](docs/en/README.md)

Read [README](README.md), [architecture and ADRs](docs/en/architecture.md),
[operation catalog](docs/en/research/operation-catalog.md), [compatibility](docs/en/upstream-matrix.md)
and [CONTRIBUTING](CONTRIBUTING.md) first. Preserve data integrity and security
before adding features.

- Keep `name.md` and `name.ru.md` for root files.
- Create and update documentation in English (`docs/en/name.md`) and Russian (`docs/ru/name.md`)
  in the same change. Keep both versions consistent, including examples and links.
  Add new pages to both documentation indexes and run `npm run docs:check`.
- Use synthetic fixtures or a disposable loopback Compose lab. No access to
  personal accounts. Cloud runs need separate authorization, an isolated account,
  [preflight](docs/en/live.md), marker, ownership registry and verified cleanup.
  Never reset a journal, replace remote state, delete controls or weaken TLS/E2EE.
  Never load private live configuration in runtime, ordinary tests or public CI.
  Keep secrets, identifiers, decrypted data and browser profiles out of logs,
  prompts, fixtures, Git, npm and issue reports.
- Keep transport, E2EE and cursors in `src/client.ts`, replay and relationships
  in `src/state.ts`, projections in `src/queries.ts`, write logic in domain
  modules, `commands.ts` and `flows.ts`, durable state in `outbox.ts`, and
  transport/registration in `server.ts`. Explain boundary changes in an ADR.
- Check the pinned upstream action, metadata, payload, reducers, meta-reducers
  and effects. Generate `vendor/reducers.js` only from the verified pin.
  Replay full state before projection. Stop on unknown transitions, gaps and
  unverified conflicts. Check reciprocal links, hierarchy, backlog, time totals,
  recurrence, archive and clocks after replay and simulated writes.
- Keep read-only as the default. Enforce profile, mode, destructive access and
  exclusive-writer requirements on direct calls and retries, independently of
  annotations. Review all seven cascades in README and the confirmation plan.
  Respect `expectedSeq`, durable IDs, encryption, server acknowledgements and
  final state. Never equate HTTP 200 with acceptance or retry an uncertain
  delivery as a new operation. Do not promise atomicity.
- Use the [test matrix](docs/en/testing.md) and [API policy](docs/en/release/public-api.md).
  Check all profiles and modes, failures and real business results. Do not
  refresh snapshots automatically, weaken checks, register unfinished tools,
  or mark unrun checks as passed. For write changes run coverage, both Web
  profiles, affected domain scenarios and installed-package checks. Use separate
  coverage directories for concurrent runs and serialize the shared lab.
- No remote changes, publication, history rewrites or live credentials without
  explicit permission.
