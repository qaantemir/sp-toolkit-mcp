# Maintainer guide

[Русский](../ru/maintainer.md) · [Documentation](README.md)

## Routine review

- Review `gh pr list` and `gh pr checks <number>`. Require `contract (24)`,
  `contract (26)` and `secrets` on an up-to-date branch. Resolve conversations
  before merging. Review workflow changes before approving external runs.
- Weekly, check Dependabot and [upstream compatibility](upstream-compatibility.md).
  Keep Angular core and compiler at the same version. Check action pins against
  upstream tags. Run `npm ci --ignore-scripts --strict-peer-deps`, `npm audit`,
  `npm run test:pack` and `node scripts/release-dry-run.mjs`. Review the SBOM.
  Follow [domain tests](testing.md) for runtime changes.
- Review Dependabot and secret scanning alerts in **Security**. Keep push
  protection and private reporting enabled. Follow the [security policy](../../SECURITY.md).
  The default Actions token is read-only. Never give PR jobs production credentials.

## Repository protection

The GitHub CLI must be authenticated as a repository administrator. From a
trusted checkout of reviewed `main`, run `npm run rulesets`. It reads GitHub
and exits nonzero on drift or API errors. Review the differences against
[main](../../.github/rulesets/main.json) and [release tags](../../.github/rulesets/release-tags.json).
Submit intentional changes through a PR. After merging, run:

```sh
npm run rulesets -- --apply
npm run rulesets
```

The command targets only `qaantemir/sp-toolkit-mcp` on GitHub.com. It creates
missing rulesets or replaces matching names, including bypass lists. It never
deletes other rulesets. A rename can leave the old rule active. If only one
update succeeds, inspect both rules again. To roll back, revert the JSON via
PR and reapply. GitHub does not apply the JSON on push.

## Publishing

Follow the [release procedure](release/process.md). Separately verify that the
`npm-publish` environment allows only `main` and requires owner approval,
and npm trusts `release.yml` with that environment. Ruleset sync does not
manage these settings. Never move an existing release tag.
