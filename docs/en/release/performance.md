# Performance · Linux, Node 26.13.0

[Русский](../../ru/release/performance.md) · [Documentation](../README.md)

## Installed RC `cd684502` versus alpha.3

Medians of three paired runs according to the method below. In each cell alpha.3 / RC. All
relationships below the 120% threshold, maximum ≈104%.

|Task|cold, ms|first, ms|warm, ms|RSS, MiB|
|---|---:|---:|---:|---:|
|100|326,244 / 325,347|275,330 / 259,916|5,601 / 5,748|212,242 / 212,637|
|1 000|307,496 / 319,635|287,360 / 287,945|6,555 / 6,546|217,496 / 218,938|
|10 000|316,618 / 312,631|442,405 / 417,882|12,936 / 12,252|276,414 / 275,781|

## Pre-beta.1

Median of three consecutive runs of `NODE_TLS_REJECT_UNAUTHORIZED=1 npm run test:bench` on
local SuperSync. [Test harness](../../../test/performance.test.ts) measures `connect`/pull and
local queries within Vitest, not the full stdio exchange.

|Task|First read, ms|Delta, ms|Rebuild, ms|Request, ms|RSS, MiB|
|---|---:|---:|---:|---:|---:|
|100|15,95|9,04|7,58|0,034|240,23|
|1 000|30,05|15,70|21,74|0,133|322,37|
|10 000|156,96|77,02|161,77|0,459|467,82|

Investigate again if the median of any metric exceeds 120% of the [alpha.3
baseline](../readiness-report.md) for the same size. This provisional 20% margin covers some
variation between processes. It is an engineering threshold, not an SLA. Time is within the
limit. **RSS exceeds it** at 1 000 and 10 000. At 10 000 the range was 344.45–472.16 MiB
against a threshold of 416.64 MiB. RSS includes the runner and previous sizes. Paired runs in
isolated processes are needed before attributing the difference to a leak or considering it
explained.

## Package Version Comparison

`SP_BENCH_ENTRIES=/absolute/alpha/dist/server.js:/absolute/beta/dist/server.js` for
`npm run test:bench`. A new process for each size, one journal for both versions, version
order alternated. Medians of three runs; beta c4467c80. Start — until completion of MCP
initialize, then `list_tasks(limit=1)` twice. RSS measured in the child process from
`/proc/PID/status` after the second call.

|Task|Version|Start, ms|First call, ms|Recur, ms|RSS, MiB|
|---|---|---:|---:|---:|---:|
|100|alpha|334,76|283,75|5,46|212,71|
|100|beta|328,01|266,14|5,94|211,98|
|1000|alpha|344,95|303,70|6,47|217,99|
|1000|beta|334,52|301,09|6,02|216,96|
|10000|alpha|323,82|457,83|13,66|274,67|
|10000|beta|332,57|443,91|14,86|274,59|

RSS Vitest overrun is not reproduced in MCP installed processes. All paired measurements stay
within the 120% alpha threshold. Use only separate processes for runtime control. Queue
recovery, SQLite size, and resource dynamics remain to be measured. G4 is not closed.
