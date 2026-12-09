import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { Archive } from '../review/archive.js';
import { Board } from '../review/board.js';
import { seed } from '../review/samples.js';
import { close, listen, serverOf } from '../interface/server.js';
import { assets } from './assets.js';
import { browserContext, ready, sample, settings } from './measure.js';

const clock = () => new Date('2026-12-09T00:00:00Z');

const ORIGINAL_INTRO = { id: 'intro', rev: 1, start: 0, end: 6600, text: '主持人介绍节目主题：屋顶花园讲解。' };
const ORIGINAL_DESC = { id: 'description', rev: 1, start: 6800, end: 15300, text: '本段使用示范样品，相关来历仍待查证。' };
const LATE_OLD_DESC = {
  id: 'description', rev: 2, start: 6900, end: 15400,
  text: '上一轮迟到补证转录：样品来自青屿工作室虚构资料登记。',
};
const CURRENT_DESC = {
  id: 'description', rev: 3, start: 7000, end: 15400,
  text: '争议轮有效补证：该引证应表述为“本段样品为青屿工作室虚构演示资料”。',
};

const marker = item => ({ id: item.id, rev: item.rev, start: item.start, end: item.end, text: item.text });

async function run(browser, files, archivePath, mode) {
  const archive = new Archive(archivePath);
  const board = new Board(archive, clock);
  seed(board);
  // 冷页直达用的旧案：已结案、固定两处引证、从未提过争议。
  board.submit('ming', 'open', null, {
    request: 'acceptance-old-case-open', program: 'books', topic: 'context', priority: 'routine',
    note: '旧案处置历史冷页直达',
  });
  board.submit('ming', 'annotate', 'R3', {
    request: 'acceptance-old-case-annotate', base: 1,
    choice: [{ id: 'intro', rev: 1 }, { id: 'description', rev: 1 }],
  });
  board.submit('ming', 'decide', 'R3', {
    request: 'acceptance-old-case-decide', base: 2, outcome: 'clear',
    note: '旧案原决定：两处引证文字与范围已核对',
  });

  const server = await serverOf(board, files);
  const origin = await listen(server);
  let probe;
  let cold;
  const errors = [];
  const coldErrors = [];
  try {
    probe = await browserContext(browser);
    const { page } = probe;
    page.on('pageerror', exception => errors.push(exception.message));
    await page.goto(origin + '/?delivery=' + mode);
    await ready(page, 'queue');
    const initial = await sample(probe, 'queue');
    const rows = await page.locator('#queue-items').innerText();
    assert.equal(initial.visibleRows, 3, rows);
    assert.match(rows, /R1/);
    assert.match(rows, /R3/);

    // 打开原案 R1，先把两处引证固定为原决定证据。
    await page.getByRole('button', { name: 'R1', exact: true }).click();
    await ready(page, 'case');
    const caseView = await sample(probe, 'case');
    await page.getByRole('checkbox', { name: '选择 intro', exact: true }).check();
    await page.getByRole('checkbox', { name: '选择 description', exact: true }).check();
    await page.getByRole('button', { name: '保存证据', exact: true }).click();
    await ready(page, 'case');
    await page.locator('aside .evidence-paper').getByText(/intro · v1/).waitFor();
    await page.locator('aside .evidence-paper').getByText(/description · v1/).waitFor();

    // 原决定 D1（凭证 v3）：发回补件，争议后被指向的正是 description 这一处引证。
    await page.getByRole('combobox', { name: '处置结论', exact: true }).selectOption('clarify');
    await page.getByRole('textbox', { name: '处置说明', exact: true }).fill(
      '原复核发回补件：请说明 description 的来历；intro 引证无误，维持原引用。');
    await page.getByRole('button', { name: '确认处置', exact: true }).click();
    await ready(page, 'archive');
    assert.equal(await page.locator('#work a[download]').count(), 1);
    assert.equal(await page.locator('#work a[download]').first().getAttribute('href'),
      '/api/cases/R1/export?rev=3');

    // 申请人只争议 description 一处；审核员从该引证开始复核。
    await page.getByRole('button', { name: '争议此引证 description', exact: true }).click();
    await page.getByRole('textbox', { name: '争议理由', exact: true }).fill(
      '申请人只对凭证中 description 这一处引证提出争议：其来历表述与实际补证不符；intro 等其余引证不在争议范围内，原决定继续有效。');
    await page.getByRole('button', { name: '登记争议并开始复核', exact: true }).click();
    await ready(page, 'case');
    await page.getByText(/争议复核进行中 · DIS1/).waitFor();
    await page.locator('.caption-row.focused').waitFor();
    await page.getByText('争议起点').waitFor();

    // 上一次复核（v3 发回补件轮）的迟到补证转录到达。
    board.ingest('garden', { request: 'acceptance-late-old-supplement', items: [LATE_OLD_DESC] });
    await page.getByRole('combobox', { name: '补证所属轮次', exact: true }).selectOption('decision-3');
    await page.getByRole('textbox', { name: '补证说明', exact: true }).fill(
      '上一次复核的迟到说明：样品来历登记在青屿工作室虚构资料中，对应迟到转录 description v2。');
    await page.getByRole('button', { name: '接收补证说明', exact: true }).click();
    await ready(page, 'case');
    await page.locator('[data-supplement="S1"] .badge.previous').waitFor();
    await page.getByText('上一轮迟到说明 · 不用于当前轮').waitFor();

    // 当前争议轮应有的有效补证到达，并被接收为当前轮材料。
    board.ingest('garden', { request: 'acceptance-current-supplement', items: [CURRENT_DESC] });
    await page.getByRole('combobox', { name: '补证所属轮次', exact: true }).selectOption('dispute-DIS1');
    await page.getByRole('textbox', { name: '补证说明', exact: true }).fill(
      '当前争议轮有效补证：description 引证应改为“本段样品为青屿工作室虚构演示资料”，时段 7000–15400 毫秒，对应转录 v3。');
    await page.getByRole('button', { name: '接收补证说明', exact: true }).click();
    await ready(page, 'case');
    await page.locator('[data-supplement="S2"] .badge.current').waitFor();
    await page.getByText('当前轮有效补证').first().waitFor();

    // 刷新后时间线取到当前 v3，旧固定引证出现待重核提示。
    await page.getByRole('button', { name: '刷新案卷', exact: true }).click();
    await ready(page, 'case');
    await page.locator('[role=alert]').filter({ hasText: /此证据已更新至 v3/ }).waitFor();

    // 同一真实浏览器流程内对照“迟到旧补证 v2”与“当前有效补证 v3”。
    await page.getByRole('button', { name: '版本 description', exact: true }).click();
    await page.getByRole('combobox', { name: '对照原版', exact: true }).waitFor();
    await page.getByRole('combobox', { name: '对照原版', exact: true }).selectOption('2');
    await page.getByRole('combobox', { name: '对照新版', exact: true }).selectOption('3');
    await page.getByRole('button', { name: '对照版本', exact: true }).click();
    await page.getByText('时段发生变化 · 转录正文发生变化').waitFor();
    const compareLabel = await page.getByText('时段发生变化 · 转录正文发生变化').innerText();
    await page.locator('.caption-history').getByText(CURRENT_DESC.text).waitFor();
    const inspected = await sample(probe, 'case');

    // 仅把争议引证换到当前 v3；未受争议的 intro v1 保持不动。
    await page.getByRole('checkbox', { name: '选择 description', exact: true }).check();
    await page.getByRole('button', { name: '保存证据', exact: true }).click();
    await ready(page, 'case');
    await page.locator('aside .evidence-paper').getByText(/description · v3/).waitFor();
    await page.locator('aside .evidence-paper').getByText(/intro · v1/).waitFor();

    // 办结争议复核，新凭证记录调整项与原因。
    await page.getByRole('combobox', { name: '处置结论', exact: true }).selectOption('clear');
    await page.getByRole('textbox', { name: '处置说明', exact: true }).fill(
      '争议项 description 已按当前轮有效补证调整为 v3；intro v1 与原凭证 v3 逐字一致，争议范围外的原决定继续有效。');
    await page.getByRole('button', { name: '确认处置', exact: true }).click();
    await ready(page, 'archive');
    await page.locator('[data-adjustment="DIS1"]').waitFor();
    const workText = await page.locator('#work').innerText();
    assert.match(workText, /本次调整 · DIS1 · 调整项 description/);
    assert.match(workText, /v1 → v3/);
    assert.match(workText, /申请人只对凭证中 description 这一处引证提出争议/);
    assert.match(workText, /本段使用示范样品，相关来历仍待查证。/);
    assert.match(workText, /主持人介绍节目主题：屋顶花园讲解。/);
    const hrefs = await page.locator('#work a[download]').evaluateAll(links => links.map(link => link.getAttribute('href')));
    assert.deepEqual(hrefs, ['/api/cases/R1/export?rev=8', '/api/cases/R1/export?rev=3']);
    const historical = await sample(probe, 'archive');

    // 冷页直接打开从未提过争议的旧案 R3 处置历史（按需交付，累计脚本受限）。
    cold = await browserContext(browser);
    const coldPage = cold.page;
    coldPage.on('pageerror', exception => coldErrors.push(exception.message));
    await coldPage.goto(origin + '/?delivery=' + mode + '#archive/R3');
    await ready(coldPage, 'archive');
    const coldText = await coldPage.locator('#work').innerText();
    assert.match(coldText, /处置历史 R3/);
    assert.match(coldText, /旧案原决定：两处引证文字与范围已核对/);
    assert.match(coldText, /主持人介绍节目主题：旧书修订交流。/);
    assert.match(coldText, /本段使用示范样品，相关来历仍待查证。/);
    const coldHref = await coldPage.locator('#work a[download]').getAttribute('href');
    assert.equal(coldHref, '/api/cases/R3/export?rev=3');
    assert.doesNotMatch(coldText, /争议与本次调整/);
    const coldSample = await sample(cold, 'archive');
    const coldContract = {
      id: 'R3', href: coldHref,
      intro: '主持人介绍节目主题：旧书修订交流。',
      description: ORIGINAL_DESC.text,
      disputeDetailShown: coldText.includes('争议与本次调整'),
    };

    assert.deepEqual(errors, []);
    assert.deepEqual(coldErrors, []);

    // 以新进程重读档案，核对凭证、调整记录、轮次辨别与事件链。
    const reopened = new Board(new Archive(archivePath), clock);
    const original = reopened.export('R1', 3);
    const finalCertificate = reopened.export('R1');
    const record = reopened.read('R1');
    const compareApi = reopened.compare('garden', 'description', 2, 3);
    assert.equal(original.decision.caseRev, 3);
    assert.equal(finalCertificate.decision.caseRev, 8);
    assert.deepEqual(original.decision.evidence.map(marker), [marker(ORIGINAL_INTRO), marker(ORIGINAL_DESC)]);
    const contract = {
      d1: {
        caseRev: original.decision.caseRev, outcome: original.decision.outcome,
        evidence: original.decision.evidence.map(marker),
      },
      d2: {
        caseRev: finalCertificate.decision.caseRev, outcome: finalCertificate.decision.outcome,
        evidence: finalCertificate.decision.evidence.map(marker),
        resolution: finalCertificate.decision.disputeResolution,
      },
      disputes: record.disputes,
      supplements: record.supplements.map(item => ({
        id: item.id, round: item.round, roundLabel: item.roundLabel, citationId: item.citationId,
        citationRev: item.citationRev, classification: item.classification,
        usableForCurrent: item.usableForCurrent, text: item.text, reason: item.reason,
      })),
      events: record.events.map(item => ({ type: item.type, rev: item.rev })),
      compareUi: { label: compareLabel },
      compareApi: {
        positionChanged: compareApi.positionChanged, textChanged: compareApi.textChanged,
        v2: marker(compareApi.original), v3: marker(compareApi.edited),
        impacts: compareApi.impacts,
      },
    };
    return { initial, caseView, inspected, historical, cold: coldSample, coldContract, contract };
  } finally {
    if (probe) await probe.context.close();
    if (cold) await cold.context.close();
    await close(server);
  }
}

