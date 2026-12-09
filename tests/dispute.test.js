import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { Archive } from '../review/archive.js';
import { Board } from '../review/board.js';
import { seed } from '../review/samples.js';
import { close, listen, serverOf } from '../interface/server.js';
import { assets, build } from '../tooling/assets.js';

const clock = () => new Date('2026-12-09T11:00:00.000Z');
const code = expected => error => error.code === expected;
let counter = 0;

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dispute-unit-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'review.json');
  const archive = new Archive(path);
  const board = new Board(archive, clock);
  const run = (action, body = {}, id = 'R1', actor = 'ming') =>
    board.submit(actor, action, id, { request: 'dispute-request-' + ++counter, ...body });
  const create = (fields = {}) => run('open', {
    program: 'garden', topic: 'claim', priority: 'routine', note: '核对争议引证', ...fields,
  }, null);
  const ingest = (items, program = 'garden') => board.ingest(program, { request: 'dispute-intake-' + ++counter, items });
  const caption = (rev, id, text, start = 0, end = 7500) => ({ id, rev, start, end, text });
  return { directory, path, archive, board, run, create, ingest, caption };
}

// 走到“原决定已发回补件、两处引证固定”的状态，返回关键版本号。
async function closedWithTwoCitations(setup) {
  const { create, ingest, caption, run } = setup;
  ingest([caption(1, 'keep', '范围外引证原文', 0, 5000), caption(1, 'target', '争议引证原文', 6000, 12000)]);
  create();
  run('annotate', { base: 1, choice: [{ id: 'keep', rev: 1 }, { id: 'target', rev: 1 }] });
  run('decide', { base: 2, outcome: 'clarify', note: '发回补件：请说明 target 来历' });
  return { disputeBase: 3 };
}

test('争议只锁定凭证中的一处引证，办结时范围外引证必须逐字保留', async t => {
  const ctx = await setup(t);
  const { board, path, run, ingest, caption } = ctx;
  await closedWithTwoCitations(ctx);
  const original = board.export('R1', 3);
  assert.equal(original.decision.evidence.map(item => item.id).join(','), 'keep,target');

  const dispute = run('dispute', {
    base: 3, decisionRev: 3, citation: { id: 'target', rev: 1 },
    note: '申请人只争议 target 这一处引证',
  });
  assert.equal(dispute.record.phase, 'open');
  assert.equal(dispute.record.rev, 4);
  assert.equal(dispute.record.disputes[0].id, 'DIS1');
  assert.deepEqual(dispute.record.disputes[0].citation, {
    id: 'target', rev: 1, start: 6000, end: 12000, text: '争议引证原文',
  });

  // 试图借争议删掉范围外引证：范围校验拒绝。
  ingest([caption(2, 'target', '当前轮补证改写', 6100, 12100)]);
  run('annotate', { base: 4, choice: [{ id: 'target', rev: 2 }] });
  assert.throws(() => run('decide', { base: 5, outcome: 'clear', note: '只留争议项' }),
    error => error.code === 'dispute-scope' && error.details.contested.join(',') === 'keep,target');

  // 正确办理：范围外 keep v1 原样，争议 target 换到当前 v2。
  run('annotate', { base: 5, choice: [{ id: 'keep', rev: 1 }, { id: 'target', rev: 2 }] });
  const closed = run('decide', { base: 6, outcome: 'clear', note: '按当前补证调整 target，其余维持' });
  assert.equal(closed.record.phase, 'closed');
  assert.equal(closed.record.rev, 7);
  const final = board.export('R1');
  assert.equal(final.decision.caseRev, 7);
  const resolution = final.decision.disputeResolution;
  assert.equal(resolution.disputeId, 'DIS1');
  assert.equal(resolution.citation, 'target');
  assert.equal(resolution.from.rev, 1);
  assert.equal(resolution.to.rev, 2);
  assert.equal(resolution.adjusted, true);
  assert.deepEqual(resolution.retained, [{ id: 'keep', rev: 1 }]);
  assert.equal(resolution.disputeReason, '申请人只争议 target 这一处引证');
  assert.equal(final.decision.evidence[0].text, '范围外引证原文');
  assert.equal(final.decision.evidence[1].text, '当前轮补证改写');

  // 原凭证 v3 不被后续办理改写；重启进程后归档校验通过且结论一致。
  assert.deepEqual(board.export('R1', 3), original);
  const restarted = new Board(new Archive(path), clock);
  assert.deepEqual(restarted.export('R1', 3), original);
  assert.equal(restarted.export('R1').decision.disputeResolution.to.text, '当前轮补证改写');
  const read = restarted.read('R1');
  assert.equal(read.disputes[0].status, 'resolved');
  assert.equal(read.disputes[0].resolvedDecisionRev, 7);
  assert.deepEqual(read.events.map(item => item.type),
    ['open', 'annotate', 'decide', 'dispute', 'annotate', 'annotate', 'decide']);
  const queueItem = restarted.queue().items.find(item => item.id === 'R1');
  assert.equal(queueItem.disputeActive, false);
  assert.equal(queueItem.disputeCount, 1);
});

