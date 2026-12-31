# Final Security Review · 0.1.0-alpha.3

[Русский](../../ru/research/security-alpha3.md) · [Documentation](../README.md)

**NO-GO for work data.** For an account with multiple writers, the key blocker is the lack of
guarantee regarding cascade composition. A separate risk for clients with read access is the
exposure of links providing code-based access.

## Blockers and conditions for removal

1. **P1 · Change in composition after the last GET.** Another writer adds a child between the
   check and the removal of the parent. The receiver may remove the child outside the
   confirmed list. During archiving, an active child might be lost without an archived copy;
   `sessionDays` is checked locally but does not constrain the reducer on the receiver. See
   [experiment](cascade-race.md), [archive](archive-tracking.md), `membershipAfterPreflight`
   and `archiveAfterPreflight` in [races.ts](../../../test/races.ts). `CASCADE_CONFLICT` during
   replay does not invalidate the accepted operation. For delivery, it is necessary to
   actually pause all other writers, including background clients, until the result is
   verified. For allowing concurrent writes, a protocol-level guarantee or external
   serialization of all writers is required. Verify both event orders, child and session
   preservation on independent SP instances after restart.
2. **P1 · LINK may contain an access code.** Before fixing on synthetic input
   `https://example.org/join/Abcd1234-efgh5678`, the `linkUrl.safeParse` function is executed,
   and `attachmentRows` returns the full URL from `LINK` even without write permissions. The
   network was not used. [Filter](../../../src/public-text.ts) and
   [schema](../../../src/attachments.ts) filter out known markers, UUIDs, and `invite`/`reset`,
   but do not establish resource public accessibility. If ownership of the URL grants access,
   the MCP reader acquires it. To ensure default confidentiality, hide the path; allow full
   URL exposure separately. Fix with a negative test case for public projection.

   Retry check: `test/attachments.test.ts` now includes exactly this URL. `join` and `redeem`
   are excluded from the public contract; internal replay is preserved. This closes the
   example but does not recognize arbitrary capability URLs on unknown routes.

## Architecture, conflicts and queue

- [ADR](../architecture.md#adr-exclusive-writer-for-cascades) and README align with
  `cascades`, `prepare`, `transmit` in [client.ts](../../../src/client.ts). Verification protects
  the first delivery and retry by operation type. `resume` rechecks permissions and may verify
  already delivered entry without a new POST. Preview does not reserve composition. Bulk
  deletion is not atomic.
- When lagging by 20 operations, a retry requires restoration of the original base,
  verification of clock times, and comparison of the results of both application orders. Clock
  time can be modified after an explicit rejection only for authorized task edits and time
  additions proven during a verified revision (`resolveRejection`). Losing a response does not
  grant such a right. This is not a universal conflict resolution mechanism.
- [Outbox](../../../src/outbox.ts) compares the encrypted string during cleanup. `settle` now
  verifies the result `confirmed`: when the string changes after confirmation, it returns
  `APPLIED_OUTBOX`. The successor is preserved, and reapplying a confirmed action is not
  allowed. Regression: [recovery.test.ts](../../../test/recovery.test.ts), including revocation
  of rights, restart, `REPAIR`, and late confirmation.
- Previous rights remarks are outdated: [matrix](../tool-matrix.md) and
  [report](../readiness-report.md) indicate 52/142/164 tools by mode; `decrement_habit`,
  `set_habit_value`, and archiving without sessions require destructive operations. The
  negative check for `openReader` in `test/lab.test.ts` now receives `SP_LAB_ENTRY`. This is a
  code verification, not a reinstallation.

## Independent Verification

- Clean upstream `git rev-parse HEAD`:
  [`6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L150-L215).
  Matches `scripts/reducers.mjs`, the vendor header, and [task catalog
  links](operation-catalog.md). Generation in a temporary directory produced byte-for-byte
  equality of `vendor/reducers.js`. This is a provenance check, not a test of replay
  completeness.
- Node 26.13.0, Vitest: **147/147**, 12 files. First run with TLS verification disabled in the
  environment resulted in 38 rejections; the client rejected the configuration. Retry with TLS
  verification enabled:

  ```bash
  NODE_TLS_REJECT_UNAUTHORIZED=1 node_modules/.bin/vitest run test/{client,recovery,outbox,permissions,attachments,integrations,hierarchy,tags,projects,archive,lww,habits}.test.ts
  ```

- The SHA-1 hash of the existing tgz `a7ebc8bac4f013602632cffa948b480cf425f292` matched the
  report. Full regression, package installation, Compose, Web, and live deployments were not
  run within this review. Laboratory race results were taken from the project.
