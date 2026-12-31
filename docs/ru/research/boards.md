# Доски и панели SP 20.4.0

[English](../../en/research/boards.md) · [Документация](../README.md)

Сверено с `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`. В [реестре][registry] `BOARD` —
массив `boards.boardCfgs`. В [creators][actions] доска и её панели используют общее
пространство ID. [OperationLogEffects][capture] сохраняет `actionPayload` без `type` и
`meta`, `entityChanges: []`, для сортировки — `entityIds: ids`, `entityId: ids[0]`.
Для одиночного действия MCP проверяет `entityId` и, если передан, `entityIds: [entityId]`.

| `[Boards] …` | Код, ключ | `actionPayload` и результат [reducer][reducer] |
|---|---|---|
| `Add Board` | CRT, `board.id` | `{board}` — добавление в конец. |
| `Update Board` | UPD, `id` | `{id, updates}` — только изменённые поля доски. Для существующих панелей сохраняется текущий порядок карточек. |
| `Remove Board` | DEL, `id` | `{id}` — удаление представления, задачи остаются. |
| `Update Panel Cfg` | UPD, `panelCfg.id` | `{panelCfg}` — проверенное **отсутствие изменения**. Только входящее действие. |
| `Update Panel Cfg TaskIds` | UPD, `panelId` | `{panelId, taskIds}` — замена подсказок ручного порядка одной панели. |
| `Sort Boards` | MOV, `ids[0]` | `{ids}` — указанные доски в заданном порядке; в replay неуказанные сохраняются в конце. |

## Почему заголовок меняет `Update Board`

Для `Update Panel Cfg` есть creator, но [обработчик закомментирован][inactive].
В этом SHA нет отдельного effect или meta-reducer, который применял бы `panelCfg`.
[Replay MCP](../../../src/boards.ts) проверяет тип, ID существующей панели, строгую
[форму][model] и новые ссылки на задачи, проекты и теги. Допустимы отсутствие
`projectIds` и устаревшее `sortByDue: 'off' | 'asc' | 'desc'`. Уже сохранённые
устаревшие ссылки могут остаться. Затем запускается оригинальный reducer и сверяется
неизменность всего состояния, даже если получены другие заголовок и порядок карточек.
Неизвестные поля, дубли ID и дополнительные изменения не принимаются.

[Редактор][editor] при изменении заголовка отправляет `Update Board` с ID **доски**
и `updates: {panels}`. [getViewUpdates][updates] передаёт все панели с актуальными
`taskIds` для совместимости со старыми получателями. В этом SHA [keepStoredTaskIds][order]
защищает от перезаписи более свежего порядка карточек (#11388).

## Контракт MCP

- `list_boards {}` сохраняет прежний результат `id, title, cols, panelCount`.
  При `{"includePanels":true}` добавляется `panels: [{id,title}]` в порядке отображения.
  Заголовки хранятся как текст или ключи перевода. Фильтры, `taskIds` и дополнительные
  поля не выдаются. Действуют пагинация 1–100 досок и лимит ответа 64 КиБ.
- `rename_board_panel {"expectedSeq":7,"id":"mcp-board-b","panelId":"mcp-board-b-TO_DO","title":"В работе"}`
  меняет один заголовок (1–500 символов). Допустима двухколоночная доска MCP, где от
  шаблона отличаются только заголовки и ручной порядок карточек. Неизвестные поля даже
  соседней панели блокируют отправку. Возвращается ID доски.
- `reorder_boards {"expectedSeq":8,"ids":["b","a"]}` — пример для двух досок.
  Как [боковое меню SP][sort], команда передаёт **весь** порядок: 2–[1000][limit]
  уникальных ID без пропусков и новых досок. Возвращается первый ID нового порядка.
  При чтении нескольких страниц нужен один и тот же `seq`.
- Обе команды требуют `read-write` и свежий `expectedSeq`. Подтверждение:
  `data: {status:"confirmed", id, operationId}`. Повтор текущего значения — `CONFLICT`;
  неверная форма — `INVALID_PARAMS`, неизвестная доска при правке — `NOT_FOUND`,
  чужая панель или несовпадение состава досок — `REFERENCE`, нестандартная структура
  при правке — `UNSUPPORTED`. Проверка `expectedSeq` локальная, не серверный CAS.
- `rename_board` и `delete_board` по-прежнему требуют исходный шаблон. Сначала
  восстановить заголовки `F.BOARDS.DEFAULT.TO_DO` и `F.BOARDS.DEFAULT.DONE`; ручные
  `taskIds` должны быть пусты. Удаление требует точного названия, отсутствия привязки
  стартовой страницы и `SP_ALLOW_DESTRUCTIVE_OPERATIONS=true`.

## Проверки и подключение SDK

[Unit](../../../test/boards.test.ts) проверяет replay с `vendor/reducers.js`, состав операции,
сохранение скрытых полей и порядок, отказ при подмене и сценарий очистки на синтетическом
состоянии. Это не свидетельство прохождения SDK через stdio, Web или облака.

[boardCycle](../../../test/boards.mjs) без `reorder` сохраняет старый сценарий. Для
расширенного цикла в `test/domains.mjs` требуется отдельный вызов `call`: общий `write`
проверяет владение **всеми** `args.ids`, а неизменный префикс может включать доски SP.
Перед отправкой сверяются текущий список и принадлежность двух переставляемых ID.

```js
await boardCycle({
  run, write, read,
  reorder: async (ids) => {
    const { items, total } = await read('list_boards', { limit: 100 });
    const current = items.map((b) => b.id);
    const pair = current.slice(-2).reverse();
    if (total !== current.length || pair.length !== 2 || !pair.every((id) => owned.has(id)) ||
        !isDeepStrictEqual(ids, [...current.slice(0, -2), ...pair])) throw Error('OWNER');
    const r = await call('reorder_boards', { expectedSeq: seq, ids });
    if (r.seq !== seq + 1 || r.data.status !== 'confirmed' || r.data.id !== ids[0])
      throw Error('ACK');
    seq = r.seq;
    if (await verify(seq, 'reorder_boards', pair, owned) !== undefined) throw Error('STALE');
    return r.data.id;
  },
});
```

Цикл требует полную исходную страницу и место для двух досок. Меняются местами только
две новые доски в конце списка. В `finally` сверяется ожидаемая проекция, возвращается
исходный заголовок, удаляются только объекты по полученным ID с точным подтверждением
названий. После каждого удаления проверяется весь список, в конце — равенство исходному.
При посторонней правке или неоднозначном результате очистка останавливается.
Для независимой проверки сравнить `boards.boardCfgs` в SP до и после каждого шага,
включая `panels` и `taskIds`, и повторить чтение с холодного старта.

[registry]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/entity-registry.ts#L309-L315
[actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/store/boards.actions.ts#L6-L83
[capture]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346
[reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/store/boards.reducer.ts#L159-L263
[inactive]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/store/boards.reducer.ts#L189-L220
[model]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/boards.model.ts#L22-L93
[editor]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/board-edit/board-edit.component.ts#L50-L66
[updates]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/view-editor/view-editor.util.ts#L691-L726
[order]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/store/boards.reducer.ts#L15-L33
[sort]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/core-ui/magic-side-nav/nav-view-group/nav-view-group.component.ts#L106-L116
[limit]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/supersync-http-constants.ts#L8
