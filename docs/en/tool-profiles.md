# Tool profiles

[Русский](../ru/tool-profiles.md) · [Documentation](README.md)

The server reads the profile at startup. After changing it, restart MCP and refresh the
client’s tool list.

| `SP_TOOL_PROFILE` | Groups |
|---|---|
| `full` (default) | All 13 groups |
| `minimal` | `tasks`, `subtasks`, `planner`, `sync` and only `list_projects` from `projects` |
| `standard` | `minimal` plus `projects`, `tags`, `notes`, `recurrence`, `time_tracking` |
| `custom` | Only groups named in `SP_TOOL_GROUPS` |

The `search_tasks` description in `tools/list` depends on whether `habits` is available.
Without it, the description explains the profile limit; with it, the description points to
`list_habits`. In both cases the search covers active task titles and descriptions across all
projects, including the backlog. An empty result does not rule out a habit with that name. If
several tasks have the same title, ask which project the user means.

`minimal` and `standard` cannot manage attachments and links. In `custom` these belong to
`workspace`. If an operation is unavailable, explain the limitation. Do not change another
field or object instead. If the user explicitly asks to put a URL in a task description and
writes are allowed, use `update_task` with `notes`. This edits text; it does not add an
attachment. Tool hints do not guarantee model behavior.

Without `recurrence`, a task’s `repeatCfgId` is still a reference to a rule. It cannot tell
you the repeat interval or whether the rule is paused.

In `minimal`, the descriptions of `search_tasks` and `list_projects` warn that standalone
notes and the task archive are unavailable. `standard` includes notes but not the archive. In
`custom`, these hints depend on `notes` and `archive`. A task description is not a standalone
note. Sync restore points cannot restore individual tasks. Without the `notes` group the
`get_task` description clarifies that its `notes` field contains the task’s own description.

Example: tasks and notes with sync checks enabled:

```dotenv
SP_TOOL_PROFILE=custom
SP_TOOL_GROUPS=tasks,notes,sync
SP_MODE=read-only
```

For `custom`, supply a nonempty comma-separated list. Spaces around names are allowed. An
unknown profile, an unknown, empty or repeated group, or `SP_TOOL_GROUPS` outside `custom`
causes `CONFIG` before connection.

| Group | Scope |
|---|---|
| `tasks` | Tasks, bulk operations, preparing, rebasing and canceling a draft task |
| `subtasks` | Creating, moving, converting and showing or hiding subtasks |
| `planner` | Today, calendar, scheduling, deadlines and reminders |
| `projects` | Projects and backlog |
| `tags` | Tags and assignments |
| `notes` | Notes |
| `recurrence` | Recurrence rules and occurrence generation |
| `time_tracking` | Time, timer, sessions, worklog, statistics, metrics and focus sessions |
| `habits` | Habits and history |
| `archive` | Task archive and restoration |
| `sync` | Synchronization, queue, conflicts and diagnostics |
| `workspace` | Menus, boards, sections and attachments |
| `settings` | Providers, plugins and task settings |

The [tool-to-group mapping](../../src/profiles.ts) applies to both `tools/list` and `tools/call`.
A direct call outside the profile returns `UNKNOWN_TOOL` before network access. Profiles
restrict commands, not data fields. The usual `SP_MODE`, `SP_ALLOW_DESTRUCTIVE_OPERATIONS` and
`SP_EXCLUSIVE_WRITER` rules apply to writes.

With an operation ID, `sync_push` and `sync_now` also check the stored command. In `minimal`,
before creating or preparing a task call `list_projects` and check every page (`offset`,
`limit`, `total`). The response includes IDs, names and flags, including archived projects.
Use the `projectId` of the only matching active project. If there are no matches or several
projects have the same name, ask for clarification. Never guess an ID. `get_project` and other
`projects` commands return `UNKNOWN_TOOL` even with destructive and exclusive permissions.
`custom` does not inherit this exception. `minimal` has 19/54/57/57 tools in RO/RW/D/X.

For example, after `prepare_task`, a profile containing only `sync` can see the queue but
submitting `create_task` returns `FORBIDDEN` and keeps the entry. Restore `tasks,sync` and
retry with the same ID. To automatically generate the next occurrence when a task is
completed, enable `recurrence` along with `tasks`. Otherwise completion can be confirmed with
only a partial result.

`batch_*` and `duplicate_task` belong to `tasks`. In the 1.3 release,
preflight also checks each underlying command: copying children needs `subtasks`,
assigning or removing tags needs `tags`, and planning dates needs `planner`. The separate
`subtasks` group controls hierarchy operations. Ordinary task commands may still accept a
subtask ID if the specific command permits it.

## Connection examples

Replace the sample path with the absolute path to the installed package. Set the connection
variables in the client’s environment. Both examples use read-only mode.

**[OpenCode V2](https://opencode.ai/docs/mcp-servers)** — `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "sp": {
        "type": "local",
        "protocol": "legacy",
        "command": ["node", "/absolute/path/node_modules/.bin/sp-toolkit-mcp"],
        "environment": {
          "SP_SYNC_URL": "{env:SP_SYNC_URL}",
          "SP_SYNC_TOKEN": "{env:SP_SYNC_TOKEN}",
          "SP_ENCRYPTION_PASSWORD": "{env:SP_ENCRYPTION_PASSWORD}",
          "SP_MODE": "read-only",
          "SP_TOOL_PROFILE": "standard"
        }
      }
    }
  }
}
```

**Hermes Agent** — `config.yaml`:

```yaml
mcp_servers:
  sp:
    command: node
    args: [/absolute/path/node_modules/.bin/sp-toolkit-mcp]
    env:
      SP_SYNC_URL: "${SP_SYNC_URL}"
      SP_SYNC_TOKEN: "${SP_SYNC_TOKEN}"
      SP_ENCRYPTION_PASSWORD: "${SP_ENCRYPTION_PASSWORD}"
      SP_MODE: "read-only"
      SP_TOOL_PROFILE: "custom"
      SP_TOOL_GROUPS: "tasks,time_tracking,sync"
```

Check the connection with `/mcps` in OpenCode or `hermes mcp test sp` in Hermes. See the
[client guide](clients.md) for CLI discovery limits. Both examples expose `sync_status` and
`get_worklog`. Only the first exposes `list_notes`.
