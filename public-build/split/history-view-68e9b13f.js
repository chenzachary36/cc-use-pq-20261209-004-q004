import { v as version, e as el, d as details, a as actions, b as button, n as note, t as table, m as marked } from './controls-8c21c4b4.js';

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
      const { attachDisputeForm } = await import('./dispute-history-36f153b4.js');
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

async function mount(context) {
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
    const { disputeSections } = await import('./dispute-history-36f153b4.js');
    if (context.active() && detailSlot.isConnected) detailSlot.append(disputeSections(context, record));
  }
}

export { mount };
