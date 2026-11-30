const search = document.querySelector('#entry-search');
const status = document.querySelector('.search-count');
const entries = Array.from(document.querySelectorAll('[data-entry]'), element => ({
  element,
  text: element.dataset.entry.toLowerCase(),
  tableRow: element.tagName === 'TR',
}));

function filterEntries() {
  const query = search.value.trim().toLowerCase().split(/\s+/);
  let matches = 0;
  for (const { element, text, tableRow } of entries) {
    const match = query.every(word => text.includes(word));
    element.hidden = !match;
    if (match && tableRow) matches++;
  }
  status.textContent = matches === 0 ? 'No matching entries.' : `${matches} ${matches === 1 ? 'entry' : 'entries'} shown`;
}

search.addEventListener('input', filterEntries);
search.closest('.entry-search').hidden = false;
