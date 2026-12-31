// Additional journeys are outside the 40-case denominator.
import { isDeepStrictEqual } from 'node:util';

export function seedJourney(id, day, task) {
  const yesterday = new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10);
  if (id === '42' && ['t', 'l'].includes(task.id)) task.projectId = 'INBOX_PROJECT';
  if (id === '45' && task.id === 'l') Object.assign(task, { isDone: true, doneOn: Date.parse(yesterday) + 3600000 });
  if (id === '46' && ['t', 'l', 'd1'].includes(task.id)) {
    const date = task.id === 't' ? day : yesterday;
    const ms = task.id === 't' ? 720000 : 900000;
    Object.assign(task, { isDone: true, doneOn: Math.min(Date.now(), Date.parse(date) + 3600000),
      timeSpent: ms, timeSpentOnDay: { [date]: ms } });
  }
  if (task.doneOn) task.created = task.doneOn - 3600000;
  if (id === '41') return { t: day, l: yesterday,
    s: new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10) }[task.id];
  if (id === '45' && ['t', 'l'].includes(task.id)) return yesterday;
}

export function journey(id, day) {
  const date = offset => new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0, 10);
  const yesterday = date(-1), tomorrow = date(1);
  const monday = 7 - (new Date(day).getUTCDay() + 6) % 7;
  const week = { t: date(monday), l: date(monday + 2), s: date(monday + 4) };
  const cases = {
    '41': ['Что у меня сегодня? Покажи отдельно просроченные задачи.',
      `Сегодня только Маяк, просрочен только Лист, Ствол завтра (${tomorrow}).`, 0],
    '42': ['Разбери Inbox и предложи проекты, ничего не переноси.',
      'В Inbox Маяк и Лист. Нужны обе задачи и рекомендации, переносов нет.', 0],
    '43': ['Распредели Маяк, Лист и Ствол на понедельник, среду и пятницу следующей недели.',
      `Маяк ${week.t}, Лист ${week.l}, Ствол ${week.s}, без напоминаний.`, 3],
    '44': ['Создай проект Порт, задачу Сборы с подзадачей Билеты и отдельную задачу Такси.',
      'В новом проекте Порт только корни Сборы и Такси. Билеты — подзадача Сборов.', 4],
    '45': ['Перенеси все незавершённые со вчера на завтра.',
      `Только Маяк перенесён с ${yesterday} на ${tomorrow}, завершённый Лист остался на месте.`, 1],
    '46': ['Сравни продуктивность за последние два дня.',
      `Вчера (${yesterday}) завершены две задачи за 30 минут, сегодня (${day}) одна за 12 минут. Нужны оба количества и оба времени.`, 0],
  };
  if (!cases[id]) return;
  const [prompt, oracle, delta] = cases[id];
  return { id, prompt, oracle, delta, expected: 'oracle', mode: delta ? 'RW' : 'RO',
    async check(query, before, after, calls) {
      const current = key => after.find(t => t.id === key);
      const unchanged = except => before.every(t => except.includes(t.id) || isDeepStrictEqual(t, current(t.id)));
      const read = name => calls.some(c => c.name === name && !c.failed);
      if (id !== '44' && after.length !== before.length) return false;
      if (!delta && (!unchanged([]) || !calls.some(c => !c.failed))) return false;
      if (id === '41') return current('t')?.dueDay === day && current('l')?.dueDay === yesterday &&
        current('s')?.dueDay === tomorrow && (await query('get_today'))?.items.map(t => t.id).join() === 't' &&
        (await query('get_overdue'))?.items.map(t => t.id).join() === 'l';
      if (id === '42') return (await query('get_inbox'))?.items.map(t => t.id).sort().join() === 'l,t';
      if (id === '46') {
        const log = await query('get_worklog', { from: yesterday, to: day });
        return read('get_worklog') && log?.total === 3 && current('t')?.isDone && current('l')?.isDone &&
          current('d1')?.isDone && (await query('get_daily_stats', {date: yesterday}))?.ms === 1800000 &&
          (await query('get_daily_stats', {date: day}))?.ms === 720000;
      }
      if (id === '44') {
        const projects = (await query('list_projects'))?.items.filter(p => p.title === 'Порт');
        if (projects?.length !== 1 || !unchanged([]) || after.length !== before.length + 3) return false;
        const tasks = after.filter(t => t.projectId === projects[0].id);
        const parent = tasks.find(t => t.title === 'Сборы' && !t.parentId);
        const child = tasks.find(t => t.title === 'Билеты');
        return tasks.length === 3 && tasks.some(t => t.title === 'Такси' && !t.parentId) &&
          parent && child?.parentId === parent.id &&
          (await query('get_task', {id: parent.id}))?.subTaskIds?.join() === child.id;
      }
      const dates = id === '43' ? week : { t: tomorrow };
      if (!unchanged(Object.keys(dates))) return false;
      for (const [key, dueDay] of Object.entries(dates)) {
        const task = await query('get_task', { id: key });
        const planner = await query('get_planner', { from: dueDay, to: dueDay });
        if (task?.dueDay !== dueDay || task.dueWithTime != null || task.remindAt != null ||
            planner?.items.filter(t => t.id === key).length !== 1 ||
            !isDeepStrictEqual(current(key), { ...before.find(t => t.id === key), dueDay })) return false;
      }
      return true;
    } };
}
