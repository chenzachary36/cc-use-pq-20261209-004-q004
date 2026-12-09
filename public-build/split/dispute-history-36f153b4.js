import { e as el, n as note, m as marked, v as version, c as controls, a as actions, b as button, l as label } from './controls-8c21c4b4.js';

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

export { attachDisputeForm, disputeSections };
