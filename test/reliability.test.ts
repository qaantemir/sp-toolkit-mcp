import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { test } from 'vitest';
import { apply, snapshot, validate } from '../src/state';
import { group } from './examples';

const profile = process.env.REL_PROFILE ?? 'smoke';
const duration = Number(process.env.REL_MS ?? 0);
const firstSeed = Number(process.env.REL_SEED ?? 11001);
const seeds = Array.from({ length: profile === 'property' ? 8 : 1 },
  (_, i) => (firstSeed + i) >>> 0);

test.each(seeds)('seed %i: task replay preserves bidirectional membership across checkpoints', async seed => {
  const size = profile === 'stress' ? 10000 : 64;
  const steps = profile === 'property' ? 1024 : 64;
  const task = group(...Array.from({ length: size }, (_, i) => ({
    id: `t${i}`, title: `Task ${i}`, projectId: 'p', tagIds: [], subTaskIds: [],
    timeSpentOnDay: {}, isDone: false,
  })));
  let state = snapshot.parse({
    task,
    project: group({ id: 'p', title: 'Project', taskIds: task.ids, backlogTaskIds: [] }),
    tag: group({ id: 'g', title: 'Tag', taskIds: [] }),
  });
  const titles = new Map(task.ids.map(id => [id, task.entities[id].title]));
  const members = new Set<string>();
  let random = seed;
  const next = () => (random = (Math.imul(random, 1664525) + 1013904223) >>> 0);
  const start = performance.now();
  let reportAt = start + 60000;
  let count = 0;
  let rejected = 0;
  const transitions = { attach: 0, detach: 0, keepTagged: 0, keepUntagged: 0 };
  let peakRss = 0;
  const report = (event: string) => console.info(JSON.stringify({
    event, profile, seed, size, count, rejected, transitions, node: process.version,
    elapsedMs: Math.round(performance.now() - start), peakRss,
    heapUsed: process.memoryUsage().heapUsed,
  }));
  report('start');
  try {
    do {
      const id = task.ids[Math.floor(next() / 2 ** 32 * size)];
      const tagged = next() >= 2 ** 31;
      const title = `Edit ${count}`;
      const meta = {
        entityType: 'TASK', entityId: id, actionType: '[TASK] LWW Update', opType: 'UPD',
        timestamp: 1772323200000 + count,
      };
      const payload = {
        actionPayload: { id, title, tagIds: tagged ? ['g'] : [] },
        entityChanges: [], lwwUpdateMode: 'patch',
      };
      if (count % 16 === 0) {
        const before = structuredClone(state);
        assert.throws(() => apply(state, meta, {
          ...payload, actionPayload: { id, tagIds: ['missing'] },
        }), /REFERENCE/);
        assert.deepEqual(state, before);
        state = snapshot.parse(JSON.parse(JSON.stringify(state)));
        assert.deepEqual(state, before);
        rejected++;
      }
      state = apply(state, meta, payload);
      validate(state);
      titles.set(id, title);
      const transition = members.has(id) ? (tagged ? 'keepTagged' : 'detach') :
        (tagged ? 'attach' : 'keepUntagged');
      if (tagged) members.add(id);
      else members.delete(id);
      const reverse = state.tag.entities.g.taskIds!;
      assert.equal(reverse.length, members.size);
      assert.deepEqual(new Set(reverse), members);
      assert.deepEqual(state.project.entities.p.taskIds, task.ids);
      for (const [key, expected] of titles) {
        const actual = state.task.entities[key];
        assert.equal(actual.title, expected);
        assert.equal(actual.projectId, 'p');
        assert.deepEqual(actual.tagIds, members.has(key) ? ['g'] : []);
      }
      transitions[transition]++;
      count++;
      peakRss = Math.max(peakRss, process.memoryUsage.rss());
      assert.ok(peakRss < 1024 ** 3, 'RSS >= 1 GiB');
      if (performance.now() >= reportAt) {
        report('heartbeat');
        reportAt = performance.now() + 60000;
      }
      if (duration) await wait(100);
    } while (duration ? performance.now() - start < duration : count < steps);
    if (duration) assert.ok(count >= duration / 1000, 'throughput < 1 op/s');
    if (profile === 'property') assert(Object.values(transitions).every(n => n > 0));
    report('pass');
  } catch (error) {
    report('failed');
    throw error;
  }
}, duration + 240000);
