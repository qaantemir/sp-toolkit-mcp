# 12. Проверка совместимости с Super Productivity

[English](upstream-compatibility.md) · [Документация](README.ru.md)

В SP 20.4.0 [изменения проекта](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.ts#L154)
меняют название и признак скрытия в сущности проекта. [Обновление дерева](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/menu-tree/store/menu-tree.reducer.ts#L147)
записывает отдельный срез. Поэтому входящее дерево может не видеть
переименование (строго `changes.title`) и `Toggle hide from menu`.
Создание, архивирование и удаление проекта по-прежнему должны быть
учтены в часах дерева. При обратном порядке название и видимость могут
не учитывать конкурентное изменение меню, но должны учитывать предыдущие
изменения данных, в том числе другие переименования.

[Матрица](upstream-matrix.ru.md) · [Каталог действий](research/operation-catalog.ru.md) ·
[ADR](architecture.ru.md)

[Workflow](../.github/workflows/upstream.yml) по понедельникам в 06:17 UTC проверяет HEAD основной ветки официального SP. В Actions → Upstream compatibility → Run workflow можно указать ветку, тег или SHA. Код кандидата не запускается. Нужен только доступ на чтение публичного Git; SuperSync и секреты не используются.

Локально (Node 24.2+ или 26, Git, отдельный checkout SP с обоими коммитами):

```sh
node --test test/upstream.node.mjs
# Для shallow checkout при отсутствии базы:
git -C /path/to/sp fetch --no-tags --depth=1 origin 6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8
node scripts/upstream.mjs /path/to/sp
```

Сравниваются деревья закреплённого коммита и HEAD, без локальных правок. JSON в stdout и артефакте `upstream-report.json` содержит оба SHA и изменённые пути по первой подходящей группе. `compatible` (код 0) означает отсутствие изменений в области проверки. `review-required` (код 1) блокирует автоматический вывод о совместимости даже при изменении комментария. Ошибка Git или отсутствие отчёта — проверка не состоялась.

При расхождении изучить diff обоих SHA, сверить версии, миграции, HTTP, E2EE, часы и форматы
действий с каталогом, проверить reducers, meta-reducers и effects. Добавить позитивные и
отказные fixtures, сравнить холодный и инкрементальный replay с оригинальным SP, пройти
[локальные проверки](testing.ru.md). Только после подтверждения обновлять SHA согласованно в
checker, workflow, генераторах каталога и reducers, пересобрать производные файлы и обновить
матрицу. Workflow сам не меняет pin и не подтверждает поддержку новой версии.
