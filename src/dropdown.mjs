// In-window custom menu for all <select> elements. Keeps native <select> DOM,
// values, accessibility labels, and change events intact while avoiding macOS
// native popup menus that can blink or render outside the Electron window.

function eligible(el) {
  return (
    el instanceof HTMLSelectElement &&
    !el.disabled &&
    !el.multiple &&
    (el.size || 0) <= 1 &&
    el.getClientRects().length > 0
  );
}

function findSelect(target) {
  if (!(target instanceof Element)) return null;
  if (target instanceof HTMLSelectElement) return target;
  const label = target.closest('label');
  if (label && label.control instanceof HTMLSelectElement) return label.control;
  return null;
}

export function installDropdowns() {
  let menu = null;
  let search = null;
  let list = null;
  let activeSelect = null;
  let items = [];
  let activeIndex = -1;
  let typeBuffer = '';
  let typeTimer = null;
  let suppressFor = null;
  let installed = false;

  if (installed) return;
  installed = true;

  function close(restoreFocus = false) {
    if (!menu) return;
    const prev = activeSelect;
    menu.remove();
    menu = null;
    search = null;
    list = null;
    activeSelect = null;
    items = [];
    activeIndex = -1;
    clearTimeout(typeTimer);
    typeBuffer = '';
    if (prev) {
      prev.removeAttribute('aria-expanded');
      prev.classList.remove('voxa-dropdown-open');
      if (restoreFocus && prev.isConnected && !prev.disabled) prev.focus({ preventScroll: true });
    }
  }

  function highlight(index) {
    if (!items.length) {
      activeIndex = -1;
      return;
    }
    const bounded = Math.max(0, Math.min(items.length - 1, index));
    if (activeIndex >= 0 && items[activeIndex]) items[activeIndex].button.classList.remove('is-active');
    activeIndex = bounded;
    const current = items[activeIndex];
    current.button.classList.add('is-active');
    current.button.scrollIntoView({ block: 'nearest' });
  }

  function move(delta) {
    if (!items.length) return;
    let next = activeIndex;
    for (let i = 0; i < items.length; i++) {
      next = (next + delta + items.length) % items.length;
      if (!items[next].disabled) {
        highlight(next);
        return;
      }
    }
  }

  function pick(item) {
    if (!activeSelect || !item || item.disabled) return;
    const target = activeSelect;
    const changed = target.value !== item.value;
    close(true);
    if (changed) {
      target.value = item.value;
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  function position() {
    if (!menu || !activeSelect) return;
    if (!activeSelect.isConnected || activeSelect.disabled) {
      close();
      return;
    }
    const rect = activeSelect.getBoundingClientRect();
    const margin = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) {
      close();
      return;
    }

    const searchHeight = search ? search.parentElement.offsetHeight : 0;
    const desiredWidth = Math.max(Math.round(rect.width), search ? 220 : 168);
    menu.style.minWidth = Math.min(desiredWidth, vw - margin * 2) + 'px';
    menu.style.maxWidth = Math.min(340, vw - margin * 2) + 'px';
    menu.style.left = margin + 'px';
    menu.style.top = margin + 'px';

    const spaceBelow = vh - rect.bottom - margin - 6;
    const spaceAbove = rect.top - margin - 6;
    const openAbove = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxTotalHeight = Math.max(120, Math.min(320, openAbove ? spaceAbove : spaceBelow));
    const maxListHeight = Math.max(64, maxTotalHeight - searchHeight - 10);
    list.style.maxHeight = maxListHeight + 'px';

    const menuWidth = menu.offsetWidth;
    const menuHeight = Math.min(menu.offsetHeight, maxTotalHeight);
    let left = rect.left;
    // Align right edge for narrow controls near the right edge of the window.
    if (left + menuWidth > vw - margin) left = Math.max(margin, rect.right - menuWidth);
    if (left + menuWidth > vw - margin) left = Math.max(margin, vw - margin - menuWidth);
    if (left < margin) left = margin;

    let top = openAbove ? rect.top - menuHeight - 6 : rect.bottom + 6;
    if (top + menuHeight > vh - margin) top = Math.max(margin, vh - margin - menuHeight);
    if (top < margin) top = margin;

    menu.style.left = Math.round(left) + 'px';
    menu.style.top = Math.round(top) + 'px';
    menu.dataset.side = openAbove ? 'top' : 'bottom';
  }

  function renderOptions(query = '') {
    if (!list || !activeSelect) return;
    const q = query.trim().toLowerCase();
    const entries = [...activeSelect.options];
    const filtered = q ? entries.filter((opt) => opt.textContent.toLowerCase().includes(q)) : entries;
    list.replaceChildren();
    items = [];
    activeIndex = -1;

    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'voxa-dropdown-empty';
      empty.textContent = 'No matches';
      list.append(empty);
      position();
      return;
    }

    let selectedIdx = -1;
    for (const opt of filtered) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'option';
      btn.className = 'voxa-dropdown-option';
      const isSelected = opt.value === activeSelect.value;
      btn.setAttribute('aria-selected', String(isSelected));
      btn.disabled = opt.disabled;

      const text = document.createElement('span');
      text.textContent = opt.textContent;
      btn.append(text);

      if (isSelected) {
        const mark = document.createElement('span');
        mark.className = 'voxa-dropdown-check';
        mark.setAttribute('aria-hidden', 'true');
        mark.textContent = '✓';
        btn.append(mark);
        selectedIdx = items.length;
      }

      const item = { value: opt.value, label: opt.textContent, disabled: opt.disabled, button: btn };
      btn.addEventListener('pointerenter', () => {
        if (!item.disabled) highlight(items.indexOf(item));
      });
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        pick(item);
      });
      list.append(btn);
      items.push(item);
    }

    if (selectedIdx >= 0 && !items[selectedIdx].disabled) highlight(selectedIdx);
    else {
      const first = items.findIndex((item) => !item.disabled);
      if (first >= 0) highlight(first);
    }
    position();
  }

  function open(select) {
    if (!eligible(select)) return;
    close();
    activeSelect = select;
    select.setAttribute('aria-expanded', 'true');
    select.classList.add('voxa-dropdown-open');

    const host = select.closest('dialog[open]') || document.body;
    menu = document.createElement('div');
    menu.className = 'voxa-dropdown-menu';
    menu.setAttribute('role', 'listbox');
    const ariaLabel = select.getAttribute('aria-label');
    if (ariaLabel) menu.setAttribute('aria-label', ariaLabel);

    if (select.options.length > 12) {
      const searchWrap = document.createElement('div');
      searchWrap.className = 'voxa-dropdown-search';
      search = document.createElement('input');
      search.type = 'search';
      search.placeholder = 'Search…';
      search.setAttribute('aria-label', 'Filter options');
      search.addEventListener('input', () => renderOptions(search.value));
      searchWrap.append(search);
      menu.append(searchWrap);
    }

    list = document.createElement('div');
    list.className = 'voxa-dropdown-list';
    menu.append(list);

    host.append(menu);
    renderOptions('');
    if (search) search.focus({ preventScroll: true });
  }

  document.addEventListener(
    'mousedown',
    (event) => {
      if (event.button !== 0) return;
      if (menu && menu.contains(event.target)) return;
      const select = findSelect(event.target);
      if (select && eligible(select)) {
        event.preventDefault();
        suppressFor = select;
        if (activeSelect === select) {
          close(true);
        } else {
          select.focus({ preventScroll: true });
          open(select);
        }
        return;
      }
      suppressFor = null;
      if (menu) close();
    },
    true,
  );

  document.addEventListener(
    'click',
    (event) => {
      if (menu && menu.contains(event.target)) return;
      const select = findSelect(event.target);
      if (suppressFor && select === suppressFor) {
        suppressFor = null;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      suppressFor = null;
      if (select && eligible(select)) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true,
  );

  document.addEventListener(
    'keydown',
    (event) => {
      if (menu) {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          close(true);
          return;
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          event.stopPropagation();
          move(1);
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          event.stopPropagation();
          move(-1);
          return;
        }
        if (event.key === 'Home' && (!search || document.activeElement !== search)) {
          event.preventDefault();
          const first = items.findIndex((item) => !item.disabled);
          if (first >= 0) highlight(first);
          return;
        }
        if (event.key === 'End' && (!search || document.activeElement !== search)) {
          event.preventDefault();
          for (let i = items.length - 1; i >= 0; i--) {
            if (!items[i].disabled) {
              highlight(i);
              break;
            }
          }
          return;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          if (activeIndex >= 0) pick(items[activeIndex]);
          return;
        }
        if (event.key === 'Tab') {
          close();
          return;
        }
        if (!search && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          typeBuffer += event.key.toLowerCase();
          clearTimeout(typeTimer);
          typeTimer = setTimeout(() => (typeBuffer = ''), 500);
          const match = items.findIndex(
            (item) => !item.disabled && item.label.toLowerCase().startsWith(typeBuffer),
          );
          if (match >= 0) highlight(match);
        }
        return;
      }

      if (
        eligible(event.target) &&
        ['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key) &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault();
        event.stopPropagation();
        open(event.target);
      }
    },
    true,
  );

  window.addEventListener('resize', () => {
    if (menu) position();
  });
  window.addEventListener(
    'scroll',
    (event) => {
      if (!menu) return;
      if (event.target instanceof Node && menu.contains(event.target)) return;
      position();
    },
    true,
  );
  window.addEventListener('mouseup', () => {
    setTimeout(() => {
      suppressFor = null;
    }, 0);
  });
  window.addEventListener('blur', () => {
    suppressFor = null;
    close();
  });
}
