const inbox = document.querySelector('#inbox');
const tbody = document.querySelector('#queue-items');
const work = document.querySelector('#work');
const activity = document.querySelector('#activity');
const form = document.querySelector('#filters');
const actor = document.querySelector('#actor');
const phase = document.querySelector('#phase');
const catalog = JSON.parse(document.querySelector('#catalog').textContent);
let controller;
let dirty = false;

async function json(path, signal, payload) {
  const request = payload === undefined ? { signal } : {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  };
  const response = await fetch(path, request);
  const value = await response.json();
  if (!response.ok) throw Object.assign(Error(value.message), { code: value.code, details: value.details });
  return value;
}

async function refresh(signal) {
  const params = new URLSearchParams(location.search);
  params.delete('delivery');
  params.delete('actor');
  params.set('phase', phase.value);
  const { items } = await json('/api/cases?' + params, signal);
  if (signal.aborted) return;
  const { renderQueue } = await Promise.resolve().then(function () { return queueRows; });
  if (signal.aborted) return;
  renderQueue(tbody, items);
  dirty = false;
}

async function show(view, id) {
  controller?.abort();
  const { signal } = controller = new AbortController();
  const active = () => !signal.aborted;
  work.hidden = view === 'queue';
  inbox.hidden = !work.hidden;
  work.dataset.view = 'loading';
  work.replaceChildren();
  activity.textContent = '';
  const person = actor.value;
  const request = (path, payload) => json(path, signal, payload);
  try {
    if (view === 'queue') {
      if (dirty) await refresh(signal);
    } else {
      const modules = {
        archive: () => Promise.resolve().then(function () { return historyView; }),
        intake: () => Promise.resolve().then(function () { return intakeView; }),
      };
      const module = await (modules[view]?.() ?? Promise.resolve().then(function () { return caseView; }));
      if (!active()) return;
      await module.mount({
        root: work, request, active, actor: person, catalog, id,
        invalidate: () => { dirty = true; },
        write: (path, content, token = crypto.randomUUID()) => {
          dirty = true;
          return request(path, { actor: person, request: token, ...content });
        },
        open: navigate,
      }, view);
    }
    if (!active()) return;
    work.dataset.view = view;
    performance.mark('review:' + view + ':ready');
  } catch (error) {
    if (!active()) return;
    activity.textContent = error.message;
    work.dataset.view = 'error';
  }
}

function navigate(view, id) {
  const target = view === 'queue' ? '#queue' : '#' + view + (id ? '/' + id : '');
  if (location.hash !== target) history.pushState(null, '', target);
  return show(view, id);
}

function syncLocation() {
  const match = location.hash.match(/^#(case|archive)\/(R[1-9]\d*)$/);
  if (match) return show(match[1], match[2]);
  return show(['#new', '#intake'].includes(location.hash) ? location.hash.slice(1) : 'queue');
}

inbox.addEventListener('click', event => {
  const choice = event.target.closest('[data-case]');
  if (choice) navigate('case', choice.dataset.case);
  else if (event.target.closest('#new-case')) navigate('new');
  else if (event.target.closest('#intake-case')) navigate('intake');
});

form.addEventListener('submit', () => { controller?.abort(); });
window.addEventListener('popstate', syncLocation);
window.addEventListener('pageshow', event => {
  if (event.persisted) {
    dirty = true;
    syncLocation();
  }
});
syncLocation();

function renderQueue(tbody, items) {
  const rows = items.map(item => {
    const tr = document.createElement('tr');
    const cells = [null, item.program.title, item.topic.label, item.priority === 'urgent' ? '加急' : '常规',
      item.phase === 'closed' ? '已结案' : '待复核',
      item.staleCount ? item.staleCount + ' 项待重核' : item.evidenceCount + ' 项'];
    for (const value of cells) tr.insertCell().textContent = value;
    if (item.disputeActive) {
      const badge = document.createElement('span');
      badge.className = 'badge dispute';
      badge.textContent = '争议复核';
      tr.cells[4].append(' ', badge);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.case = item.id;
    button.textContent = item.id;
    tr.cells[0].append(button);
    return tr;
  });
  tbody.replaceChildren(...rows);
  if (!items.length) {
    const info = tbody.insertRow().insertCell();
    info.colSpan = 6;
    info.textContent = '当前条件下没有案卷';
  }
}

var queueRows = /*#__PURE__*/Object.freeze({
  __proto__: null,
  renderQueue: renderQueue
});

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter(value => value !== null && value !== undefined));
  return node;
}

