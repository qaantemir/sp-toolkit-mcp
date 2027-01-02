# Publishing to npm and GitHub

[Русский](../../ru/release/process.md) · [Documentation](../README.md)

## Subsequent stable releases

Before merging, update the English and Russian changelogs, installation and
[client examples](../clients.md), release notes, indexes, [roadmap](../roadmap.md),
feature limits and upgrade guidance. Review translations and new evidence;
never carry forward a previous release's test results as new ones.
Regenerate with `npm run docs` and `node scripts/matrix.mjs`, inspect the diff,
then run `npm run docs:check` and the public API tests. After publication record
the release links and actual verification results in [history](../implementation-progress.md).

`1.0.0` is already public. The manual first-release procedure below is historical.
Submit a PR with the new version, lockfile, both READMEs and
`docs/{en,ru}/release/notes-<version>.md`. Update both indexes. `main` requires
resolved conversations and green `contract (24)`, `contract (26)` and `secrets`
checks. Force pushes and deletion are blocked, as are changes to existing `v*` tags.

One-time npm owner setup (confirm with 2FA):

```sh
npm trust github sp-toolkit-mcp --repository qaantemir/sp-toolkit-mcp --file release.yml --environment npm-publish --allow-publish
```

In Actions → Prepare release files, choose `main`. Leave `version` blank to
build only. To release, enter the new stable version without `v`. The workflow
builds the bilingual notes and bundle, runs a dry run and all 23 Web profiles.
Review the commit, files and checksums before approving `npm-publish`.
The workflow publishes via OIDC, compares the public npm archive, checks the
CLI and creates the matching GitHub release. If npm succeeds but a later step
fails, verify the registry and finish GitHub manually with the same bundle.
Never republish a version or move a tag.

## First release archive

These steps are for the owner after a separate decision to publish. You need Git, GitHub CLI
authenticated with github.com, Node.js 26, npm 11.20.0, Gitleaks 8.28.0 and `sha256sum`. Run
the blocks in one Bash session. Replace **placeholders** in angle brackets. Start only in the
single working `sp-toolkit-mcp` repository on `main`. Never push the original
development tree and its history.

## 1. Verify the local copy

```bash
set -euo pipefail
export NODE_TLS_REJECT_UNAUTHORIZED=1 npm_config_strict_ssl=true
cd '<path-to-sp-toolkit-mcp>'
git rev-parse --show-toplevel
git status --short --branch
git remote -v
git log --all --oneline --decorate
git for-each-ref --format='%(refname) %(objectname)'
git fsck --full
test "$(git branch --show-current)" = main
test -z "$(git status --porcelain)"
test -z "$(git remote)"
test "$(git for-each-ref --format='%(refname)')" = refs/heads/main
git rev-list --count --all
rev=$(git rev-parse HEAD)
git rev-parse HEAD^
test "$(git diff --name-only HEAD^ HEAD)" = "$(printf '%s\n' docs/{en,ru}/release/public-release-readiness.md)"
git diff --exit-code HEAD^ HEAD -- . ':(exclude)docs/en/release/public-release-readiness.md' ':(exclude)docs/ru/release/public-release-readiness.md'
gitleaks git --log-opts='--all --full-history' --redact=100 .
bundle="$PWD/dist/release-1.0.0"
(cd "$bundle" && sha256sum -c SHA256SUMS)
grep -Fxq '## English' "$bundle/release-notes.md"
grep -Fxq '## Русский' "$bundle/release-notes.md"
stage=$(mktemp -d)
git archive "$rev" | tar -x -C "$stage"
gitleaks dir --redact=100 "$stage"
unpacked=$(mktemp -d)
tar -xzf "$bundle/sp-toolkit-mcp-1.0.0.tgz" -C "$unpacked"
gitleaks dir --redact=100 "$unpacked"
gitleaks dir --redact=100 "$bundle"
npm ci --ignore-scripts
npm run lint
npm run check
npm run docs:check
sha256sum -c docs/release/api-1.0.sha256
npm test
npm audit
npm run test:pack
cmp sp-toolkit-mcp-1.0.0.tgz "$bundle/sp-toolkit-mcp-1.0.0.tgz"
node scripts/registry-test.mjs
git status --short
test -z "$(git status --porcelain)"
```

Compare `rev` with the handoff record and verify `HEAD^` and **both** SHA-256 values against
the [report](public-release-readiness.md). Only the two reports change in the final commit. Stop and investigate any
difference, new finding or unexpected ref. Fresh clones do not include the bundle.
`node scripts/release-dry-run.mjs` creates a new directory, builds the tgz twice, combines
both release notes and generates CycloneDX with a new timestamp and serial number. Compare
SBOM contents, recompute SHA-256 and update the evidence before replacing the approved bundle.

## 2. Create a GitHub repository

Choose a user or organization where you have permission to create repositories. Do not reuse
an existing repository or automatically add a README, license, `.gitignore` or initial commit.

```bash
owner='<OWNER>'
repo="$owner/sp-toolkit-mcp"
gh auth status
gh repo create "$repo" --public \
  --description 'Independent stdio MCP server for Super Productivity via encrypted SuperSync. Read-only by default, with opt-in writes.'
gh repo edit "$repo" --enable-issues \
  --add-topic mcp,model-context-protocol,super-productivity,supersync,task-management,productivity,opencode,typescript,nodejs
git remote add origin "https://github.com/$repo.git"
git remote -v
test -z "$(git ls-remote origin)"
```

