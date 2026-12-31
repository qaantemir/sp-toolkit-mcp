# Матрица совместимости upstream

[English](../en/upstream-matrix.md) · [Документация](README.md)

[Методика и команды](upstream-compatibility.md) · [Функциональные
ограничения](features.md)

|Кандидат|Схема|Статическая проверка|Основание|
|---|---|---|---|
|[SP 20.4.0](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8)|4|compatible, база совпадает с HEAD|Локальный запуск checker; независимые проверки — [отчёт](readiness-report.md)|
|Синтетический коммит README|4|compatible|[Тест](../../test/upstream.node.mjs)|
|Синтетическое повышение схемы и новое действие|5|review-required: schema, actions|[Тест](../../test/upstream.node.mjs)|
|Текущая основная ветка SP|не проверена|нет результата до запуска CI|Смотреть SHA в артефакте конкретного запуска|

|Группа|Что отслеживается|
|---|---|
|schema|`packages/shared-schema/`, включая версии, миграции и HTTP-контракты|
|sync|`packages/sync-core/`, `packages/sync-providers/`, включая E2EE|
|server|`packages/super-sync-server/`: src, prisma, package.json|
|replay|`src/app/op-log/`, `src/app/root-store/`, включая реестр meta-reducers|
|actions, reducers, effects, domain|Остальные `.ts` в `src/app/`, включая модели и вспомогательные функции|
|dependencies|Корневые package.json, package-lock.json, pnpm-lock.yaml, yarn.lock|

Учитываются добавления, удаления и изменения; перенос виден как удаление и добавление. Исключены `*.spec.ts`. За пределами указанных путей изменения не обнаруживаются. Проверка по путям не определяет семантическую совместимость payload или поведение развёрнутого сервера.