const button = (label, click, css) => el('button', { type: 'button', onclick: click, class: css }, label);
const note = (value, role = 'status') => el('p', { role, class: 'notice' }, value);
const label = (title, input) => el('label', { class: 'field' }, el('span', {}, title), input);
const actions = (...items) => el('div', { class: 'actions' }, items);

function select(title, items) {
  return el('select', { 'aria-label': title },
    items.map(item => el('option', { value: item.id }, item.title ?? item.label ?? item.name)));
}

function details(title, message) {
  return el('header', { class: 'intro' }, el('h1', {}, title), message ? el('p', {}, message) : null);
}

const version = value => 'v' + value;
const timecode = time => (time / 1000).toFixed(3) + ' 秒';

function table(headers, entries) {
  return el('div', { class: 'scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, headers.map(title => el('th', { scope: 'col' }, title)))),
    el('tbody', {}, entries.map(row => el('tr', {}, row.map(value => el('td', {}, value))))),
  ));
}

function controls(text, callback, output) {
  let token = crypto.randomUUID();
  const action = button(text, async () => {
    action.disabled = true;
    try {
      await callback(token);
    } catch (error) {
      if (error.name !== 'AbortError') output.replaceChildren(note(error.message, 'alert'));
    } finally {
      action.disabled = false;
    }
  }, 'primary');
  return { action, renew: () => { token = crypto.randomUUID(); } };
}

function marked(item) {
  return el('article', { class: 'caption' },
    el('div', { class: 'caption-label' }, item.id + ' · ' + version(item.rev) + ' · ' + timecode(item.start) + '–' + timecode(item.end)),
    el('p', {}, item.text),
  );
}

const eventLabels = {
  open: '登记', claim: '交接', annotate: '确认片段', decide: '结案', reopen: '重新复核',
  dispute: '争议登记', supplement: '接收补证',
};

function adjustmentLine(resolution) {
  return note('争议调整：' + resolution.citation + ' ' + version(resolution.from.rev) + ' → ' +
    version(resolution.to.rev) + '；原因与范围见下方“争议与本次调整”。', 'status');
}

function citationEntry(context, record, decision, marker, canDispute) {
  const entry = el('div', { class: 'citation-entry' }, marked(marker));
  if (!canDispute) return entry;
  const slot = el('div', {});
  const trigger = button('争议此引证 ' + marker.id, async () => {
    if (slot.childElementCount) {
      slot.replaceChildren();
      return;
    }
    trigger.disabled = true;
    try {
      const { attachDisputeForm } = await Promise.resolve().then(function () { return disputeHistory; });
      if (!context.active() || !slot.isConnected) return;
      attachDisputeForm({ context, record, decision, marker, slot });
    } catch (error) {
      if (slot.isConnected) slot.replaceChildren(note(error.message, 'alert'));
    } finally {
      trigger.disabled = false;
    }
  });
  trigger.setAttribute('data-dispute-citation', marker.id);
  entry.append(actions(trigger), slot);
  return entry;
}

function decisionCard(context, record, item, catalog) {
  const outcome = catalog.outcomes.find(value => value.id === item.outcome).label;
  const actor = catalog.staff.find(value => value.id === item.by).name;
  const canDispute = context.actor === record.owner && record.phase === 'closed' &&
    !(record.disputes ?? []).some(dispute => dispute.status === 'open');
  return el('section', { class: 'paper' },
    el('h2', {}, '处置 ' + version(item.caseRev)),
    el('p', {}, outcome + ' · ' + actor),
    note(item.reason),
    ...item.evidence.map(marker => citationEntry(context, record, item, marker, canDispute)),
    item.disputeResolution ? adjustmentLine(item.disputeResolution) : null,
    el('a', { href: '/api/cases/' + record.id + '/export?rev=' + item.caseRev, download: true },
      '下载原凭证 ' + version(item.caseRev)),
  );
}

