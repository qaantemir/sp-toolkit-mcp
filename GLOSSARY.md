# SuperSync recovery

[Русский](GLOSSARY.ru.md) · [Architecture](docs/en/architecture.md)

**Journal root**: The full-state operation from which a new client can reconstruct
the current account, including any clock covering a skipped prefix.

**Accepted cursor**: A position whose state has passed all checks through the
server head observed at synchronization time.

**Committed checkpoint**: A recoverable copy of a previously accepted cursor
and its causal context. It does not establish current freshness.

**Bootstrap checkpoint**: A verified prefix of unfinished initial recovery.
It is not an accepted cursor and cannot authorize reads or writes.
