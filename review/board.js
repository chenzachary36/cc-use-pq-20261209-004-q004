import { compareVersions, contextFor } from './receipt.js';
import { acceptCaptions, currentCaption, listing, readVersions } from '../intake/captions.js';
import { absent, batchOf, conflict, identify, invalid, outcomeOf, programOf, reviewerOf, revision, text, topicOf } from '../intake/contracts.js';

const copy = value => structuredClone(value);

const ROUND_REF = /^(decision|dispute)-[A-Za-z0-9-]{1,40}$/;

function recordOf(state, id) {
  const found = state.cases.find(item => item.id === id);
  if (!found) throw absent('case', '没有找到该案卷');
  return found;
}

function activeDisputeOf(record) {
  return (record.disputes ?? []).find(item => item.status === 'open') ?? null;
}

function roundOf(record, ref) {
  if (typeof ref !== 'string' || !ROUND_REF.test(ref)) {
    throw invalid('round', '请选择材料所属的办理轮次');
  }
  const separator = ref.indexOf('-');
  const kind = ref.slice(0, separator);
  const key = ref.slice(separator + 1);
  if (kind === 'decision') {
    const decision = record.decisions.find(item => item.caseRev === Number(key));
    if (!decision) throw absent('round', '该处置轮次不存在');
    return { id: ref, kind, decision };
  }
  const dispute = (record.disputes ?? []).find(item => item.id === key);
  if (!dispute) throw absent('round', '该争议轮次不存在');
  return { id: ref, kind, dispute };
}

function currentRoundId(record) {
  const dispute = activeDisputeOf(record);
  if (dispute) return 'dispute-' + dispute.id;
  const latestSupplement = record.decisions.filter(item => item.outcome === 'clarify').at(-1);
  return latestSupplement ? 'decision-' + latestSupplement.caseRev : null;
}

function markerInput(raw, label) {
  return { id: identify(raw?.id, label + '编号'), rev: revision(raw?.rev) };
}

function staleMarkers(state, record) {
  return record.evidence.flatMap(marker => {
    const current = currentCaption(state, record.program, marker.id);
    return current.rev === marker.rev ? [] : [{ id: marker.id, pinned: marker.rev, current: current.rev }];
  });
}

function projection(state, record) {
  return { ...record, stale: staleMarkers(state, record), programInfo: programOf(record.program) };
}

function summary(state, record) {
  return {
    id: record.id, owner: record.owner, rev: record.rev, phase: record.phase,
    program: programOf(record.program), topic: topicOf(record.topic), priority: record.priority,
    opened: record.events[0].at, changed: record.events.at(-1).at,
    evidenceCount: record.evidence.length, staleCount: staleMarkers(state, record).length,
    disputeActive: Boolean(activeDisputeOf(record)),
    disputeCount: (record.disputes ?? []).length,
    supplementCount: (record.supplements ?? []).length,
    lastOutcome: record.decisions.at(-1)?.outcome ?? null,
  };
}

function event(record, type, by, at, extra = {}) {
  record.rev++;
  record.events.push({ type, by, at, rev: record.rev, ...extra });
}

function relevantPhase(record, phase) {
  if (record.phase !== phase) throw conflict('phase', '案卷状态已变化', { phase: record.phase });
}

function chooseEvidence(state, record, choice) {
  if (!Array.isArray(choice) || choice.length > 25) throw invalid('evidence', '最多选择 25 条片段作为证据');
  const ids = new Set();
  return choice.map(marker => {
    const id = identify(marker?.id, '证据片段');
    if (ids.has(id)) throw invalid('evidence', '同一片段不可重复');
    ids.add(id);
    const rev = revision(marker.rev);
    const candidate = currentCaption(state, record.program, id);
    if (candidate.rev !== rev) {
      throw conflict('caption-moved', '片段已有新版，请核对后选择', { id, current: candidate.rev });
    }
    return copy(candidate);
  });
}

function citationSnapshot(marker) {
  return { id: marker.id, rev: marker.rev, start: marker.start, end: marker.end, text: marker.text };
}