function loaded(stage, name) {
  return stage.scripts.some(entry => entry.path.includes('/' + name + '-'));
}

function check(full, split) {
  // 同一真实浏览器流程在两种交付方式下必须得到完全一致的业务结果。
  assert.deepEqual(full.contract, split.contract);
  assert.deepEqual(full.coldContract, split.coldContract);

  assert.equal(full.initial.scripts.length, 1);
  assert.equal(split.initial.scripts.length, 1);
  assert.ok(split.initial.transfer > 0 && split.initial.transfer < full.initial.transfer * 0.55);
  assert.ok(!split.initial.requests.some(request => request.path.startsWith('/api/')));
  assert.ok(loaded(split.caseView, 'case-view'));
  assert.ok(!loaded(split.caseView, 'history-view') && !loaded(split.caseView, 'compare-view'));
  assert.ok(loaded(split.inspected, 'compare-view'));
  assert.ok(loaded(split.historical, 'history-view'));

  // 冷页直达未争议旧案历史：按需脚本累计传输不得超过 12 KiB。
  const coldBytes = split.cold.scripts.reduce((sum, item) => sum + item.transfer, 0);
  assert.equal(coldBytes, split.cold.transfer);
  assert.ok(coldBytes <= 12 * 1024, '冷页旧案历史累计脚本传输 ' + coldBytes + ' 字节，超过 12 KiB');
  assert.ok(split.coldContract.disputeDetailShown === false);

  const contract = split.contract;
  assert.deepEqual(contract.events.map(item => item.type),
    ['open', 'annotate', 'decide', 'dispute', 'supplement', 'supplement', 'annotate', 'decide']);
  assert.equal(contract.d1.outcome, 'clarify');
  assert.equal(contract.d2.outcome, 'clear');
  const resolution = contract.d2.resolution;
  assert.ok(resolution, '新凭证必须带争议调整记录');
  assert.equal(resolution.disputeId, 'DIS1');
  assert.equal(resolution.contestedDecisionRev, 3);
  assert.equal(resolution.citation, 'description');
  assert.equal(resolution.from.rev, 1);
  assert.equal(resolution.to.rev, 3);
  assert.equal(resolution.adjusted, true);
  assert.deepEqual(resolution.retained, [{ id: 'intro', rev: 1 }]);
  // 争议范围外的引证在原凭证与新凭证中逐字、逐时段一致（两种交付方式一致）。
  assert.deepEqual(
    contract.d2.evidence.find(item => item.id === 'intro'),
    contract.d1.evidence.find(item => item.id === 'intro'));
  assert.equal(contract.d2.evidence.find(item => item.id === 'intro').text, ORIGINAL_INTRO.text);
  assert.equal(contract.d1.evidence.find(item => item.id === 'description').text, ORIGINAL_DESC.text);
  assert.equal(contract.d2.evidence.find(item => item.id === 'description').text, CURRENT_DESC.text);
  // 迟到旧补证被辨别为上一轮材料、不可用于当前轮；当前补证可用。
  const late = contract.supplements.find(item => item.id === 'S1');
  const current = contract.supplements.find(item => item.id === 'S2');
  assert.equal(late.round, 'decision-3');
  assert.equal(late.classification, 'previous');
  assert.equal(late.usableForCurrent, false);
  assert.equal(current.round, 'dispute-DIS1');
  assert.equal(current.classification, 'current');
  assert.equal(current.usableForCurrent, true);
  // 浏览器内对照结果与 API 对照一致：v2 迟到旧补证 vs v3 当前有效补证。
  assert.equal(contract.compareUi.label, '时段发生变化 · 转录正文发生变化');
  assert.equal(contract.compareApi.positionChanged, true);
  assert.equal(contract.compareApi.textChanged, true);
  assert.equal(contract.compareApi.v2.text, LATE_OLD_DESC.text);
  assert.equal(contract.compareApi.v3.text, CURRENT_DESC.text);

  for (const mode of [full, split]) {
    assert.equal(mode.initial.viewport, mode.initial.document);
    assert.ok(mode.initial.cumulativeShift <= 0.08);
    for (const part of [mode.initial, mode.caseView, mode.inspected, mode.historical]) {
      assert.ok(part.mark > 0);
    }
  }
  return { coldBytes, fullColdBytes: full.cold.transfer };
}