async function mount$2(context) {
  const record = await context.request('/api/cases/' + context.id);
  if (!context.active()) return;
  const history = record.events.map(item => [
    version(item.rev),
    eventLabels[item.type] ?? item.type,
    context.catalog.staff.find(actor => actor.id === item.by).name,
    item.note ?? (item.type === 'dispute' ? '争议引证 ' + (item.citation?.id ?? '') :
      item.type === 'supplement' ? '轮次 ' + (item.round ?? '') : '–'),
    item.at,
  ]);
  const detailSlot = el('div', { id: 'dispute-history-slot' });
  const hasDisputeDetail = Boolean(record.disputes?.length || record.supplements?.length ||
    record.decisions.some(item => item.disputeResolution));
  context.root.replaceChildren(
    details('处置历史 ' + record.id, record.programInfo.title),
    actions(button('返回案卷', () => context.open('case', record.id)), button('返回队列', () => context.open('queue'))),
    ...(record.decisions.length ? record.decisions.slice().reverse().map(item => decisionCard(context, record, item, context.catalog))
      : [note('该案卷尚未生成正式处置')]),
    detailSlot,
    el('h2', {}, '办理记录'),
    table(['版本', '操作', '审核员', '说明', '时间'], history),
  );
  if (hasDisputeDetail) {
    const { disputeSections } = await Promise.resolve().then(function () { return disputeHistory; });
    if (context.active() && detailSlot.isConnected) detailSlot.append(disputeSections(context, record));
  }
}

var historyView = /*#__PURE__*/Object.freeze({
  __proto__: null,
  mount: mount$2
});

async function mount$1(context) {
  const program = select('收录节目', context.catalog.programs);
  const id = el('input', { maxlength: 32 });
  const rev = el('input', { type: 'number', min: 1, step: 1, value: 1 });
  const start = el('input', { type: 'number', min: 0, step: 1 });
  const end = el('input', { type: 'number', min: 1, step: 1 });
  const text = el('textarea', { maxlength: 1200, rows: 4 });
  const output = el('div', { 'aria-live': 'polite' });
  const current = el('div', { 'aria-live': 'polite' });
  let previewEpoch = 0;

  const submit = controls('收录该版转录', async request => {
    const version = { id: id.value, rev: Number(rev.value), start: Number(start.value), end: Number(end.value), text: text.value };
    const chosen = program.value;
    const result = await context.request('/api/programs/' + chosen + '/captions', { request, items: [version] });
    if (!context.active()) return;
    context.invalidate();
    const kinds = { older: '晚到旧版', duplicate: '完全重复' };
    const rows = [
      ...result.changed.map(item => [item.id, 'v' + item.rev, '已采用']),
      ...result.ignored.map(item => [item.id, 'v' + item.rev, kinds[item.reason]]),
    ];
    output.replaceChildren(note('收录回执 · ' + result.seq), table(['片段', '版本', '结果'], rows));
    if (chosen === program.value && version.id === id.value) await preview();
  }, output);
  const load = button('查找现有片段', preview);
  for (const control of [program, id, rev, start, end, text]) control.addEventListener('input', () => {
    submit.renew();
    if (control === id || control === program) {
      previewEpoch++;
      current.replaceChildren();
    }
  });

  async function preview() {
    const epoch = ++previewEpoch;
    try {
      const path = '/api/programs/' + program.value + '/captions/' + encodeURIComponent(id.value);
      const versions = await context.request(path);
      if (context.active() && epoch === previewEpoch) {
        current.replaceChildren(el('h2', {}, '已收录的最新版本'), marked(versions[0]));
      }
    } catch (error) {
      if (context.active() && epoch === previewEpoch) current.replaceChildren(note(error.message, 'alert'));
    }
  }

  context.root.replaceChildren(
    details('收录转录', '填写合成片段。已收录的同一版保留原文。'),
    actions(button('返回队列', () => context.open('queue'))),
    el('section', { class: 'paper' },
      actions(label('收录节目', program), label('片段编号', id), load),
      current,
      actions(label('版本号', rev), label('起点毫秒', start), label('终点毫秒', end)),
      label('转录正文', text), submit.action, output),
  );
}

var intakeView = /*#__PURE__*/Object.freeze({
  __proto__: null,
  mount: mount$1
});

