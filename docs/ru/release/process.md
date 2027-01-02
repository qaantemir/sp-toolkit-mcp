# Публикация в npm и на GitHub

[English](../../en/release/process.md) · [Документация](../README.md)

## Следующие стабильные выпуски

До слияния обновите на двух языках CHANGELOG, установку и [примеры клиентов](../clients.md),
описание выпуска, оглавления, [план развития](../roadmap.md), ограничения функций
и инструкцию обновления. Проверьте переводы и новые свидетельства; не выдавайте
результаты прежнего выпуска за новые. Пересоберите справочники и матрицы командами
`npm run docs` и `node scripts/matrix.mjs`, проверьте diff, затем выполните
`npm run docs:check` и тесты публичного API. После публикации добавьте ссылки
на выпуск и фактические результаты в [историю](../implementation-progress.md).

`1.0.0` уже опубликована. Ниже сохранена история первого ручного выпуска.
В PR обновите версию, lockfile, оба README и
`docs/{en,ru}/release/notes-<версия>.md`. Обновите оба оглавления.
Для слияния в `main` закройте обсуждения и дождитесь успешных проверок
`contract (24)`, `contract (26)` и `secrets`. Удаление и принудительная
перезапись `main`, изменение и удаление существующих тегов `v*` запрещены.

Однократная настройка владельцем npm (подтвердите через 2FA):

```sh
npm trust github sp-toolkit-mcp --repository qaantemir/sp-toolkit-mcp --file release.yml --environment npm-publish --allow-publish
```

В Actions → Prepare release files выберите `main`. Оставьте `version` пустым
для сборки без публикации. Для выпуска укажите новую стабильную версию без `v`.
Workflow соберёт двуязычное описание и комплект, выполнит пробную публикацию
и проверит все 23 Web-сценария. Перед подтверждением `npm-publish` проверьте
коммит, файлы и контрольные суммы. Workflow опубликует пакет через OIDC,
сверит публичный архив npm, проверит CLI и создаст соответствующий GitHub Release.
Если после успешной публикации в npm следующий шаг завершится ошибкой, проверьте
реестр и завершите выпуск на GitHub вручную с тем же комплектом. Не публикуйте
версию повторно и не переносите тег.

## Архив первого выпуска

Шаги ниже выполняет владелец, когда принято отдельное решение о публикации.
Нужны Git, GitHub CLI с авторизацией на github.com, Node.js 26, npm 11.20.0,
Gitleaks 8.28.0 и `sha256sum`. Выполняйте блоки в одной сессии Bash.
Угловые скобки обозначают **заменяемые значения**.
Начинайте только в единственном рабочем репозитории `sp-toolkit-mcp`, ветка
`main`. Исходное дерево разработки с его историей для push не использовать.

## 1. Проверка локальной копии

```bash
set -euo pipefail
export NODE_TLS_REJECT_UNAUTHORIZED=1 npm_config_strict_ssl=true
cd '<путь-к-sp-toolkit-mcp>'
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

Сверьте `rev` с записью передачи владельцу, `HEAD^` и **оба** SHA-256 с
[отчётом](public-release-readiness.md).
Последний коммит меняет только две версии отчёта. При отличиях, новых находках или других refs
остановитесь и проверьте изменения. В свежем клоне самого комплекта нет.
`node scripts/release-dry-run.mjs` создаёт новый каталог, дважды собирает tgz, объединяет
тексты релиза и генерирует CycloneDX (новые timestamp и serial number). Сравните состав нового
SBOM, пересчитайте SHA-256 и обновите доказательства до замены согласованного комплекта.

## 2. Новый GitHub-репозиторий

Выберите владельца: имя пользователя или организации с правом создания.
Не используйте существующий репозиторий, не добавляйте автоматически README,
лицензию, `.gitignore` или начальный коммит.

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

MIT уже в `LICENSE`. Оставьте Issues для ошибок, совместимости, документации
и предложений. Для вопросов при необходимости включите Discussions → Q&A.

## 3. До первого push и после него

- Settings → Actions → General: разрешить используемые GitHub-owned actions,
  минимальные права `GITHUB_TOKEN` (read), запрет создания/одобрения PR
  через Actions. Требовать одобрения прогонов сторонних авторов, не выдавать
  fork PR write-токены или secrets, использовать hosted runners.
- Settings → Security / Code security: включить private vulnerability reporting,
  secret scanning, push protection и Dependabot alerts при доступности.
  Проверить кнопку **Security → Report a vulnerability**. Автоматического
  слияния обновлений нет.
- Settings → Environments → `release-review`: только `main`, обязательная
  ручная проверка владельцем или назначенным ревьюером. Запретить самоодобрение,
  если есть второй ревьюер. Секреты и права публикации этому окружению не нужны.
  Облачные прогоны — только отдельно по [live.md](../live.md). Не добавляйте
  токен SuperSync или пароль в GitHub.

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

Actions → проверьте SHA, журналы и успешное завершение `check`, локальной
лаборатории, pinned upstream и ручной сборки. Одобрите job `verify` только
после проверки SHA. Скачайте его артефакт в отдельную папку, сравните tgz
побайтно, проверьте его `SHA256SUMS`, SBOM и текст. В релиз берите один
комплект целиком. Плановый upstream сравнивает с движущейся веткой:
`review-required` требует разбора и не доказывает поддержку нового SP.

Settings → Rules → Rulesets: защитить `main` от удаления и force push,
требовать PR, разрешения обсуждений и успешных проверок `contract (24)`,
`contract (26)`, `secrets` (выбрать реальные названия после первого запуска).
Для команды включить обязательное независимое ревью. Отдельно защитить
`v*` от изменения и удаления, право создания оставить выпускающему.
Не назначать ручные workflows обязательными для каждого PR.

## 4. Тег и GitHub Release

Задайте локально публичное имя и подтверждённый GitHub noreply-адрес для
метаданных тега. Проверьте, что адрес не личный. Используйте подписанный
тег `-s` вместо `-a`, если настроена проверяемая подпись.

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

Вручную проверьте имя, тег, описание, три вложения и результаты проверок.
Только после одобрения черновика:

```bash
gh release edit v1.0.0 --repo "$repo" --draft=false --latest
```

## 5. Проверка опубликованной установки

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

Ожидаемая версия `1.0.0`. Подставьте **фактический** `$url` в
[пример клиента](../clients.md). На синтетических данных проверьте
`config check`, `doctor`, 52 инструмента в `full/read-only`, `sync_status`.
Все эти сетевые шаги требуют уже существующей публикации.

## 6. npm — отдельное будущее решение

Имя не зарезервировано. Сначала проверить `npm whoami`, `npm view sp-toolkit-mcp`
и право на имя. Пакет допускает публикацию. Проверьте 2FA или Trusted Publishing,
сверьте архив и SBOM с `SHA256SUMS` и отчётом о выпуске. Для npm и GitHub
используйте один проверенный архив. Пробный запуск не резервирует имя
и не подтверждает право на публикацию.

```bash
npm publish --dry-run --ignore-scripts --access public '<approved-npm-archive.tgz>'
# Только по отдельному решению владельца:
npm publish --ignore-scripts --access public '<approved-npm-archive.tgz>'
npx --yes --ignore-scripts --package=sp-toolkit-mcp@1.0.0 -- sp-toolkit-mcp --version
```

При выпуске 1.0.0 workflows выполняли только сборку и проверки.