// 争议办结时核对范围：仅争议引证允许换版，其余原凭证引证必须原样保留。
function resolveDisputeScope(record) {
  const dispute = activeDisputeOf(record);
  if (!dispute) return null;
  const contested = record.decisions.find(item => item.caseRev === dispute.decisionRev);
  if (!contested) throw absent('decision', '被争议的原凭证已无法找回');
  const nextById = new Map(record.evidence.map(marker => [marker.id, marker]));
  const contestedIds = contested.evidence.map(marker => marker.id);
  const nextIds = record.evidence.map(marker => marker.id);
  if (nextIds.length !== new Set(nextIds).size) throw invalid('evidence', '同一片段不可重复');
  if (nextIds.length !== contestedIds.length || contestedIds.some(id => !nextById.has(id))) {
    throw conflict('dispute-scope', '争议复核只能调整被争议的引证，不能增删原凭证的引证项', {
      contested: contestedIds, current: nextIds,
    });
  }
  const fromMarker = contested.evidence.find(marker => marker.id === dispute.citation.id);
  const toMarker = nextById.get(dispute.citation.id);
  if (!toMarker) throw conflict('dispute-scope', '办结争议须保留被争议的引证', { id: dispute.citation.id });
  const retained = [];
  for (const old of contested.evidence) {
    if (old.id === dispute.citation.id) continue;
    const now = nextById.get(old.id);
    if (!now || now.rev !== old.rev || now.start !== old.start || now.end !== old.end || now.text !== old.text) {
      throw conflict('dispute-scope', '争议范围外的引证必须与原决定凭证保持一致', {
        id: old.id, expected: citationSnapshot(old), actual: now ? citationSnapshot(now) : null,
      });
    }
    retained.push({ id: old.id, rev: old.rev });
  }
  const from = citationSnapshot(fromMarker);
  const to = citationSnapshot(toMarker);
  const adjusted = from.rev !== to.rev || from.start !== to.start || from.end !== to.end || from.text !== to.text;
  return {
    disputeId: dispute.id,
    contestedDecisionRev: contested.caseRev,
    citation: dispute.citation.id,
    from, to, adjusted, retained,
    disputeReason: dispute.reason,
  };
}

function readInput(action, data) {
  switch (action) {
    case 'open':
      if (!['routine', 'urgent'].includes(data.priority)) throw invalid('priority', '请选择复核优先级');
      return { program: programOf(data.program).id, topic: topicOf(data.topic).id, priority: data.priority,
        note: text(data.note, '登记说明', 400) };
    case 'annotate': return { base: revision(data.base), choice: data.choice };
    case 'claim': return { base: revision(data.base), note: text(data.note, '交接说明', 400) };
    case 'decide': return { base: revision(data.base), outcome: outcomeOf(data.outcome).id, note: text(data.note, '处置说明', 400) };
    case 'reopen': return { base: revision(data.base), note: text(data.note, '复核说明', 400) };
    case 'dispute': return {
      base: revision(data.base),
      decisionRev: revision(data.decisionRev),
      citation: markerInput(data.citation, '争议引证'),
      note: text(data.note, '争议理由', 400),
    };
    case 'supplement': return {
      base: revision(data.base),
      round: typeof data.round === 'string' ? data.round : '',
      citation: data.citation && typeof data.citation === 'object' ? markerInput(data.citation, '关联引证') : null,
      note: text(data.note, '补证说明', 400),
    };
    default: throw invalid('action', '没有该办理方式');
  }
}

export class Board {
  constructor(archive, clock = () => new Date()) {
    this.archive = archive;
    this.clock = clock;
  }

  queue(filter = {}) {
    return this.archive.query(state => {
      const records = state.cases.filter(item =>
        (!filter.phase || item.phase === filter.phase) &&
        (!filter.program || item.program === filter.program) &&
        (!filter.owner || item.owner === filter.owner));
      records.sort((left, right) => Number(right.priority === 'urgent') - Number(left.priority === 'urgent') ||
        Number(left.id.slice(1)) - Number(right.id.slice(1)));
      return { seq: state.seq, items: records.map(item => summary(state, item)) };
    });
  }

  read(id) {
    return this.archive.query(state => projection(state, recordOf(state, id)));
  }

  captions(program, filter) {
    return this.archive.query(state => listing(state, program, filter));
  }

  versions(program, id) {
    return this.archive.query(state => readVersions(state, program, id));
  }

  compare(program, id, left, right) {
    return this.archive.query(state => compareVersions(state, program, id, left, right));
  }

  context(program, id, rev) {
    return this.archive.query(state => contextFor(state, program, id, rev));
  }

  ingest(program, body) {
    programOf(program);
    batchOf(body.items);
    return this.archive.write('intake', body.request, program, body.items,
      state => acceptCaptions(state, program, body.items));
  }