const directory = await mkdtemp(join(tmpdir(), 'live-review-browser-'));
let browser;
try {
  const files = await assets(join(directory, 'build'));
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE ?? '/ms-playwright/chromium-1194/chrome-linux/chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const full = await run(browser, files, join(directory, 'full.json'), 'full');
  const split = await run(browser, files, join(directory, 'split.json'), 'split');
  const cold = check(full, split);
  const summarize = sample => ({
    transfer: sample.transfer,
    mark: sample.mark,
    cumulativeShift: sample.cumulativeShift,
    scripts: sample.scripts.map(item => ({ file: item.path.split('/').pop(), transfer: item.transfer })),
  });
  console.log(JSON.stringify({
    browser: browser.version(),
    settings,
    coldBudget: { limit: 12 * 1024, splitColdBytes: cold.coldBytes, fullColdBytes: cold.fullColdBytes },
    full: { initial: summarize(full.initial), caseView: summarize(full.caseView), inspected: summarize(full.inspected), historical: summarize(full.historical), cold: summarize(full.cold), coldContract: full.coldContract },
    split: { initial: summarize(split.initial), caseView: summarize(split.caseView), inspected: summarize(split.inspected), historical: summarize(split.historical), cold: summarize(split.cold), coldContract: split.coldContract },
    result: {
      originalCertificate: split.contract.d1,
      resolutionCertificate: split.contract.d2,
      supplements: split.contract.supplements,
      events: split.contract.events,
    },
  }, null, 2));
} finally {
  if (browser) await browser.close();
  await rm(directory, { recursive: true, force: true });
}
