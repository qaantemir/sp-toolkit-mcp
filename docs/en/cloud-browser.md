# Independent marker verification in SP Web

[Русский](../ru/cloud-browser.md) · [Documentation](README.md)

## Local run

Launch Compose and build `buildFrontend:e2e` according to [instructions](testing.md) in a
trusted clean checkout `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`. Verification is performed
on HEAD, not on the origin of the built files. Playwright is taken from the checkout, Chromium
from `CHROMIUM` or `/usr/bin/chromium`. A static server from [testing.md](testing.md) is
required for local execution.

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 node scripts/browser.mjs "$sp" --web-only
```

The second client reads the synthetic task from the first client and a new MCP task, renames
the latter via NgRx, and logs a minute for the previous day. After each step, the result is
verified against the new SDK process. `WEB_ROUNDTRIP_OK` — success of the local cycle.
`cloud-browser.mjs` — module for the two specified scenarios. It does not create accounts and
does not pass the actual token to the browser even on the test harness.

## Call from live.mjs

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 node scripts/live.mjs --web "$sp"
NODE_TLS_REJECT_UNAUTHORIZED=1 node scripts/live.mjs --web-roundtrip "$sp"
```

Only after all [live checks](live.md), including isolation of the dedicated account,
authentication, E2EE, re-validation of the unique marker, and `validate_state`:

```js
const { verifyCloudBrowser } = await import('./cloud-browser.mjs');
await verifyCloudBrowser({ root, url, token, password, marker, markerId });
```

`root` points to the same checkout. Parameters are passed in memory; the module reads no
environment files. It returns `true` or fails with `SP_WEB_<stage>`. Do not enable tracing,
browser recording or dumps. Use a separate process with no secrets in its environment. The
temporary SP context needs the decryption password but receives a random string instead of the
cloud token. Playwright intercepts requests to serve the local build from
`.tmp/angular-dist/browser`. Service workers and WebSocket are blocked. Only Node adds the
token, for a fixed origin without redirects. `--web` allows only journal GET requests. After
isolation and permission checks, `--web-roundtrip` permits one POST to rename a task created
by the test and one to add 60 000 ms for yesterday. The local tick uses `isBackfill:true` so
the [Today
effect](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-related-model.effects.ts#L40-L75)
does not create another operation. The harness checks IDs, type, full decrypted content and
seq, then verifies acknowledgment, compares NgRx, reads via a fresh MCP process, deletes its
own task and checks the baseline objects. Any extra POST is blocked.

`--web "$sp"` after the domain profile name enables an independent observer. It reads the
journal without sending, compares task entries, projects, tags, notes, counters, rules,
Planner, sections, boards, metrics, time, and menus. During archiving and restoration, it also
compares both IndexedDB strings, including session days and labels. Device-generated numeric
`modified` task values are ignored. Discrepancies block profile credit even if cleanup
verification succeeds.
