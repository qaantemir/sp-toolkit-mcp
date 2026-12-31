import { z } from 'zod';
import { roundDurationVanilla } from '../vendor/reducers.js';
import type { Change } from './commands';
import { requireValid, type State } from './state';

const dayMs = 86_400_000;
export const intervals = z.enum(['5M', 'QUARTER', 'HALF', 'HOUR']);

// A local edit must not strand elapsed time on a task that can no longer accept it.
export function requireTimerTarget(s: State, id: string) {
  const task = s.task.entities[id];
  requireValid(
    task &&
      !task.subTaskIds?.length &&
      !task.repeatCfgId &&
      !task.issueId &&
      !/^SP-TEST-/i.test(task.title.trim()),
    'CONFLICT',
  );
}

function balance(s: State, id: string, date: string) {
  requireValid(
    typeof id === 'string' &&
      id.length &&
      id.length <= 255 &&
      !(id in Object.prototype) &&
      id !== 'prototype' &&
      z.iso.date().safeParse(date).success,
    'INVALID_PARAMS',
  );
  const task = s.task.entities[id];
  requireValid(task?.id === id && s.task.ids.includes(id), 'NOT_FOUND');
  requireValid(!/^SP-TEST-/i.test(task.title.trim()), 'FORBIDDEN');
  requireValid(
    task.timeSpentOnDay && !task.subTaskIds?.length && !task.repeatCfgId && !task.issueId,
    'UNSUPPORTED',
  );
  return task.timeSpentOnDay;
}

function change(actionType: string, id: string, actionPayload: object): Change {
  return {
    actionType, entityType: 'TASK', entityId: id, opType: 'UPD',
    payload: { actionPayload, entityChanges: [] },
  };
}

export function removeTimeSpent(s: State, id: string, date: string, duration: number): Change {
  requireValid(
    Number.isSafeInteger(duration) && duration > 0 && duration <= dayMs,
    'INVALID_PARAMS',
  );
  const next = (balance(s, id, date)[date] ?? 0) - duration;
  requireValid(next >= 0 && next <= dayMs, 'RANGE');
  return change('[Task] Remove time spent', id, { id, date, duration });
}

export function updateWorklog(s: State, id: string, date: string, duration: number): Change {
  requireValid(
    Number.isSafeInteger(duration) && duration >= 0 && duration <= dayMs,
    'INVALID_PARAMS',
  );
  // The server merges concurrent Sync time spent deltas. A replacement must conflict instead.
  const timeSpentOnDay = { ...balance(s, id, date) };
  requireValid((timeSpentOnDay[date] ?? 0) !== duration, 'CONFLICT');
  if (duration) timeSpentOnDay[date] = duration;
  else delete timeSpentOnDay[date];
  return change('[Task Shared] updateTask', id, { task: { id, changes: { timeSpentOnDay } } });
}

export function roundTimeSpent(
  s: State,
  id: string,
  date: string,
  roundTo: z.infer<typeof intervals>,
  isRoundUp = false,
): Change {
  requireValid(
    intervals.safeParse(roundTo).success && typeof isRoundUp === 'boolean',
    'INVALID_PARAMS',
  );
  const current = balance(s, id, date)[date] ?? 0;
  const next = roundDurationVanilla(current, roundTo, isRoundUp);
  requireValid(next <= dayMs, 'RANGE');
  requireValid(current !== next, 'CONFLICT');
  // Native rounding recomputes parents from scratch and can erase their own time.
  if (s.task.entities[id].parentId) return updateWorklog(s, id, date, next);
  return {
    ...change('[Task] RoundTimeSpentForDay', id, { day: date, taskIds: [id], roundTo, isRoundUp }),
    entityIds: [id],
  };
}
