# 12. Checking compatibility with Super Productivity

[Русский](../ru/upstream-compatibility.md) · [Documentation](README.md)

In SP 20.4.0 [project
changes](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.ts#L154)
modify the name and hidden status in the project entity. [Tree
update](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/menu-tree/store/menu-tree.reducer.ts#L147)
records a separate state slice. Therefore, the incoming tree may not see renamings (strictly
`changes.title`) and `Toggle hide from menu`. Creation, archiving, and deletion of projects
still need to be accounted for in the tree's clock. In reverse order, name and visibility
changes may not account for concurrent menu changes, but must account for previous data
changes, including other renamings.

[Matrix](upstream-matrix.md) · [Catalog of Actions](research/operation-catalog.md) ·
[ADR](architecture.md)

[Workflow](../../.github/workflows/upstream.yml) runs on Mondays at 06:17 UTC to check the HEAD
of the main branch of the official SP. In Actions → Upstream compatibility → Run workflow, you
can specify a branch, tag, or SHA. The candidate code is not executed. Only public Git read
access is required; SuperSync and secrets are not used.

Locally (Node 24.2+ or 26, Git, separate checkout of SP with both commits):

```sh
node --test test/upstream.node.mjs
# For a shallow checkout missing the base:
git -C /path/to/sp fetch --no-tags --depth=1 origin 6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8
node scripts/upstream.mjs /path/to/sp
```

The checker compares the pinned commit and HEAD trees, ignoring local edits. Both the JSON on
stdout and the `upstream-report.json` artifact list the two SHA values and changed paths by
first matching group. `compatible` (exit 0) means no changes in the monitored area.
`review-required` (exit 1) blocks automatic compatibility approval even for a comment change.
A Git error or missing report means the check failed.

When a discrepancy is detected, examine the diff of both SHA values, verify versions,
migrations, HTTP, E2EE, clock settings, and action formats against the catalog, check
reducers, meta-reducers, and effects. Add positive and rejection fixtures, compare cold and
incremental replay with the original SP, pass [local checks](testing.md). Only after
confirmation update the SHA consistently in the checker, workflow, catalog generators, and
reducers, rebuild derived files, and update the matrix. The workflow itself does not modify
pins and does not confirm support for the new version.
