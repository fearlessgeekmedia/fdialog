// Controls: focus order, per-widget key handling and validation.

import {
  addDays,
  addMonths,
  addYears,
  clampDate,
  formatISO,
  parseISODate,
  todayISO,
  collapse,
} from './util.js';
import {
  initFilepicker,
  currentEntry,
  filepickerMove,
  filepickerHome,
  filepickerToggle,
  filepickerParent,
  filepickerEnter,
  filepickerType,
  filepickerBackspace,
  filepickerValue,
} from './files.js';

const FOCUSABLE = new Set([
  'input',
  'textarea',
  'checkbox',
  'select',
  'menu',
  'filepicker',
  'calendar',
  'button',
  'tabs',
]);

export function focusables(win) {
  const list = [];
  const walk = (node) => {
    if (!node.visible) return;
    const tag = node.tag;
    if (tag === 'group') {
      if (!node.disabled) list.push(node);
      return;
    }
    if (tag === 'tabs') {
      if (!node.disabled) list.push(node);
      const tab = node.children[node.active];
      if (tab) walk(tab);
      return;
    }
    if (tag === 'window' || tag === 'pane' || tag === 'tab' || tag === 'buttons') {
      for (const child of node.children) walk(child);
      return;
    }
    if (FOCUSABLE.has(tag) && !node.disabled) list.push(node);
  };
  if (win) walk(win);
  return list;
}

export function focusNode(ui) {
  return ui.byUid.get(ui.focusUid) || null;
}

export function setFocus(ui, node) {
  ui.focusUid = node ? node.uid : null;
}

export function initWindowFocus(ui, win, savedUid) {
  ui.focusables = focusables(win);
  let node = savedUid ? ui.focusables.find((n) => n.uid === savedUid) : null;
  if (!node) node = ui.focusables.find((n) => n.autofocus) || null;
  if (!node && win.shortcut) {
    node = ui.focusables.find((n) => n.tag === 'button' && n.default) || null;
  }
  if (!node) node = ui.focusables[0] || null;
  setFocus(ui, node);
}

export function moveFocus(ui, delta) {
  const list = focusables(ui.window);
  ui.focusables = list;
  if (!list.length) {
    ui.focusUid = null;
    return;
  }
  let idx = list.findIndex((n) => n.uid === ui.focusUid);
  if (idx < 0) idx = delta > 0 ? -1 : 0;
  idx = (idx + delta + list.length) % list.length;
  setFocus(ui, list[idx]);
  ui.dropdown = null;
}

function printable(ev) {
  if (ev.ctrl || ev.meta) return '';
  const seq = ev.sequence;
  if (seq && [...seq].length === 1) {
    const cp = seq.codePointAt(0);
    if (cp >= 32 && cp !== 127) return seq;
  }
  if (ev.name === 'space') return ' ';
  return '';
}

function insertText(node, text) {
  const chars = [...node.value];
  const add = [...text];
  if (node.maxlength > 0 && chars.length + add.length > node.maxlength) {
    const room = node.maxlength - chars.length;
    if (room <= 0) return false;
    add.length = room;
  }
  chars.splice(node.cursor, 0, ...add);
  node.value = chars.join('');
  node.cursor += add.length;
  return add.length > 0;
}

function deleteAt(node, dir) {
  const chars = [...node.value];
  if (dir < 0) {
    if (node.cursor <= 0) return false;
    chars.splice(node.cursor - 1, 1);
    node.cursor--;
  } else {
    if (node.cursor >= chars.length) return false;
    chars.splice(node.cursor, 1);
  }
  node.value = chars.join('');
  return true;
}

function lineInfo(value, cursor) {
  const before = [...value].slice(0, cursor).join('');
  const lines = before.split('\n');
  return { line: lines.length - 1, col: lines[lines.length - 1] };
}