function rowFor(caption, chosen, context, state) {
  const check = el('input', { type: 'checkbox', 'aria-label': '选择 ' + caption.id });
  check.checked = chosen.get(caption.id)?.rev === caption.rev;
  check.disabled = state.locked;
  check.addEventListener('change', () => {
    if (check.checked) chosen.set(caption.id, { id: caption.id, rev: caption.rev });
    else chosen.delete(caption.id);
    state.onChange();
  });
  const history = el('div', { class: 'caption-history' });
  const toggle = button('版本 ' + caption.id, async () => {
    if (history.childElementCount) {
      history.replaceChildren();
      return;
    }
    toggle.disabled = true;
    try {
      const records = await context.request('/api/programs/' + state.program + '/captions/' + caption.id);
      if (!context.active() || !history.isConnected) return;
      history.replaceChildren(el('h3', {}, '已接收版本'), records.map(marked));
      if (records.length > 1) {
        const { attachComparison } = await Promise.resolve().then(function () { return compareView; });
        if (context.active() && history.isConnected) await attachComparison(context, state.program, caption.id, records, history);
      }
    } catch (error) {
      if (context.active()) history.replaceChildren(note(error.message, 'alert'));
    } finally {
      toggle.disabled = false;
    }
  });
  const neighbors = el('div', {});
  const showNeighbors = button('上下文 ' + caption.id, async () => {
    if (neighbors.childElementCount) {
      neighbors.replaceChildren();
      return;
    }
    showNeighbors.disabled = true;
    try {
      const { showContext } = await Promise.resolve().then(function () { return compareView; });
      if (context.active()) await showContext(context, state.program, caption, neighbors);
    } catch (error) {
      if (context.active()) neighbors.replaceChildren(note(error.message, 'alert'));
    } finally {
      showNeighbors.disabled = false;
    }
  });
  return el('li', { class: 'caption-row' }, marked(caption),
    actions(label('纳入证据', check), toggle, showNeighbors), history, neighbors);
}

function focusCitation(root, id) {
  const check = root.querySelector('[type=checkbox][aria-label="选择 ' + id + '"]');
  const row = check?.closest('li.caption-row');
  if (!row) return false;
  for (const other of root.querySelectorAll('li.caption-row.focused')) {
    if (other !== row) other.classList.remove('focused');
  }
  row.classList.add('focused');
  if (!row.querySelector('.focus-tag')) {
    row.querySelector('.caption-label')?.append(el('span', { class: 'focus-tag' }, '争议起点'));
  }
  row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  return true;
}

async function buildTimeline(context, record, update, canEdit, anchor = null) {
  const chosen = new Map(record.evidence.map(item => [item.id, { id: item.id, rev: item.rev }]));
  const root = el('section', { class: 'timeline', 'aria-label': '转录时间线' });
  const list = el('ol', { class: 'captions' });
  const status = el('div', { role: 'status' });
  const more = button('显示后续片段', nextPage);
  const jump = el('input', { type: 'number', min: 0, max: 86400, step: '0.001', value: 0 });
  const filter = button('定位秒数', () => fill(null));
  const selected = el('div', { class: 'chosen' });
  let next = null;
  let from = 0;
  let epoch = 0;

  function showSelected() {
    selected.replaceChildren(el('span', {}, '选中 ' + chosen.size + ' 项'), ...[...chosen.values()].map(item =>
      button('移除 ' + item.id + ' ' + version(item.rev), () => {
        chosen.delete(item.id);
        for (const checkbox of list.querySelectorAll('[type=checkbox]')) {
          if (checkbox.getAttribute('aria-label') === '选择 ' + item.id) checkbox.checked = false;
        }
        changed();
      })));
    if (!canEdit) {
      for (const control of selected.querySelectorAll('button')) control.disabled = true;
    }
  }

  function changed() {
    showSelected();
    update([...chosen.values()]);
  }

  async function fill(after, requested = Number(jump.value) * 1000) {
    const own = ++epoch;
    more.disabled = true;
    filter.disabled = true;
    try {
      const query = new URLSearchParams({ from: String(Math.round(requested)), limit: '12' });
      if (after) query.set('after', after);
      const result = await context.request('/api/programs/' + record.program + '/captions?' + query);
      if (!context.active() || own !== epoch) return;
      const items = result.items.map(item => rowFor(item, chosen, context,
        { program: record.program, onChange: changed, locked: !canEdit }));
      if (after) list.append(...items);
      else list.replaceChildren(...items);
      status.textContent = result.count ? '从 ' + timecode(requested) + ' 起找到 ' + result.count + ' 条片段' : '该位置以后没有片段';
      from = requested;
      next = result.next;
      more.hidden = !next;
    } catch (error) {
      if (context.active() && own === epoch) status.replaceChildren(note(error.message, 'alert'));
    } finally {
      if (own === epoch) {
        more.disabled = false;
        filter.disabled = false;
      }
    }
  }

  function nextPage() {
    if (next) return fill(next, from);
  }

  showSelected();
  root.append(el('h2', {}, '转录时间线'), actions(label('起点（秒）', jump), filter), status, selected, list, more);
  if (anchor) jump.value = String(anchor.start / 1000);
  await fill(null, anchor ? anchor.start : 0);
  root.focusAnchor = () => anchor ? focusCitation(root, anchor.id) : false;
  if (anchor) focusCitation(root, anchor.id);
  return root;
}

