import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { businessDate } from '../lib/date.ts';
import { createGuest, identify, drawToday, readDay, saveNote, history } from '../lib/store.ts';

const directory = mkdtempSync(join(tmpdir(), 'kinday-test-'));
process.env.KINDAY_DB_PATH = join(directory, 'test.sqlite');
after(() => rmSync(directory, { recursive: true, force: true }));

test('北京零点切换业务日期', () => {
  assert.equal(businessDate(new Date('2026-12-02T15:59:59.999Z')), '2026-12-02');
  assert.equal(businessDate(new Date('2026-12-02T16:00:00.000Z')), '2026-12-03');
});

test('同日固定签文，历史与日记按游客隔离', () => {
  const first = identify(createGuest());
  const second = identify(createGuest());
  const date = '2026-12-03';
  const initial = drawToday(first, date);
  assert.equal(initial.draw.source, 'editor');
  assert.deepEqual(drawToday(first, date), initial);
  saveNote(first, date, { mood: '有点累', body: '发完了今天的邮件。' });
  assert.equal(readDay(first, date).note.body, '发完了今天的邮件。');
  assert.deepEqual(readDay(second, date), { date, draw: null, pending: false, note: null });
  assert.deepEqual(history(second, '2026-12'), []);
  assert.deepEqual({ ...history(first, '2026-12')[0] }, { date, hasDraw: 1, hasNote: 1 });
  assert.equal(identify('invalid'), null);
});

test('生成任务只公布最终快照，超时后保留编辑签', async (context) => {
  const {claimDrawJob, finishDrawJob, saveZodiac} = await import('../lib/store.ts');
  const {polishPraise} = await import('../lib/ai.ts');
  const date = '2026-12-03';
  const previous = Object.fromEntries(['KINDAY_AI_URL', 'KINDAY_AI_KEY', 'KINDAY_AI_MODEL'].map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    KINDAY_AI_URL: 'http://127.0.0.1:9999/chat/completions',
    KINDAY_AI_KEY: 'local-test',
    KINDAY_AI_MODEL: 'test-model',
  });
  const now = Date.now();
  const clock = context.mock.method(Date, 'now', () => now);
  context.mock.method(globalThis, 'fetch', async (url, init) => {
    const input = JSON.parse(init.body);
    assert.equal(input.model, 'test-model');
    assert.deepEqual(Object.keys(JSON.parse(input.messages[1].content)).sort(), ['action', 'praise']);
    return Response.json({ choices: [{ message: { content: '如果你愿意拨出几分钟，把眼前这件事慢慢拆开，这份沉得住气就值得肯定。今天的进展可以很小。' } }] });
  });
  try {
    const first = identify(createGuest());
    saveZodiac(first, '白羊座');
    const concurrent = [drawToday(first, date), drawToday(first, date)];
    assert.ok(concurrent.every((day) => day.pending && day.draw === null));
    const job = claimDrawJob();
    assert.ok(job);
    assert.equal(claimDrawJob(), null);
    const polished = await polishPraise(job.draw, 1000);
    assert.equal(finishDrawJob(job, polished), true);
    saveZodiac(first, '金牛座');
    assert.deepEqual(drawToday(first, date).draw, polished);

    const second = identify(createGuest());
    assert.equal(drawToday(second, date).pending, true);
    const expired = claimDrawJob();
    assert.ok(expired);
    clock.mock.mockImplementation(() => now + 5000);
    assert.equal(finishDrawJob(expired, polished), false);
    assert.equal(readDay(second, date).draw.source, 'editor');
    assert.equal(readDay(second, date).pending, false);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
