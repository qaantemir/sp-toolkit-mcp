# Upstream compatibility matrix

[Русский](../ru/upstream-matrix.md) · [Documentation](README.md)

[Procedure and commands](upstream-compatibility.md) · [Feature limits](features.md)

|Candidate|Schema|Static check|Basis|
|---|---|---|---|
|[SP 20.4.0](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8)|4|compatible, baseline matches HEAD|Local checker run; independent checks — [report](readiness-report.md)|
|Synthetic README commit|4|compatible|[Test](../../test/upstream.node.mjs)|
|Synthetic schema bump and new action|5|review-required: schema, actions|[Test](../../test/upstream.node.mjs)|
|Current SP main branch|Not checked|No result until CI runs|See the SHA in the artifact for that run|

|Group|What is tracked|
|---|---|
|schema|`packages/shared-schema/`, including versions, migrations, and HTTP contracts|
|sync|`packages/sync-core/`, `packages/sync-providers/`, including E2EE|
|server|`packages/super-sync-server/`: src, prisma, package.json|
|replay|`src/app/op-log/`, `src/app/root-store/`, including the meta-reducers registry|
|actions, reducers, effects, domain|Other `.ts` files in `src/app/`, including models and utility functions|
|dependencies|Root package.json, package-lock.json, pnpm-lock.yaml, yarn.lock|

Additions, deletions, and modifications are taken into account; moves are visible as a
deletion and an addition. `*.spec.ts` files are excluded. Changes outside the specified paths
are not detected. Path-based verification does not determine semantic compatibility of the
payload or the behavior of the deployed server.