function classificationBadge(supplement) {
  return el('span', {
    class: 'badge ' + (supplement.classification === 'current' ? 'current' : 'previous'),
    'data-classification': supplement.classification,
  }, supplement.classificationLabel);
}

function supplementCard$1(context, supplement) {
  const actorName = context.catalog.staff.find(item => item.id === supplement.by)?.name ?? supplement.by;
  return el('article', { class: 'paper supplement-item', 'data-supplement': supplement.id },
    el('div', { class: 'caption-label' },
      supplement.id + ' · ' + supplement.roundLabel + ' · ' + actorName + ' · ' + supplement.at),
    classificationBadge(supplement),
    supplement.citationId ? note('关联引证 ' + supplement.citationId + ' · ' + version(supplement.citationRev ?? 1)) : null,
    el('p', {}, supplement.text),
    note(supplement.reason, supplement.usableForCurrent ? 'status' : 'alert'),
  );
}

function supplementPanel(context, record) {
  const disputes = record.disputes ?? [];
  const active = disputes.find(item => item.status === 'open') ?? null;
  const rounds = [
    ...(active ? [{ id: 'dispute-' + active.id, label: '当前争议轮 ' + active.id + '（仅复核 ' + active.citation.id + '）' }] : []),
    ...record.decisions.filter(item => item.outcome === 'clarify')
      .map(item => ({ id: 'decision-' + item.caseRev, label: '发回补件轮 v' + item.caseRev + '（上一次处置）' })),
  ];
  const list = el('div', { class: 'supplement-list', 'aria-live': 'polite' },
    ...(record.supplements ?? []).map(item => supplementCard$1(context, item)));

  const round = select('补证所属轮次', rounds.length ? rounds : [{ id: '', label: '当前没有可登记的轮次' }]);
  if (rounds.length) round.value = rounds[0].id;
  const citation = select('补证关联引证', [
    { id: '', label: '不关联具体引证' },
    ...record.evidence.map(marker => ({ id: marker.id, label: marker.id + ' · ' + version(marker.rev) })),
  ]);
  if (active) citation.value = active.citation.id;
  const text = el('textarea', { maxlength: 400, rows: 3, 'aria-label': '补证说明' });
  const output = el('div', {});
  const submit = controls('接收补证说明', async token => {
    if (!round.value) throw Error('请先选择材料所属轮次');
    const linked = citation.value
      ? record.evidence.find(marker => marker.id === citation.value)
      : null;
    await context.write('/api/cases/' + record.id + '/supplement', {
      base: record.rev,
      round: round.value,
      citation: linked ? { id: linked.id, rev: linked.rev } : null,
      note: text.value,
    }, token);
    if (context.active()) await context.open('case', record.id);
  }, output);
  text.addEventListener('input', submit.renew);

  return el('section', { class: 'paper supplement-panel', 'aria-label': '补证接收' },
    el('h2', {}, '补证接收与轮次辨别'),
    note('按材料所属轮次辨别能否用于当前争议复核：当前轮材料可进入本次引证调整；响应上一次发回补件的迟到说明会留痕并标记为不用于本轮。'),
    list,
    actions(label('补证所属轮次', round), label('补证关联引证', citation)),
    label('补证说明', text),
    actions(submit.action),
    output,
  );
}

