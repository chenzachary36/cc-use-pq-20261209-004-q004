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

export { renderQueue };