function handleInput(node, ev) {
  const name = ev.name;
  const len = [...node.value].length;
  if (name === 'left') {
    if (node.cursor > 0) node.cursor--;
    return true;
  }
  if (name === 'right') {
    if (node.cursor < len) node.cursor++;
    return true;
  }
  if (name === 'home') {
    node.cursor = 0;
    return true;
  }
  if (name === 'end') {
    node.cursor = len;
    return true;
  }
  if (name === 'backspace') return deleteAt(node, -1);
  if (name === 'delete') return deleteAt(node, 1);
  const ch = printable(ev);
  if (ch) return insertText(node, ch);
  return false;
}

function handleTextarea(node, ev) {
  const name = ev.name;
  if (name === 'return' && !ev.ctrl) {
    node.value += '\n';
    node.cursor = [...node.value].length;
    return true;
  }
  if (name === 'up' || name === 'down') {
    const { line, col } = lineInfo(node.value, node.cursor);
    const lines = node.value.split('\n');
    const target = line + (name === 'up' ? -1 : 1);
    if (target < 0 || target >= lines.length) return true;
    let offset = 0;
    for (let i = 0; i < target; i++) offset += [...lines[i]].length + 1;
    node.cursor = offset + Math.min(col, [...lines[target]].length);
    return true;
  }
  if (name === 'home') {
    const { line } = lineInfo(node.value, node.cursor);
    const lines = node.value.split('\n');
    let offset = 0;
    for (let i = 0; i < line; i++) offset += [...lines[i]].length + 1;
    node.cursor = offset;
    return true;
  }
  if (name === 'end') {
    const { line } = lineInfo(node.value, node.cursor);
    const lines = node.value.split('\n');
    let offset = 0;
    for (let i = 0; i < line; i++) offset += [...lines[i]].length + 1;
    node.cursor = offset + [...lines[line]].length;
    return true;
  }
  return handleInput(node, ev);
}

function groupRadios(node) {
  return node.children.filter((r) => r.visible && !r.disabled);
}

function handleGroup(node, ev) {
  const radios = groupRadios(node);
  if (!radios.length) return false;
  const name = ev.name;
  if (
    name === 'left' ||
    name === 'up' ||
    name === 'right' ||
    name === 'down' ||
    name === 'space'
  ) {
    let idx = radios.findIndex((r) => r.checked);
    if (name === 'space') {
      if (idx < 0) idx = 0;
    } else {
      const delta = name === 'left' || name === 'up' ? -1 : 1;
      idx = idx < 0 ? 0 : (idx + delta + radios.length) % radios.length;
    }
    radios.forEach((r, i) => {
      r.checked = i === idx;
    });
    return true;
  }
  return false;
}

function setSelectCursor(node, next) {
  const max = node.options.length - 1;
  node.cursor = Math.max(0, Math.min(max, next));
  if (!node.multiple) node.selectedIndex = node.cursor;
}

function openDropdown(node, ui) {
  node.cursor = node.multiple ? node.cursor : node.selectedIndex;
  node.scroll = Math.max(0, node.cursor - 4);
  ui.dropdown = { node };
}

function handleSelect(node, ev, ui) {
  const name = ev.name;
  const open = ui.dropdown && ui.dropdown.node === node;
  const count = node.options.length;

  if (open) {
    if (name === 'up' || name === 'down') {
      setSelectCursor(node, node.cursor + (name === 'up' ? -1 : 1));
      return true;
    }
    if (name === 'pageup' || name === 'pagedown') {
      setSelectCursor(node, node.cursor + (name === 'pageup' ? -5 : 5));
      return true;
    }
    if (name === 'home' || name === 'end') {
      setSelectCursor(node, name === 'home' ? 0 : count - 1);
      return true;
    }
    if (name === 'space') {
      if (node.multiple) {
        if (node.selected.has(node.cursor)) node.selected.delete(node.cursor);
        else node.selected.add(node.cursor);
        return true;
      }
      node.selectedIndex = node.cursor;
      node.selected = new Set([node.cursor]);
      ui.dropdown = null;
      return true;
    }
    if (name === 'return') {
      if (node.multiple) {
        if (node.selected.has(node.cursor)) node.selected.delete(node.cursor);
        else node.selected.add(node.cursor);
      } else {
        node.selectedIndex = node.cursor;
        node.selected = new Set([node.cursor]);
      }
      ui.dropdown = null;
      return true;
    }
    return false;
  }

  if (node.selectSize <= 1) {
    if (name === 'space' || name === 'return' || name === 'down' || name === 'up') {
      openDropdown(node, ui);
      return true;
    }
    return false;
  }

  if (name === 'up' || name === 'down') {
    setSelectCursor(node, node.cursor + (name === 'up' ? -1 : 1));
    return true;
  }
  if (name === 'pageup' || name === 'pagedown') {
    setSelectCursor(node, node.cursor + (name === 'pageup' ? -5 : 5));
    return true;
  }
  if (name === 'home' || name === 'end') {
    setSelectCursor(node, name === 'home' ? 0 : count - 1);
    return true;
  }
  if (name === 'space') {
    if (node.multiple) {
      if (node.selected.has(node.cursor)) node.selected.delete(node.cursor);
      else node.selected.add(node.cursor);
      return true;
    }
    node.selectedIndex = node.cursor;
    node.selected = new Set([node.cursor]);
    return true;
  }
  return false;
}

