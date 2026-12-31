# Providers, Plugins, and Reminders · SP 20.4.0, schema 4

[Русский](../../ru/research/integrations.md) · [Documentation](../README.md)

Revision `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8` has been verified.
[Module](../../../src/integrations.ts) operates with the already acquired SuperSync state. It
does not connect to providers, does not launch plugins, and does not deliver notifications.
The verification is synthetic: sources, NgRx, and requests. Independent verification of these
transitions against SP Web and the cloud is not included in this study.

## Public projections

For lists — `limit` (1–100, default 20) and `offset` (from 0). Example: `list_plugins` with
`{"limit":10,"offset":0}`. Statistics accepts `{}`.

|Request|Function|Result|
|---|---|---|
|`list_issue_providers`|`issueProviderRows`|`id`, `issueProviderKey`, `isEnabled` in order `ids`. For `plugin:…` the category `PLUGIN` is returned.|
|`list_plugins`|`pluginMetadataRows`|`id`, `isEnabled` in the order of metadata entries. This is the user's saved selection, not a list of currently running plugins.|
|`get_plugin_storage_stats`|`pluginUserDataSummary`|`entries` — number of entries; `plugins` — number of different owners before the first `:`. The owner may be missing from metadata.|
|`list_legacy_reminders`|`legacyReminderRows`|`id`, `type` (`TASK` or `NOTE`), `relatedId`, `remindAt` from the legacy snapshot array. The reference may be stale.|
|`list_reminders`|`reminderRows`|`taskId`, `kind` (`schedule` or `deadline`), `remindAt` in Unix ms. Scheduled times first, then deadlines, in task order within each group.|

Projections exclude settings, addresses, local paths, search expressions, reminder names,
keys, and storage content. Even the plugin key suffix is arbitrary user text. Specifying a key
or field for extraction is not supported. Identifiers are limited to `A–Z a–z 0–9 _ -`, up to
255 characters; prototype names, `null`, and `undefined` are excluded. Public IDs additionally
exclude characteristic credential formats and continuous alphanumeric segments of 28
characters or more. This is already more stringent than [SP manifest verification][manifest].
A missing slice is represented as `MISSING_SLICE`, incorrect format as `SNAPSHOT`, broken
relationships or indexes as `REFERENCE`. Empty arrays and missing slices are distinguished.

## Incoming Operation Contract

In the [registry][registry], `issueProvider` uses an `ids` + `entities` adapter, while
`pluginMetadata`, `pluginUserData` and `reminders` are separate arrays. See [snapshot
models][models], [validators][validators] and the [HTTP schema][http]. Names were checked
against [ActionType][types], codes against [OpType][ops]. [Capture][capture] moves action
properties except `type` and `meta` into `actionPayload`. For these actions [the
`entityChanges` list is empty][changes]. The first element of `entityIds` becomes `entityId`.
A single operation allows either no `entityIds` or an array containing only its own ID. Bulk
operations require the exact ordered list of 1–1000 unique IDs, even for one provider.

`applyIntegration` performs verification of unencrypted metadata against the decrypted
payload. It checks the exact envelope, allowed fields, references, and the complete state
after invoking the original reducer with the [replay metadata][converter]. Errors `DELTA`,
`UNSUPPORTED`, `REFERENCE`, `REDUCER` do not include input values. Unknown transitions,
arbitrary patches, LWW, and side delta changes are not permitted.

|Action|Entity / code|Supported format|
|---|---|---|
|`[IssueProvider/API] Add IssueProvider`|`ISSUE_PROVIDER / CRT`|New `issueProvider.id`; only modern plugin provider with agreed `pluginId`, key, and opaque `pluginConfig` object.|
|`[IssueProvider/API] Update IssueProvider`|`ISSUE_PROVIDER / UPD`|`issueProvider: {id, changes}`; non-empty subset of common typed fields, without changing ID, type, or connection configuration.|
|`[IssueProvider/API] Sort IssueProviders First`|`ISSUE_PROVIDER / MOV`|Issue providers from `ids` move to the beginning of the list in the specified order. The rest maintain their relative order.|
|`[Task Shared] deleteIssueProvider`, `deleteIssueProviders`|`ISSUE_PROVIDER / DEL`|`issueProviderId` or `ids`, `taskIdsToUnlink: []`. Only when no active task or task in either archive references the provider.|
|`[Plugin] Upsert Metadata`, `[Plugin] Upsert User Data`|`PLUGIN_METADATA`, `PLUGIN_USER_DATA` / `UPD`|`pluginMetadata: {id, isEnabled}` or `pluginUserData: {id, data}`. Full replacement in place or append.|
|`[Plugin] Delete Metadata`, `[Plugin] Delete User Data`|same / `DEL`|`pluginId` — exact existing ID in the corresponding array. For data this may be a composite key.|
|`[Task Shared] clearDeadlineReminder`|`TASK / UPD`|`taskId` of an existing task with `deadlineRemindAt`. Only removes this specific reminder.|

### Compatibility boundaries

