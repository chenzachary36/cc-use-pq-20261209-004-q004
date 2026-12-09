import { actions, controls, el, label, note, select, version } from './controls.js';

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

export function supplementPanel(context, record) {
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
