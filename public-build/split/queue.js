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
  const { renderQueue } = await import('./queue-rows-29924bb2.js');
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
        archive: () => import('./history-view-68e9b13f.js'),
        intake: () => import('./intake-view-84a416ac.js'),
      };
      const module = await (modules[view]?.() ?? import('./case-view-341f6685.js'));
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

export { json };