function handleMenu(node, ev) {
  const name = ev.name;
  const count = node.items.length;
  if (name === 'up' || name === 'down') {
    node.cursor = Math.max(0, Math.min(count - 1, node.cursor + (name === 'up' ? -1 : 1)));
    return true;
  }
  if (name === 'pageup' || name === 'pagedown') {
    node.cursor = Math.max(
      0,
      Math.min(count - 1, node.cursor + (name === 'pageup' ? -5 : 5))
    );
    return true;
  }
  if (name === 'home' || name === 'end') {
    node.cursor = name === 'home' ? 0 : count - 1;
    return true;
  }
  return false;
}

function filepickerCursorMove(node, delta) {
  if (delta === 'home') return filepickerHome(node, false);
  if (delta === 'end') return filepickerHome(node, true);
  return filepickerMove(node, delta);
}

function handleFilepicker(node, ev, ui) {
  const name = ev.name;
  initFilepicker(node);
  if (name === 'up' || name === 'down') {
    return filepickerCursorMove(node, name === 'up' ? -1 : 1);
  }
  if (name === 'pageup' || name === 'pagedown') {
    return filepickerCursorMove(node, name === 'pageup' ? -5 : 5);
  }
  if (name === 'home') return filepickerCursorMove(node, 'home');
  if (name === 'end') return filepickerCursorMove(node, 'end');
  if (name === 'left') {
    node.name = null;
    return filepickerParent(node);
  }
  if (name === 'right') {
    const entry = currentEntry(node);
    if (entry && entry.isDir) return filepickerEnter(node) === 'descend';
    return false;
  }
  if (name === 'backspace') {
    if (node.mode === 'save' && node.name) return filepickerBackspace(node);
    node.name = null;
    return filepickerParent(node);
  }
  if (name === 'space' && node.multiple) {
    return filepickerToggle(node);
  }
  if (name === 'return') {
    const result = filepickerEnter(node);
    if (result === 'pick') return { submit: true };
    return result !== 'none';
  }
  const ch = printable(ev);
  if (ch && node.mode === 'save') return filepickerType(node, ch);
  return false;
}

function handleCalendar(node, ev) {
  const name = ev.name;
  let next = node.date;
  if (name === 'left') next = addDays(node.date, -1);
  else if (name === 'right') next = addDays(node.date, 1);
  else if (name === 'up') next = addDays(node.date, -7);
  else if (name === 'down') next = addDays(node.date, 7);
  else if (name === 'pageup') next = ev.shift ? addYears(node.date, -1) : addMonths(node.date, -1);
  else if (name === 'pagedown') next = ev.shift ? addYears(node.date, 1) : addMonths(node.date, 1);
  else if (name === 't') next = parseISODate(todayISO());
  else return false;
  node.date = clampDate(next, node.minDate, node.maxDate);
  return true;
}

