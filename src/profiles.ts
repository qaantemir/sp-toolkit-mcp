import { requireValid } from './state';

const groups = {
  tasks: `list_tasks get_task search_tasks get_inbox create_task update_task complete_task reopen_task
    delete_task move_task reorder_tasks duplicate_task batch_create_tasks batch_update_tasks batch_complete_tasks
    batch_delete_tasks prepare_task rebase_prepared_task cancel_prepared_task`,
  subtasks: `create_subtask move_subtask convert_to_subtask convert_to_main_task set_subtask_visibility`,
  planner: `get_today get_overdue get_upcoming get_planner list_reminders list_legacy_reminders
    set_reminder remove_reminder set_deadline remove_deadline clear_deadline_reminder schedule_task
    unschedule_task reschedule_task plan_for_today remove_from_today reorder_today plan_for_day
    transfer_planner_task reorder_planner`,
  projects: `list_projects get_project get_project_tasks get_project_backlog create_project update_project
    set_project_hidden archive_project unarchive_project complete_project reopen_project delete_project
    reorder_projects reorder_backlog move_all_from_backlog move_to_backlog remove_from_backlog`,
  tags: `list_tags get_tag get_tasks_by_tag create_tag update_tag delete_tag add_tag_to_task
    remove_tag_from_task reorder_tags`,
  notes: `list_notes get_note search_notes create_note update_note delete_note move_note pin_note
    unpin_note reorder_notes`,
  recurrence: `list_recurring_tasks get_recurrence create_recurrence update_recurrence skip_occurrence
    resume_recurrence pause_recurrence delete_recurrence generate_occurrence`,
  time_tracking: `get_time_spent get_work_sessions get_worklog get_daily_stats get_project_stats get_tag_stats
    remove_time_spent update_worklog round_time_spent update_work_session add_time_spent start_timer
    get_active_timer stop_timer cancel_timer get_metric create_metric update_metric log_focus_session delete_metric`,
  habits: `list_habits get_habit get_habit_history get_habit_streak create_habit update_habit add_habit_time
    delete_habit increment_habit decrement_habit set_habit_value`,
  archive: `list_archived_tasks get_archived_task search_archive archive_task restore_task`,
  sync: `sync_status get_last_sync sync_pull validate_state get_schema_version list_devices
    get_server_status list_restore_points get_pending_operations get_sync_conflicts sync_push sync_now`,
  workspace: `list_menu create_menu_folder move_menu_item rename_menu_folder delete_menu_folder
    list_boards create_board rename_board rename_board_panel reorder_boards delete_board list_sections
    create_section update_section delete_section reorder_sections add_task_to_section remove_task_from_section
    list_link_attachments add_link_attachment update_link_attachment remove_link_attachment`,
  settings: `list_issue_providers list_plugins get_plugin_storage_stats get_task_settings update_task_settings`,
};

export function toolProfile(env: NodeJS.ProcessEnv) {
  const profile = env.SP_TOOL_PROFILE ?? 'full';
  const custom = env.SP_TOOL_GROUPS;
  requireValid((profile === 'custom') === (custom !== undefined), 'CONFIG');
  const selected = profile === 'full' ? Object.keys(groups)
    : profile === 'minimal' ? ['tasks', 'subtasks', 'planner', 'sync']
    : profile === 'standard' ? ['tasks', 'subtasks', 'planner', 'sync', 'projects', 'tags', 'notes', 'recurrence', 'time_tracking']
    : custom?.split(',').map(group => group.trim());
  requireValid(selected && selected.length && new Set(selected).size === selected.length, 'CONFIG');
  const tools = new Set(selected.flatMap(group => {
    requireValid(Object.hasOwn(groups, group), 'CONFIG');
    return groups[group as keyof typeof groups].split(/\s+/);
  }));
  if (profile === 'minimal') tools.add('list_projects');
  return tools;
}
