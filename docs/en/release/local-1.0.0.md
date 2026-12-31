# supersync-mcp 1.0.0 · local build 29.12.2026

[Русский](../../ru/release/local-1.0.0.md) · [Documentation](../README.md)

`supersync-mcp-1.0.0.tgz` · SHA-256
`aaaaee0719745cd8d1d0e1f35409ed9f8ebdc4e47f96fda363948eebe8a09092`. CycloneDX `sbom.cdx.json`
for production dependencies in the lockfile · SHA-256
`fd21357baedfb93c904b5516edbe5e31d8766fcc7a7d7fa678513eeba3e608af`. The package was private
and unpublished. From the directory containing the bundle:

```sh
sha256sum -c SHA256SUMS
npm install --ignore-scripts --prefix ./local ./supersync-mcp-1.0.0.tgz
./local/node_modules/.bin/supersync-mcp --version
```

Node.js ≥24 required. To update, first stop the clients, save the queue and timer according to
[instructions](upgrade.md). For initial verification, start with `read-only`. See
[connection](../clients.md), [profiles](../tool-profiles.md), and
[diagnostics](diagnostics.md).

## What was verified

- 164 tools: 155 SUPPORTED, 9 RESTRICTED. In `minimal`, only `list_projects` from the projects
  group is available. The [contracts](public-api.md) are frozen.
- Compared with the [RC](notes-rc.1.md), only the README and version strings in package.json
  and dist/server.js changed. All seven files matched after installation. Web, cloud, agent
  and [24-hour soak](../reliability.md) results carry over from the RC based on that
  comparison.
- [E2E Matrix](../e2e-acceptance-matrix.md): 40/40 under stated conditions. [Agent
  Evaluation](g8-assessment.md): 694/720; verify actual delivery by ID and task status,
  especially after response loss.

## Operational limits

Verified on SP 20.4.0, schema 4. Never reset the Web profile: with 20 writers a new device can
encounter a conflict even after a successful read. Bidirectional cloud sync was verified for a
returning client. Seven cascades require an exclusive writer and one-use confirmation; the
flag does not lock other clients out of the server. Batches can partially succeed. Never run
two independent copies of the state directory. A restored timer for time already logged may
need manual reconciliation. Changes to shared task settings and board order were tested only
in the lab.