const pathOf = id => '/api/cases/' + id;

function disputeBanner(dispute, timeline) {
  const scope = el('article', { class: 'caption' },
    el('div', { class: 'caption-label' }, dispute.citation.id + ' · ' + version(dispute.citation.rev) +
      ' · ' + (dispute.citation.start / 1000).toFixed(3) + '–' + (dispute.citation.end / 1000).toFixed(3) + ' 秒'),
    el('p', {}, dispute.citation.text));
  return el('section', { class: 'paper dispute-banner', 'aria-label': '争议复核范围' },
    el('h2', {}, '争议复核进行中 · ' + dispute.id + ' · 仅针对凭证 ' + version(dispute.decisionRev) + ' 的一处引证'),
    note('审核员按下列争议引证开始复核；争议范围外的原决定引证继续有效，办结时须原样保留。'),
    scope,
    note('申请人争议理由：' + dispute.reason),
    actions(button('定位争议引证', () => timeline.focusAnchor?.())),
  );
}

function setupForm(context) {
  const catalog = context.catalog;
  const program = select('节目', catalog.programs);
  const topic = select('复核事由', catalog.topics);
  const priority = select('优先级', [{ id: 'routine', label: '常规' }, { id: 'urgent', label: '加急' }]);
  const reason = el('textarea', { maxlength: 400, rows: 3 });
  const output = el('div', {});
  const submit = controls('登记并开案', async token => {
    const result = await context.write('/api/cases', { program: program.value, topic: topic.value,
      priority: priority.value, note: reason.value }, token);
    if (context.active()) await context.open('case', result.record.id);
  }, output);
  for (const field of [program, topic, priority, reason]) field.addEventListener('input', submit.renew);
  context.root.replaceChildren(details('登记案卷'),
    actions(label('节目', program), label('复核事由', topic), label('优先级', priority)),
    label('登记说明', reason), actions(submit.action, button('返回队列', () => context.open('queue'))), output);
}

function actionForm(context, record, action, title, fieldName) {
  const reason = el('textarea', { maxlength: 400, rows: 3 });
  const choice = action === 'decide' ? select('处置结论', context.catalog.outcomes) : null;
  const output = el('div', {});
  const submit = controls(title, async token => {
    await context.write(pathOf(record.id) + '/' + action, {
      base: record.rev, note: reason.value, ...(choice ? { outcome: choice.value } : {}),
    }, token);
    if (context.active()) await context.open(action === 'decide' ? 'archive' : 'case', record.id);
  }, output);
  reason.addEventListener('input', submit.renew);
  choice?.addEventListener('input', submit.renew);
  return el('section', { class: 'paper' },
    el('h2', {}, title),
    choice ? label('处置结论', choice) : null,
    label(fieldName, reason), submit.action, output);
}

function evidenceCards(record) {
  const articles = record.evidence.map(item => {
    const block = marked(item);
    const stale = record.stale.find(marker => marker.id === item.id);
    if (stale) block.append(note('此证据已更新至 ' + version(stale.current), 'alert'));
    return block;
  });
  return el('section', { class: 'paper evidence-paper' }, el('h2', {}, '当前证据'),
    articles.length ? articles : note('尚未选择证据'));
}