- **Providers.** [Creators][provider-actions], [model][provider-model] and
  [reducer][provider-reducer] distinguish between addition, partial updates, and sorting. The
  indexes, `defaultProjectId`, `defaultTagIds`, and `issueProviderId` of active tasks are
  verified. Unlike the [SP validator][forward], this module accepts only known keys and a
  limited format `plugin:…`. For built-in providers, headers and common update fields are
  available, such as [search anchoring][pin]. Creating a built-in provider, [saving the entire
  form][editor], transitioning from the old format via `withPluginShape`, and modifications to
  `pluginConfig` are excluded. Configuration changes may include [calendar actions][calendar].
  For deletion, [creators][delete-actions] provide a hint, but the [meta-reducer][unlink]
  additionally scans active tasks of the receiver, and the [handler][archive] triggers
  [unbinding from archive][archive-tasks]. Thus, even an empty hint does not allow skipping
  these checks. Cascaded deletions require implementation and verification of both parts of
  the cascade. A local [OAuth effect][oauth] does not generate additional synchronization
  operations.
- **Plugins.** [Models][plugin-model], [creators][plugin-actions] and reducers of
  [metadata][plugin-meta] and [data][plugin-data] do not merge entries. [Key][keys] —
  `pluginId` or `pluginId:key`; colons inside `key` are allowed. [Service][persist] removes
  each key individually. The string is transferred as-is, without calling the [codec][codec],
  unpacking, or interpretation. The statistics request reads only identifiers. Client-side
  [hook][hook] observes a state slice but does not generate operations itself.
- **Reminders.** For the [old model][legacy], the [reducer][legacy-reducer] processes only
  `loadAllData`. A standalone `REMINDER` is not confirmed as a regular delta.
  [Migration][migration] of the old copy is separate from replay. The [service][reminders]
  collects reminders via [two selectors][selectors] for unfinished tasks in non-archived
  projects; tasks may have both types. Delivery settings and local window suppression are not
  taken into account here. [Deadline reminder cancellation][clear] goes through the
  [meta-reducer][deadline]. The [effect of completion][done] may generate a separate action;
  it is not possible to create it independently during replay of completion.

Connection settings, migration of the old database, and plugin data management are performed
in the original SP. If the journal exceeds the specified boundaries, reading stops: it is
impossible to continue from the skipped event.

## Integration and verification

- [Generator][generator]: `issueProvider: 'issue/store/issue-provider'`,
  `pluginMetadata: '../plugins/store/plugin-metadata'`,
  `pluginUserData: '../plugins/store/plugin-user-data'`. Deadline reminders are already
  handled by `taskSharedDeadlineMetaReducer`. A delta reducer for the legacy array is not
  required.
- [State](../../../src/state.ts): `validateIntegrations(s)` during validation, `integrationTypes`
  and `applyIntegration` during replay. For the index of the
  [catalog](../../../scripts/catalog.mjs) — `integrations`.
- [Factory](../../../test/examples.ts): `issueProvider: group()`, `pluginMetadata: []`,
  `pluginUserData: []`, `reminders: []`. [Requests](../../../src/queries.ts) use `page` and
  `list` for lists, `{}` for statistics.
- Verification of AST for ten names, `entityType`, ID paths, operation code, and `isBulk`
  against pinned creators yielded 10/10 matches. [Tests](../../../test/integrations.test.ts) lose
  synthetic operations through the dispatcher and verify rejections, hidden field
  preservation, cascade boundaries, and public results. Local run without build:
  `node_modules/.bin/vitest run --no-cache test/integrations.test.ts test/queries.test.ts test/sessions.test.ts`.

[registry]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/entity-registry.ts#L246-L346
[models]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/model/model-config.ts#L49-L140
[validators]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/validation/validation-fn.ts#L159-L196
[http]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/supersync-http-contract.ts#L56-L77
[types]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/action-types.enum.ts
[ops]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/sync-core/src/operation.types.ts#L5-L10
[capture]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L264-L346
[changes]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262
[converter]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L403-L430
[forward]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/validation/validation-fn.ts#L59-L114
[provider-actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/store/issue-provider.actions.ts#L9-L63
[provider-model]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/issue.model.ts#L145-L262
[provider-reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/store/issue-provider.reducer.ts#L344-L438
[editor]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/dialog-edit-issue-provider/dialog-edit-issue-provider.component.ts#L260-L283
[pin]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue-panel/issue-provider-tab/issue-provider-tab.component.ts#L236-L260
[calendar]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/calendar-integration/time-block/time-block-sync.effects.ts#L249-L261
[delete-actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L574-L597
[unlink]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/issue-provider-shared.reducer.ts#L17-L75
[archive]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L481-L506
[archive-tasks]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/task-archive.service.ts#L506-L533
[oauth]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/oauth/plugin-oauth-lifecycle.effects.ts#L47-L104
[manifest]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/util/validate-manifest.util.ts#L29-L41
[plugin-model]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-persistence.model.ts#L25-L53
[plugin-actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/store/plugin.actions.ts
[plugin-meta]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/store/plugin-metadata.reducer.ts
[plugin-data]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/store/plugin-user-data.reducer.ts
[keys]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/util/plugin-persistence-key.util.ts#L16-L44
[persist]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-user-persistence.service.ts#L280-L311
[codec]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/util/plugin-data-codec.ts#L115-L140
[hook]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-hooks.effects.ts#L398-L435
[legacy]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/reminder/reminder.model.ts
[legacy-reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/reminder/store/reminder.reducer.ts
[migration]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/reminder/migrate-legacy-task-reminders.util.ts
[reminders]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/reminder/reminder.service.ts#L88-L116
[selectors]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.selectors.ts#L1075-L1091
[clear]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L404-L412
[deadline]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-deadline.reducer.ts#L176-L192
[done]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-reminder.effects.ts#L104-L146
[generator]: ../../../scripts/reducers.mjs
