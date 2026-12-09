import { e as el, b as button, f as timecode, n as note, a as actions, l as label, m as marked, v as version, s as select, c as controls, d as details } from './controls-8c21c4b4.js';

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
        const { attachComparison } = await import('./compare-view-6bfc9171.js');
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
      const { showContext } = await import('./compare-view-6bfc9171.js');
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

function supplementCard(context, supplement) {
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
    ...(record.supplements ?? []).map(item => supplementCard(context, item)));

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

export { mount };
