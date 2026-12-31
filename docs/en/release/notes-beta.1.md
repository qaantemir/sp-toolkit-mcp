# supersync-mcp 1.0.0-beta.1 · local build

[Русский](../../ru/release/notes-beta.1.md) · [Documentation](../README.md)

**NO-GO for stable.** Archive `supersync-mcp-1.0.0-beta.1.tgz`, SHA-256
`427c6512e5f507280d41d22cce9d51b2df75bfca3913d3fc556a674b2e522aee`. Node.js ≥24, Super
Productivity 20.4.0, schema 4. The package is not published.

## Installation into a separate directory

From the artifacts catalog perform:

```sh
sha256sum -c SHA256SUMS
npm install --ignore-scripts --no-audit --no-fund --prefix ./local ./supersync-mcp-1.0.0-beta.1.tgz
./local/node_modules/.bin/supersync-mcp --version
```

For stdio use the absolute path to the installed executable file. Start with `read-only`.
Before updating, stop writers, verify the queue and timer, and save a copy of the state
directory. A stale copy after operation delivery cannot be considered a safe rollback.

## Changes and limitations

- Clarified limits on the task archive, habits and plugins in the descriptions of reduced
  profiles. Permissions and toolset composition remain unchanged. [Results of 720
  attempts](g8-assessment.md) pertain to the previous archive `999353d5`, not to this build.

- `archive_task` explicitly requires pausing after preview and waiting for a new user message.
  Diagnosis explains the unavailability of authentication credentials. Operator consent
  verification remains the client's responsibility.

- Without a group `recurrence`, the description of `get_task` explains that `repeatCfgId` does
  not indicate the recurrence interval or the pause status.

- Profiles report the absence of attachment management. The `update_task` operation allows
  explicitly requested edits to the description. Seven cascade operations without
  single-author confirmation are marked as available only for preview. Suggestions do not
  guarantee agent selection.

- `search_tasks` and `list_projects` indicate the absence of individual notes and task
  archives depending on available groups. `get_task` distinguishes between task descriptions
  and individual notes in profiles without `notes`.

- `minimal` received only `list_projects` from the projects group. This is a summary read,
  including names of archived projects. For previous visibility, use `custom` with
  `tasks,subtasks,planner,sync`.

- Task search reports availability of habits in the current profile. In descriptions, project
  and board are separated, moves between projects and backlog are indicated.

- Profiles `full`, `standard`, `minimal`, `custom`, CLI diagnostics, and one-time plans for
  seven cascades. Single-writer confirmation does not constitute server locking.
- Timer protection after recovery, explicit weekdays for new recurrences.
- Menu tree and changes to the project name or visibility are reproduced in both orders.
  Concurrent renamings remain a conflict.
- Autonomous writing by agents is not verified. In the previous Hermes pilot, unavailable
  actions were replaced with other permitted entries. The profile restricts access to tools
  but does not recognize the user's intent.
- See the [readiness matrix](beta-readiness.md) for outstanding checks.