The MIT license is already in `LICENSE`. Keep Issues open for bugs, compatibility,
documentation and feature requests. Optionally enable Discussions → Q&A for questions.

## 3. Before and after the first push

- Settings → Actions → General: allow the GitHub-owned actions in use, grant `GITHUB_TOKEN`
  minimum permissions (read) and prevent Actions from creating or approving PRs. Require
  approval for external contributors’ runs. Do not provide write tokens or secrets to fork
  PRs. Use hosted runners.
- Settings → Security / Code security: enable private vulnerability reporting, secret
  scanning, push protection and Dependabot alerts where available. Check for **Security →
  Report a vulnerability**. Updates do not merge automatically.
- Settings → Environments → `release-review`: allow only `main` and require manual review by
  the owner or a designated reviewer. Prevent self-approval if a second reviewer is available.
  This environment needs no secrets or publishing permissions. [Cloud tests](../live.md) run
  separately. Never add a SuperSync token or password to GitHub.

```bash
test "$(git rev-parse HEAD)" = "$rev"
git push -u origin main:main
test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$rev"
gh repo edit "$repo" --default-branch main
gh run list --repo "$repo" --commit "$rev"
gh workflow run lab.yml --repo "$repo" --ref main -f web=true
gh workflow run upstream.yml --repo "$repo" --ref main -f ref=6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8
gh workflow run release.yml --repo "$repo" --ref main
```

In Actions, check the SHA, logs and successful completion of `check`, the local lab, the
pinned upstream check and the manual build. Approve the `verify` job only after checking the
SHA. Download its artifact to a separate directory, compare the tgz byte for byte and verify
`SHA256SUMS`, the SBOM and release text. Use a single complete bundle for the release. The
scheduled upstream job compares against a moving branch: `review-required` calls for
investigation and does not establish support for a new SP version.

Settings → Rules → Rulesets: protect `main` against deletion and force pushes. Require PRs,
resolution of conversations and passing `contract (24)`, `contract (26)` and `secrets` checks
(select the actual names after the first run). For teams require independent review.
Separately protect `v*` from updates and deletion and restrict tag creation to the release
owner. Do not require manual workflows on every PR.

## 4. Tag and GitHub Release

Set the public name and a verified GitHub noreply address locally for tag metadata. Verify
that the address is not personal. Use a signed tag (`-s` instead of `-a`) if you have a
verifiable signing setup.

```bash
git config --local user.name '<PUBLIC_NAME>'
git config --local user.email '<GITHUB_NOREPLY_ADDRESS>'
test "$(git rev-parse HEAD)" = "$rev"
test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$rev"
test -z "$(git ls-remote origin refs/tags/v1.0.0)"
git tag -a v1.0.0 "$rev" -m 'sp-toolkit-mcp 1.0.0'
test "$(git rev-parse 'v1.0.0^{commit}')" = "$rev"
git cat-file -p v1.0.0
git cat-file -p v1.0.0 | gitleaks stdin --redact=100
gitleaks git --log-opts='--all --full-history' --redact=100 .
git push origin refs/tags/v1.0.0
(cd "$bundle" && sha256sum -c SHA256SUMS)
gh release create v1.0.0 --repo "$repo" --verify-tag --draft \
  --title 'sp-toolkit-mcp 1.0.0' --notes-file "$bundle/release-notes.md" \
  "$bundle/sp-toolkit-mcp-1.0.0.tgz" "$bundle/SHA256SUMS" "$bundle/sbom.cdx.json"
gh release view v1.0.0 --repo "$repo"
```

Manually verify the name, tag, description, three attachments, and check results. Only after
the draft is approved:

```bash
gh release edit v1.0.0 --repo "$repo" --draft=false --latest
```

## 5. Verify installation after publication

```bash
fresh=$(mktemp -d)
gh release download v1.0.0 --repo "$repo" --dir "$fresh"
cmp "$bundle/SHA256SUMS" "$fresh/SHA256SUMS"
url=$(gh release view v1.0.0 --repo "$repo" --json assets \
  --jq '.assets[] | select(.name == "sp-toolkit-mcp-1.0.0.tgz") | .url')
test -n "$url"
(
  cd "$fresh"
  sha256sum -c SHA256SUMS
  npx --yes --ignore-scripts --package="$url" -- sp-toolkit-mcp --version
  npm install --ignore-scripts ./sp-toolkit-mcp-1.0.0.tgz
  ./node_modules/.bin/sp-toolkit-mcp compatibility
)
```

Expect version `1.0.0`. Put the **actual** `$url` in the [client example](../clients.md). With
synthetic data check `config check`, `doctor`, 52 tools in `full/read-only` and `sync_status`.
These network steps require a published release.

## 6. npm requires a separate future decision

The name is not reserved. First check `npm whoami`, `npm view sp-toolkit-mcp` and your right to
the name. The package is publishable. Verify 2FA or Trusted Publishing and compare the
archive and SBOM with `SHA256SUMS` and the release report. Use the same reviewed archive
for npm and GitHub. A dry run neither reserves the name nor proves publishing rights.

```bash
npm publish --dry-run --ignore-scripts --access public '<approved-npm-archive.tgz>'
# Only with separate approval from the owner:
npm publish --ignore-scripts --access public '<approved-npm-archive.tgz>'
npx --yes --ignore-scripts --package=sp-toolkit-mcp@1.0.0 -- sp-toolkit-mcp --version
```

The original 1.0.0 workflows were build-only.