function handleTabs(node, ev) {
  const name = ev.name;
  if (name !== 'left' && name !== 'right') return false;
  const count = node.children.length;
  node.active = (node.active + (name === 'right' ? 1 : -1) + count) % count;
  return true;
}

export function setTab(ui, tabs, index) {
  if (index < 0 || index >= tabs.children.length) return false;
  if (tabs.active === index) return false;
  tabs.active = index;
  const list = focusables(ui.window);
  ui.focusables = list;
  if (!list.some((n) => n.uid === ui.focusUid)) setFocus(ui, tabs);
  return true;
}

export function handleWidgetKey(ui, node, ev) {
  if (!node) return false;
  switch (node.tag) {
    case 'input':
      return handleInput(node, ev);
    case 'textarea':
      return handleTextarea(node, ev);
    case 'checkbox':
      if (ev.name === 'space') {
        node.checked = !node.checked;
        return true;
      }
      return false;
    case 'group':
      return handleGroup(node, ev);
    case 'select':
      return handleSelect(node, ev, ui);
    case 'menu':
      return handleMenu(node, ev);
    case 'filepicker':
      return handleFilepicker(node, ev, ui);
    case 'calendar':
      return handleCalendar(node, ev);
    case 'tabs':
      return handleTabs(node, ev);
    default:
      return false;
  }
}

function fieldFailures(node) {
  const failures = [];
  const value = node.tag === 'filepicker' ? filepickerValue(node) : node.value;
  const who = collapse(node.text) || node.id;
  const fail = (message) => {
    failures.push({ node, message: node.error || message });
    return true;
  };

  if (node.tag === 'input') {
    const v = String(value ?? '');
    const chars = [...v];
    if (node.required && v === '') {
      fail(`${who} is required`);
      return failures;
    }
    if (v === '') return failures;
    if (node.minlength > 0 && chars.length < node.minlength) {
      fail(`${who} must be at least ${node.minlength} characters`);
      return failures;
    }
    if (node.maxlength > 0 && chars.length > node.maxlength) {
      fail(`${who} must be at most ${node.maxlength} characters`);
      return failures;
    }
    if (node.patternRe && !node.patternRe.test(v)) {
      fail(`${who} does not match ${node.pattern}`);
      return failures;
    }
    if (node.inputType === 'number' && v !== '') {
      const num = Number(v);
      if (Number.isFinite(num)) {
        if (node.min !== null && num < node.min) {
          fail(`${who} must be at least ${node.min}`);
          return failures;
        }
        if (node.max !== null && num > node.max) {
          fail(`${who} must be at most ${node.max}`);
          return failures;
        }
      }
    }
  } else if (node.tag === 'textarea') {
    const v = String(value ?? '');
    if (node.required && v === '') {
      fail(`${who} is required`);
      return failures;
    }
    if (node.maxlength > 0 && [...v].length > node.maxlength) {
      fail(`${who} must be at most ${node.maxlength} characters`);
    }
  } else if (node.tag === 'filepicker') {
    if (node.required) {
      const empty = Array.isArray(value) ? value.length === 0 : !value;
      if (empty) fail(`${who} is required`);
    }
  }
  return failures;
}

function validationNodes(node, out) {
  for (const child of node.children) {
    if (!child.visible) continue;
    if (child.tag === 'input' || child.tag === 'textarea' || child.tag === 'filepicker') {
      if (!child.disabled) out.push(child);
    }
    validationNodes(child, out);
  }
  return out;
}

export function validateWindow(win, ui) {
  const nodes = validationNodes(win, []);
  const failures = [];
  for (const node of nodes) {
    const found = fieldFailures(node);
    if (found.length) failures.push(...found);
  }
  ui.invalid = new Set(failures.map((f) => f.node.uid));
  if (!failures.length) {
    ui.error = null;
    return { ok: true, node: null };
  }
  const first = failures[0];
  ui.error = first.message;
  setFocus(ui, first.node);
  return { ok: false, node: first.node };
}

export function clearInvalid(ui) {
  ui.invalid = new Set();
  ui.error = null;
}

export { insertText, printable, formatISO };