  submit(actor, action, id, body) {
    reviewerOf(actor);
    const fields = readInput(action, body);
    return this.archive.write(actor, body.request, action, { id, ...fields }, state => {
      const at = this.clock().toISOString();
      if (action === 'open') {
        const record = {
          id: 'R' + state.nextCase++, owner: actor, phase: 'open', rev: 0, evidence: [],
          decisions: [], events: [], disputes: [], supplements: [], ...fields,
        };
        event(record, 'open', actor, at, { note: fields.note });
        state.cases.push(record);
        return { record: projection(state, record) };
      }

      const record = recordOf(state, id);
      if (record.rev !== fields.base) {
        throw conflict('stale-case', '案卷已更新，请重新读取', { expected: fields.base, actual: record.rev });
      }
      const closedActions = new Set(['reopen', 'dispute']);
      relevantPhase(record, closedActions.has(action) ? 'closed' : 'open');
      if (action !== 'claim' && actor !== record.owner) {
        throw conflict('owner', '当前案卷由另一名审核员办理', { owner: record.owner });
      }
      switch (action) {
        case 'claim': {
          if (actor === record.owner) throw conflict('already-owned', '此案卷已经由你办理');
          const from = record.owner;
          record.owner = actor;
          event(record, 'claim', actor, at, { from, note: fields.note });
          break;
        }
        case 'annotate':
          record.evidence = chooseEvidence(state, record, fields.choice);
          event(record, 'annotate', actor, at, { ids: record.evidence.map(item => ({ id: item.id, rev: item.rev })) });
          break;
        case 'decide': {
          if (fields.outcome !== 'clear' && !record.evidence.length) {
            throw conflict('missing-evidence', '此处置须先确认至少一个证据片段');
          }
          const stale = staleMarkers(state, record);
          if (stale.length) throw conflict('stale-evidence', '证据内容有新版，请核对后结案', stale);
          const resolution = resolveDisputeScope(record);
          if (resolution) resolution.resolutionNote = fields.note;
          record.phase = 'closed';
          event(record, 'decide', actor, at, {
            outcome: fields.outcome,
            ...(resolution ? { disputeId: resolution.disputeId } : {}),
          });
          const decision = {
            caseRev: record.rev, by: actor, at, reason: fields.note, outcome: fields.outcome,
            evidence: copy(record.evidence),
          };
          if (resolution) {
            decision.disputeResolution = resolution;
            const dispute = activeDisputeOf(record);
            dispute.status = 'resolved';
            dispute.resolvedDecisionRev = record.rev;
            dispute.resolvedAt = at;
          }
          record.decisions.push(decision);
          break;
        }
        case 'reopen':
          record.phase = 'open';
          event(record, 'reopen', actor, at, { note: fields.note });
          break;
        case 'dispute': {
          const decision = record.decisions.find(item => item.caseRev === fields.decisionRev);
          if (!decision) throw absent('decision', '没有找到被争议的正式处置凭证');
          const pinned = decision.evidence.find(marker => marker.id === fields.citation.id);
          if (!pinned) {
            throw invalid('dispute-citation', '该凭证没有引用此片段，不能按此处提出争议');
          }
          if (pinned.rev !== fields.citation.rev) {
            throw conflict('dispute-citation-version', '争议引证版本与原凭证不一致', {
              id: pinned.id, pinned: pinned.rev, requested: fields.citation.rev,
            });
          }
          if (activeDisputeOf(record)) throw conflict('dispute-active', '该案卷已有进行中的争议复核');
          record.phase = 'open';
          const dispute = {
            id: 'DIS' + (record.disputes.length + 1),
            decisionRev: decision.caseRev,
            citation: {
              id: pinned.id, rev: pinned.rev, start: pinned.start, end: pinned.end, text: pinned.text,
            },
            reason: fields.note,
            by: actor, at, status: 'open',
          };
          record.disputes.push(dispute);
          event(record, 'dispute', actor, at, {
            disputeId: dispute.id, decisionRev: decision.caseRev,
            citation: { id: pinned.id, rev: pinned.rev },
          });
          break;
        }
        case 'supplement': {
          const round = roundOf(record, fields.round);
          const currentId = currentRoundId(record);
          const usable = fields.round === currentId;
          const supplement = {
            id: 'S' + (record.supplements.length + 1),
            round: fields.round,
            roundLabel: round.kind === 'decision'
              ? '原处置 v' + round.decision.caseRev + ' · ' + outcomeOf(round.decision.outcome).label
              : '争议轮 ' + round.dispute.id,
            citationId: fields.citation?.id ?? null,
            citationRev: fields.citation?.rev ?? null,
            text: fields.note,
            by: actor, at,
            classification: usable ? 'current' : 'previous',
            usableForCurrent: usable,
            classificationLabel: usable ? '当前轮有效补证' : '上一轮迟到说明 · 不用于当前轮',
            reason: usable
              ? '材料针对当前进行中的复核轮次登记，可用于本轮引证核对'
              : '该说明响应的是更早的处置或补件轮次，只能留痕备查，不能作为当前争议轮的补证',
          };
          record.supplements.push(supplement);
          event(record, 'supplement', actor, at, {
            supplementId: supplement.id, round: supplement.round, usableForCurrent: usable,
          });
          break;
        }
      }
      return { record: projection(state, record) };
    });
  }

  export(id, rev) {
    return this.archive.query(state => {
      const record = recordOf(state, id);
      const decision = rev === undefined ? record.decisions.at(-1)
        : record.decisions.find(item => item.caseRev === rev);
      if (!decision) throw absent('decision', '没有找到该正式处置凭证');
      return { schema: 1, id, program: programOf(record.program), topic: topicOf(record.topic), decision };
    });
  }
}