test('迟到的上一轮说明标记为不可用于当前轮，当前轮补证正常接收', async t => {
  const ctx = await setup(t);
  const { run } = ctx;
  await closedWithTwoCitations(ctx);
  run('dispute', { base: 3, decisionRev: 3, citation: { id: 'target', rev: 1 }, note: '争议 target' });

  const late = run('supplement', {
    base: 4, round: 'decision-3', citation: { id: 'target', rev: 1 },
    note: '上一次复核的迟到说明',
  });
  const s1 = late.record.supplements.at(-1);
  assert.equal(s1.id, 'S1');
  assert.equal(s1.classification, 'previous');
  assert.equal(s1.usableForCurrent, false);
  assert.match(s1.classificationLabel, /上一轮迟到说明/);

  const current = run('supplement', {
    base: 5, round: 'dispute-DIS1', citation: { id: 'target', rev: 1 },
    note: '当前争议轮的有效补证',
  });
  const s2 = current.record.supplements.at(-1);
  assert.equal(s2.id, 'S2');
  assert.equal(s2.classification, 'current');
  assert.equal(s2.usableForCurrent, true);
  assert.match(s2.classificationLabel, /当前轮有效补证/);

  assert.throws(() => run('supplement', { base: 6, round: 'decision-9', note: '指向不存在的轮次' }), code('round'));
  assert.throws(() => run('supplement', { base: 6, round: 'other', note: '格式错误' }), code('round'));
  // 争议登记后案卷回到办理中，不能在同一轮再登记争议（状态门先拦截）。
  assert.throws(() => run('dispute', { base: 6, decisionRev: 3, citation: { id: 'target', rev: 1 }, note: '重复争议' }),
    code('phase'));
});

test('争议登记的前置条件与引证一致性被严格校验', async t => {
  const ctx = await setup(t);
  const { run, create, ingest, caption } = ctx;
  ingest([caption(1, 'target', '原文')]);
  create();
  // 未结案不能争议。
  assert.throws(() => run('dispute', { base: 1, decisionRev: 1, citation: { id: 'target', rev: 1 }, note: '太早' }),
    code('phase'));
  run('annotate', { base: 1, choice: [{ id: 'target', rev: 1 }] });
  run('decide', { base: 2, outcome: 'clear', note: '结案' });
  // 凭证没有该引证。
  assert.throws(() => run('dispute', { base: 3, decisionRev: 3, citation: { id: 'ghost', rev: 1 }, note: '错引证' }),
    code('dispute-citation'));
  // 版本与凭证固定值不符。
  assert.throws(() => run('dispute', { base: 3, decisionRev: 3, citation: { id: 'target', rev: 2 }, note: '错版本' }),
    code('dispute-citation-version'));
  // 凭证版本不存在。
  assert.throws(() => run('dispute', { base: 3, decisionRev: 9, citation: { id: 'target', rev: 1 }, note: '错凭证' }),
    code('decision'));
  // 正确登记后案卷回到办理中，原决定仍在。
  const ok = run('dispute', { base: 3, decisionRev: 3, citation: { id: 'target', rev: 1 }, note: '合法争议' });
  assert.equal(ok.record.phase, 'open');
  assert.equal(ok.record.decisions.length, 1);
});

async function launchHttp(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dispute-http-'));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const release = join(directory, 'build');
  await build(release);
  const archive = new Archive(join(directory, 'review.json'));
  const board = new Board(archive, clock);
  seed(board);
  const issues = [];
  const server = await serverOf(board, await assets(release), { error: issue => issues.push(issue) });
  const origin = await listen(server);
  t.after(async () => {
    await close(server);
    assert.deepEqual(issues, []);
  });
  const post = (path, data) => fetch(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const get = path => fetch(origin + path);
  return { origin, post, get };
}

test('HTTP 办理争议与轮次补证，重复操作编号返回原回执，未知入口拒绝', async t => {
  const { post, get } = await launchHttp(t);
  const current = await (await get('/api/cases/R1')).json();
  assert.equal(current.rev, 1);
  await post('/api/cases/R1/annotate', {
    actor: 'ming', request: 'dispute-http-annotate', base: 1,
    choice: [{ id: 'intro', rev: 1 }, { id: 'description', rev: 1 }],
  });
  await post('/api/cases/R1/decide', {
    actor: 'ming', request: 'dispute-http-decide', base: 2, outcome: 'clarify', note: '发回补件',
  });
  const disputeBody = {
    actor: 'ming', request: 'dispute-http-open', base: 3, decisionRev: 3,
    citation: { id: 'description', rev: 1 }, note: '只争议 description',
  };
  const disputeReply = await post('/api/cases/R1/dispute', disputeBody);
  assert.equal(disputeReply.status, 200);
  const disputeJson = await disputeReply.json();
  assert.equal(disputeJson.record.disputes[0].id, 'DIS1');

  const lateBody = {
    actor: 'ming', request: 'dispute-http-late', base: 4, round: 'decision-3',
    citation: { id: 'description', rev: 1 }, note: '上一轮迟到说明',
  };
  const late = await (await post('/api/cases/R1/supplement', lateBody)).json();
  assert.equal(late.record.supplements[0].usableForCurrent, false);
  const retry = await (await post('/api/cases/R1/supplement', lateBody)).json();
  assert.equal(retry.replayed, true);
  assert.equal(retry.record.supplements.length, 1);

  const currentBody = {
    actor: 'ming', request: 'dispute-http-current', base: 5, round: 'dispute-DIS1',
    citation: { id: 'description', rev: 1 }, note: '当前轮补证',
  };
  const currentReply = await (await post('/api/cases/R1/supplement', currentBody)).json();
  assert.equal(currentReply.record.supplements[1].classification, 'current');

  const read = await (await get('/api/cases/R1')).json();
  assert.equal(read.phase, 'open');
  assert.equal(read.disputes.length, 1);
  assert.equal(read.supplements.length, 2);

  const unknown = await post('/api/cases/R1/foobar', { actor: 'ming', request: 'x-12345678' });
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).code, 'route');
});