async function showRecord(context) {
  const record = await context.request(pathOf(context.id));
  if (!context.active()) return;
  const actorName = context.catalog.staff.find(item => item.id === record.owner).name;
  const isOwner = context.actor === record.owner;
  const isOpen = record.phase === 'open';
  const canEdit = isOwner && isOpen;
  const output = el('div', {});
  const choices = { used: record.evidence.map(({ id, rev }) => ({ id, rev })) };
  const submit = controls('保存证据', async token => {
    await context.write(pathOf(record.id) + '/annotate', { base: record.rev, choice: choices.used }, token);
    if (context.active()) await context.open('case', record.id);
  }, output);
  const activeDispute = (record.disputes ?? []).find(item => item.status === 'open') ?? null;
  const timeline = await buildTimeline(context, record, selected => {
    choices.used = selected;
    submit.renew();
  }, canEdit, activeDispute ? { id: activeDispute.citation.id, start: activeDispute.citation.start } : null);
  if (!context.active()) return;
  const operations = [];
  if (canEdit) {
    operations.push(actions(submit.action), output, actionForm(context, record, 'decide', '确认处置', '处置说明'));
    operations.push(supplementPanel(context, record));
  } else if (isOpen) {
    operations.push(actionForm(context, record, 'claim', '接手案卷', '交接说明'));
  } else if (isOwner) {
    operations.push(actionForm(context, record, 'reopen', '重新复核', '复核说明'));
  }
  context.root.replaceChildren(
    details('案卷 ' + record.id, record.programInfo.title + ' · ' + version(record.rev) + ' · ' + actorName),
    actions(button('返回队列', () => context.open('queue')), button('处置历史', () => context.open('archive', record.id)),
      button('刷新案卷', () => context.open('case', record.id))),
    note(isOpen ? '待复核' : '已结案'), note(record.note),
    activeDispute ? disputeBanner(activeDispute, timeline) : null,
    el('div', { class: 'work-grid' }, timeline, el('aside', {}, evidenceCards(record), operations)),
  );
}

async function mount(context, view) {
  if (view === 'new') return setupForm(context);
  return showRecord(context);
}

var caseView = /*#__PURE__*/Object.freeze({
  __proto__: null,
  mount: mount
});

function attachDisputeForm({ context, record, decision, marker, slot }) {
  const reason = el('textarea', { maxlength: 400, rows: 3, 'aria-label': '争议理由' });
  const output = el('div', {});
  const submit = controls('登记争议并开始复核', async token => {
    await context.write('/api/cases/' + record.id + '/dispute', {
      base: record.rev,
      decisionRev: decision.caseRev,
      citation: { id: marker.id, rev: marker.rev },
      note: reason.value,
    }, token);
    if (context.active()) await context.open('case', record.id);
  }, output);
  reason.addEventListener('input', submit.renew);
  slot.replaceChildren(el('section', { class: 'paper dispute-form', 'aria-label': '登记争议' },
    el('h3', {}, '对凭证 ' + version(decision.caseRev) + ' 的引证 ' + marker.id + ' ' + version(marker.rev) + ' 提出争议'),
    note('争议仅限这一处引证；审核员将从该引证开始复核，原凭证其余引证继续有效。'),
    label('争议理由（申请人陈述，审核员登记）', reason),
    actions(submit.action, button('取消', () => slot.replaceChildren())),
    output));
}

function adjustmentBlock(resolution) {
  const from = { ...resolution.from, id: resolution.citation };
  const to = { ...resolution.to, id: resolution.citation };
  return el('div', { class: 'adjustment', 'data-adjustment': resolution.disputeId },
    el('h3', {}, '本次调整 · ' + resolution.disputeId + ' · 调整项 ' + resolution.citation),
    el('p', {}, version(resolution.from.rev) + ' → ' + version(resolution.to.rev) +
      (resolution.adjusted ? '（已按当前轮补证改写文字或范围）' : '（核对后维持原引证）')),
    el('div', { class: 'work-grid' }, marked(from), marked(to)),
    note('为什么调整：申请人争议理由——' + (resolution.disputeReason || '—') +
      '；办结说明——' + (resolution.resolutionNote || resolution.reason || '—')),
    el('p', {}, '争议范围外原样维持：' +
      (resolution.retained.length ? resolution.retained.map(item => item.id + ' ' + version(item.rev)).join('、') : '无')),
  );
}

function disputeCard(context, dispute, record) {
  const actorName = context.catalog.staff.find(item => item.id === dispute.by)?.name ?? dispute.by;
  const resolutionDecision = record.decisions.find(item => item.caseRev === dispute.resolvedDecisionRev);
  const card = el('section', { class: 'paper dispute-record', 'data-dispute': dispute.id },
    el('h3', {}, dispute.id + ' · 针对凭证 ' + version(dispute.decisionRev) +
      ' · ' + (dispute.status === 'resolved' ? '已办结于 ' + version(dispute.resolvedDecisionRev) : '进行中')),
    el('div', { class: 'caption-label' }, '争议引证范围（原凭证文字与时段）'),
    marked(dispute.citation),
    note('争议理由：' + dispute.reason + '（登记审核员 ' + actorName + ' · ' + dispute.at + '）'),
  );
  if (resolutionDecision?.disputeResolution) card.append(adjustmentBlock(resolutionDecision.disputeResolution));
  return card;
}

