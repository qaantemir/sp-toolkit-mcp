# E2E 39 · two SP Web clients and MCP

[Русский](../ru/multi-web.md) · [Documentation](README.md)

Replay on final build: overall seq 4, concurrent clock and merge 9, restart and new Web 10,
`MULTI_WEB_OK`. Covers E2E-26 and E2E-39.

A separate [browser harness](../../scripts/browser.mjs) profile for [row
39](e2e-acceptance-matrix.md). Requirements: an isolated Compose lab running on
`127.0.0.1:19876`, a built `dist/server.js`, Chromium and an E2E build of SP 20.4.0 from
`6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`. See [testing](testing.md). Run separately from
other profiles. For a local checkout in `$sp`:

```sh
# Separate terminal, port 4242 available
python3 -m http.server 4242 --bind 127.0.0.1 \
  --directory "$sp"/.tmp/angular-dist/browser
```

```sh
# From the sp-toolkit-mcp root
NODE_TLS_REJECT_UNAUTHORIZED=1 \
  node scripts/browser.mjs "$sp" --multi-web
```

The test harness creates a random local account, an E2EE password, and a separate MCP queue
directory. Each Web instance has its own Chromium context, IndexedDB, and device ID. After the
run, the contexts and stdio are closed, and the temporary directory is deleted. The synthetic
account and its journal remain in a one-time Compose database. Shut down only your static
server.

## What does the [scenario](../../test/multi-web.mjs) check?

1. Web A creates a parent and subtask via the UI. MCP reads a snapshot, creates another task
   with text in Inbox and links it to a new tag. A and clean Web B receive these changes.
   NgRx, replay, and lists are verified via stdio.
2. When background synchronization is blocked for A and B, they add 3 000 and 5 000 ms
   respectively via [manual input for yesterday](../../scripts/cloud-browser.mjs). The timer
   helper without `isBackfill` resulted in `FAILED compare-timeTracking` on sequence 9:
   [reducer
   SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/time-tracking/store/time-tracking.reducer.ts#L32-L46)
   sets local timestamps. Now, session immutability is checked separately. A renames the MCP
   task, while B renames the parent through the UI. Before sending edits to Web, local sums
   are verified. MCP, starting from the same original position, adds 11 000 ms to the subtask.
   Then clients synchronize in order A, B, A, B.
3. In the journal there should be exactly five new encrypted operations from three writers.
   For each, the type, target, presence of ID in replay, and vector clocks are verified: in
   each branch, only the writer counter relative to the global base grows. The final clocks
   from both Web instances in `SUP_OPS.vector_clock` must exactly match the combined clocks
   from replay. For the new B, prior to the first entry, and for the fresh C separately, a
   local counter of `1` is checked for the missing ID in the journal: [SP maintains its own
   counter during
   import](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/persistence/operation-log-store.service.ts#L138-L165).
4. Check IDs, titles, text, task order, both directions of parent ↔ child, task ↔ project and
   task ↔ tag links, and an empty backlog. The subtask and its parent each show 19 000 ms. The
   worklog contains one subtask entry. A control text edit via stdio must extend **both** Web
   branches: check the receipt ID and the next MCP operation’s clock, then the state in A and
   B.
5. Repeat after reloading both pages with the same IDs, closing A and B, and restarting stdio
   with the original ID. Compare cold replay from scratch against the incremental cursor.
   Normalize only numeric `task.modified` values [set by the reducer using
   Date.now()](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L988-L997).
   Finally, a fresh Web C loads state from the server. The journal must not advance.

## Result

Local run 26.12.2026, Node 26.13.0, exit code 0:

```text
MATCH_INITIAL 1
MULTI_BASE_MATCH 4
MULTI_CONCURRENT_CLOCKS 9
MULTI_MERGED_MATCH 9
MULTI_RESTART_MATCH 10
MULTI_FRESH_WEB_MATCH 10
MULTI_WEB_OK
```

Verification of concurrent time additions to a single subtask and renaming of different tasks.
Web verification is limited to affected fields and relationships. This run does not verify
concurrent field replacements, moves, or deletion of a tree, full application export,
WebSocket delivery, and cloud server.