function supplementCard(context, supplement) {
  const actorName = context.catalog.staff.find(item => item.id === supplement.by)?.name ?? supplement.by;
  return el('article', { class: 'paper supplement-item', 'data-supplement': supplement.id },
    el('div', { class: 'caption-label' }, supplement.id + ' · ' + supplement.roundLabel + ' · ' + actorName + ' · ' + supplement.at),
    el('span', {
      class: 'badge ' + (supplement.classification === 'current' ? 'current' : 'previous'),
      'data-classification': supplement.classification,
    }, supplement.classificationLabel),
    supplement.citationId ? note('关联引证 ' + supplement.citationId + ' · ' + version(supplement.citationRev ?? 1)) : null,
    el('p', {}, supplement.text),
    note(supplement.reason, supplement.usableForCurrent ? 'status' : 'alert'),
  );
}

function disputeSections(context, record) {
  const root = el('div', { class: 'dispute-history' });
  if (record.disputes?.length) {
    root.append(el('h2', {}, '争议与本次调整'),
      ...record.disputes.map(dispute => disputeCard(context, dispute, record)));
  }
  if (record.supplements?.length) {
    root.append(el('h2', {}, '各轮补证说明与辨别结果'),
      ...record.supplements.map(supplement => supplementCard(context, supplement)));
  }
  return root;
}

var disputeHistory = /*#__PURE__*/Object.freeze({
  __proto__: null,
  attachDisputeForm: attachDisputeForm,
  disputeSections: disputeSections
});

function changeLabels(comparison) {
  const statuses = [];
  if (comparison.positionChanged) statuses.push('时段发生变化');
  if (comparison.textChanged) statuses.push('转录正文发生变化');
  return statuses.length ? statuses.join(' · ') : '两版的时段与正文一致';
}

function affected(comparison) {
  if (comparison.impacts.length === 0) return note('此片段还未被案卷固定为证据');
  return el('ul', {}, comparison.impacts.map(item => el('li', {},
    item.id,
    item.currentPin !== null ? ' · 当前证据 ' + version(item.currentPin) : '',
    item.records.length ? ' · 已用于正式处置 ' + item.records.map(version).join('、') : '')));
}

async function attachComparison(context, program, id, records, target) {
  const choices = records.map(record => ({ id: record.rev, label: version(record.rev) }));
  const left = select('对照原版', choices);
  const right = select('对照新版', choices);
  left.value = String(records.at(-1).rev);
  right.value = String(records[0].rev);
  const output = el('div', {}, note('选择两版可核对修订及所引用的案卷'));
  const endpoint = '/api/programs/' + program + '/captions/' + id;
  const show = button('对照版本', async () => {
    show.disabled = true;
    try {
      const query = new URLSearchParams({ left: left.value, right: right.value });
      const result = await context.request(endpoint + '/compare?' + query);
      if (!context.active() || !target.isConnected) return;
      output.replaceChildren(
        note(changeLabels(result)),
        el('div', { class: 'work-grid' }, marked(result.original), marked(result.edited)),
        el('h3', {}, '曾使用此片段的案卷'), affected(result),
      );
    } catch (error) {
      if (context.active()) output.replaceChildren(note(error.message, 'alert'));
    } finally {
      show.disabled = false;
    }
  });
  target.append(actions(left, right, show), output);
}

async function showContext(context, program, marker, target) {
  const endpoint = '/api/programs/' + program + '/captions/' + marker.id + '/context?rev=' + marker.rev;
  const result = await context.request(endpoint);
  if (!context.active() || !target.isConnected) return;
  target.replaceChildren(
    note('锚点使用所选版本，相邻片段来自当前时间线'),
    result.preceding ? marked(result.preceding) : note('没有上文'),
    marked(result.anchor),
    result.following ? marked(result.following) : note('没有下文'),
    ...(result.overlapsEarlier || result.overlapsLater ? [note('锚点和相邻片段在时间上有重叠')] : []),
  );
}

var compareView = /*#__PURE__*/Object.freeze({
  __proto__: null,
  attachComparison: attachComparison,
  showContext: showContext
});

export { json };
