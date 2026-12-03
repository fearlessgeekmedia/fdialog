// Drawing: resolve styles and paint the dialog tree into a Canvas.

import { resolveStyle, ruleMatches } from './style.js';
import {
  collapse,
  charWidth,
  textWidth,
  truncate,
  wrapText,
  padLine,
  sliceToWidth,
  startOfMonth,
  daysInMonth,
  addDays,
  MONTHS,
} from './util.js';
import { chromeOf, inputParts } from './layout.js';
import { initFilepicker, displayPath } from './files.js';

function styleOf(node, ui, inherited) {
  let st = resolveStyle(ui.rules, node, ui, inherited);
  if (
    ui.invalid &&
    ui.invalid.has(node.uid) &&
    !ui.rules.some(
      (r) =>
        r.selector.pseudo === 'invalid' &&
        r.props.fg !== undefined &&
        ruleMatches(r.selector, node, ui)
    )
  ) {
    st = { ...st, fg: 'bright-red' };
  }
  if (node.disabled) st = { ...st, dim: true };
  return st;
}

function inherit(st) {
  const out = {};
  if (st.fg !== undefined) out.fg = st.fg;
  if (st.bg !== undefined) out.bg = st.bg;
  return out;
}

function fillBg(canvas, r, st) {
  if (r.w <= 0 || r.h <= 0) return;
  if (st.bg) canvas.fill(r.x, r.y, r.w, r.h, ' ', { fg: st.fg, bg: st.bg });
}

function borderStyle(st) {
  return { fg: st['border-fg'] ?? st.fg, bg: st.bg };
}

function titleStyle(st) {
  return { fg: st['title-fg'] ?? st.fg, bg: st.bg };
}

function drawKids(node, canvas, ui, st) {
  const inner = inherit(st);
  for (const child of node.children) {
    if (!child.visible) continue;
    drawNode(child, canvas, ui, inner);
  }
}

export function drawDocument(doc, canvas, ui) {
  ui.cursor = null;
  const win = ui.window;
  if (!win) return;
  drawNode(win, canvas, ui, {});
  if (ui.error) drawStatus(win, canvas, ui);
  if (ui.dropdown) drawDropdown(ui.dropdown.node, canvas, ui);
  if (ui.overwrite) drawOverwrite(canvas, ui);
}

export function drawOverwrite(canvas, ui) {
  const ow = ui.overwrite;
  if (!ow) return;
  const w = Math.max(20, Math.min(canvas.w, 56));
  const h = Math.min(canvas.h, 8);
  const x = Math.max(0, Math.floor((canvas.w - w) / 2));
  const y = Math.max(0, Math.floor((canvas.h - h) / 2));
  const base = { fg: 'bright-white', bg: 'blue' };
  canvas.fill(x, y, w, h, ' ', base);
  canvas.box(
    x,
    y,
    w,
    h,
    'double',
    { fg: 'bright-yellow', bg: 'blue' },
    ' Overwrite ',
    { fg: 'bright-yellow', bg: 'blue', bold: true }
  );
  canvas.text(x + 2, y + 2, truncate('A file with this name already exists:', w - 4), { ...base, bold: true }, w - 4);
  canvas.text(x + 2, y + 3, truncate(displayPath(ow.path), w - 4), { ...base, dim: true }, w - 4);

  const yes = '[ Yes ]';
  const no = '[ No ]';
  const lineWidth = textWidth(yes) + 3 + textWidth(no);
  let bx = x + Math.max(1, Math.floor((w - lineWidth) / 2));
  const by = y + h - 2;
  const yesStyle = ow.choice === 'yes' ? { ...base, reverse: true, bold: true } : base;
  const noStyle = ow.choice === 'no' ? { ...base, reverse: true, bold: true } : base;
  canvas.text(bx, by, yes, yesStyle, textWidth(yes));
  bx += textWidth(yes) + 3;
  canvas.text(bx, by, no, noStyle, textWidth(no));
}

function drawNode(node, canvas, ui, inherited) {
  const r = node.rect;
  if (!r || r.w <= 0 || r.h <= 0) return;
  switch (node.tag) {
    case 'window':
      drawWindow(node, canvas, ui, inherited);
      break;
    case 'pane':
      drawPane(node, canvas, ui, inherited);
      break;
    case 'tabs':
      drawTabs(node, canvas, ui, inherited);
      break;
    case 'tab':
      drawPlain(node, canvas, ui, inherited);
      break;
    case 'group':
      drawGroup(node, canvas, ui, inherited);
      break;
    case 'buttons':
      drawButtons(node, canvas, ui, inherited);
      break;
    case 'label':
      drawLabel(node, canvas, ui, inherited);
      break;
    case 'separator':
      drawSeparator(node, canvas, ui, inherited);
      break;
    case 'spacer':
      drawSpacer(node, canvas, ui, inherited);
      break;
    case 'input':
      drawInput(node, canvas, ui, inherited);
      break;
    case 'textarea':
      drawTextarea(node, canvas, ui, inherited);
      break;
    case 'checkbox':
      drawCheckbox(node, canvas, ui, inherited);
      break;
    case 'radio':
      drawRadio(node, canvas, ui, inherited);
      break;
    case 'select':
      drawSelect(node, canvas, ui, inherited);
      break;
    case 'menu':
      drawMenu(node, canvas, ui, inherited);
      break;
    case 'filepicker':
      drawFilepicker(node, canvas, ui, inherited);
      break;
    case 'calendar':
      drawCalendar(node, canvas, ui, inherited);
      break;
    case 'progress':
      drawProgress(node, canvas, ui, inherited);
      break;
    case 'button':
      drawButton(node, canvas, ui, inherited);
      break;
    default:
      break;
  }
}

function drawWindow(node, canvas, ui, inherited) {
  const r = node.rect;
  const st = styleOf(node, ui, inherited);
  fillBg(canvas, r, st);
  if (node.border !== 'none' && r.w >= 2 && r.h >= 2) {
    canvas.box(
      r.x,
      r.y,
      r.w,
      r.h,
      node.border,
      borderStyle(st),
      node.title,
      titleStyle(st)
    );
  }
  canvas.pushClip(r.x, r.y, r.w, r.h);
  drawKids(node, canvas, ui, st);
  canvas.popClip();
}

function drawPane(node, canvas, ui, inherited) {
  const r = node.rect;
  const st = styleOf(node, ui, inherited);
  fillBg(canvas, r, st);
  if (chromeOf(node).b && r.w >= 2 && r.h >= 2) {
    canvas.box(
      r.x,
      r.y,
      r.w,
      r.h,
      'single',
      borderStyle(st),
      node.title,
      titleStyle(st)
    );
  }
  canvas.pushClip(r.x, r.y, r.w, r.h);
  drawKids(node, canvas, ui, st);
  canvas.popClip();
}

function drawPlain(node, canvas, ui, inherited) {
  const st = styleOf(node, ui, inherited);
  const r = node.rect;
  canvas.pushClip(r.x, r.y, r.w, r.h);
  drawKids(node, canvas, ui, st);
  canvas.popClip();
}

function drawGroup(node, canvas, ui, inherited) {
  drawPlain(node, canvas, ui, inherited);
}

function drawTabs(node, canvas, ui, inherited) {
  const r = node.rect;
  const st = styleOf(node, ui, inherited);
  fillBg(canvas, r, st);
  if (r.w >= 2 && r.h >= 2) {
    canvas.box(r.x, r.y, r.w, r.h, 'single', borderStyle(st), '', titleStyle(st));
  }
  canvas.pushClip(r.x, r.y, r.w, r.h);

  let x = r.x + 1;
  const limit = r.x + r.w - 1;
  node.children.forEach((tab, i) => {
    if (!tab.visible) return;
    const label = ` ${tab.title} `;
    if (x >= limit) return;
    const active = i === node.active;
    const ts = active
      ? { ...st, bold: true, fg: st['title-fg'] ?? st.fg }
      : { ...st, dim: true };
    canvas.text(x, r.y, label, ts, Math.max(0, limit - x));
    x += textWidth(label) + 1;
  });

  const activeTab = node.children[node.active];
  if (activeTab && activeTab.visible && r.w >= 2 && r.h >= 2) {
    drawNode(activeTab, canvas, ui, inherit(st));
  }
  canvas.popClip();
}

function captionStyle(st, focused) {
  if (focused) return { ...st, bold: true };
  return st;
}

function drawButtons(node, canvas, ui, inherited) {
  const st = styleOf(node, ui, inherited);
  for (const child of node.children) {
    if (!child.visible) continue;
    drawButton(child, canvas, ui, inherit(st));
  }
}

function drawButton(node, canvas, ui, inherited) {
  const r = node.rect;
  if (!r || r.w <= 0) return;
  const st = styleOf(node, ui, inherited);
  const focused = ui.focusUid === node.uid;
  let bs = focused ? captionStyle(st, true) : st;
  if (focused && (!ui.colorEnabled || !bs.bg || bs.bg === 'default')) {
    bs = { ...bs, reverse: true };
  }
  fillBg(canvas, r, bs);
  if (r.w < 2) {
    canvas.text(r.x, r.y, truncate(node.caption, r.w), bs, r.w);
    return;
  }
  canvas.text(r.x, r.y, '[', bs, 1);
  canvas.text(r.x + r.w - 1, r.y, ']', bs, 1);
  const fieldW = r.w - 2;
  const cap = truncate(node.caption, fieldW);
  let cx = r.x + 1;
  const idx = node.hotkey
    ? [...cap.toLowerCase()].indexOf(node.hotkey)
    : -1;
  if (idx >= 0) {
    const chars = [...cap];
    const before = chars.slice(0, idx).join('');
    const hot = chars[idx];
    const after = chars.slice(idx + 1).join('');
    canvas.text(cx, r.y, before, bs, fieldW);
    cx += textWidth(before);
    canvas.text(cx, r.y, hot, { ...bs, underline: true }, fieldW);
    cx += textWidth(hot);
    canvas.text(cx, r.y, after, bs, Math.max(0, r.x + r.w - 1 - cx));
  } else {
    canvas.text(cx, r.y, cap, bs, fieldW);
  }
}

function drawLabel(node, canvas, ui, inherited) {
  const r = node.rect;
  const st = styleOf(node, ui, inherited);
  const lines = wrapText(node.text, r.w, node.wrap);
  const count = Math.min(lines.length, r.h);
  for (let i = 0; i < count; i++) {
    let line = lines[i];
    if (textWidth(line) > r.w) line = truncate(line, r.w);
    let x = r.x;
    if (node.align === 'center') {
      x += Math.max(0, Math.floor((r.w - textWidth(line)) / 2));
    } else if (node.align === 'right') {
      x += Math.max(0, r.w - textWidth(line));
    }
    canvas.text(x, r.y + i, line, st, Math.max(0, r.x + r.w - x));
  }
}

function drawSeparator(node, canvas, ui, inherited) {
  const r = node.rect;
  const st = styleOf(node, ui, inherited);
  const ch = [...String(node.char ?? '─')][0] ?? '─';
  canvas.text(r.x, r.y, ch.repeat(Math.max(0, r.w)), st, r.w);
}

function drawSpacer(node, canvas, ui, inherited) {
  const st = styleOf(node, ui, inherited);
  fillBg(canvas, node.rect, st);
}

function sliceFromCell(text, cells) {
  if (cells <= 0) return text;
  let used = 0;
  let out = '';
  for (const ch of text) {
    if (used >= cells) out += ch;
    used += charWidth(ch);
  }
  return out;
}

function drawInput(node, canvas, ui, inherited) {
  const r = node.rect;
  const st = styleOf(node, ui, inherited);
  const { label, two } = inputParts(node, r.w);
  let fx = r.x;
  let fy = r.y;
  let fw = r.w;
  if (two) {
    if (label) canvas.text(r.x, r.y, truncate(label, r.w), st, r.w);
    fy = r.y + 1;
  } else if (label) {
    canvas.text(r.x, r.y, label, st, Math.min(r.w, textWidth(label)));
    fx = r.x + textWidth(label) + 1;
    fw = r.w - textWidth(label) - 1;
  }
  if (fw < 2) return;

  fillBg(canvas, { x: fx, y: fy, w: fw, h: 1 }, st);
  const invalid = ui.invalid && ui.invalid.has(node.uid);
  const fieldSt = invalid && !st.fg ? { ...st, fg: 'bright-red' } : st;
  canvas.text(fx, fy, '[', fieldSt, 1);
  canvas.text(fx + fw - 1, fy, ']', fieldSt, 1);
  const innerW = fw - 2;
  if (innerW <= 0) return;
  const focused = ui.focusUid === node.uid;

  const raw = node.inputType === 'password' ? '•'.repeat([...node.value].length) : node.value;
  if (!node.value && node.placeholder) {
    canvas.text(
      fx + 1,
      fy,
      truncate(node.placeholder, innerW),
      { ...fieldSt, dim: true },
      innerW
    );
  } else {
    let off = 0;
    if (focused) {
      const chars = [...node.value];
      const beforeCols = textWidth(
        node.inputType === 'password'
          ? '•'.repeat(node.cursor)
          : chars.slice(0, node.cursor).join('')
      );
      off = node.viewOffset || 0;
      if (beforeCols < off) off = beforeCols;
      if (beforeCols >= off + innerW) off = beforeCols - innerW + 1;
      off = Math.max(0, off);
      node.viewOffset = off;
      const x = fx + 1 + Math.max(0, Math.min(innerW - 1, beforeCols - off));
      ui.cursor = { x, y: fy, visible: true };
    }
    const shown = off > 0 ? sliceFromCell(raw, off) : raw;
    canvas.text(fx + 1, fy, truncate(shown, innerW), fieldSt, innerW);
  }
}

function drawTextarea(node, canvas, ui, inherited) {
  const r = node.rect;
  const st = styleOf(node, ui, inherited);
  const label = collapse(node.text);
  let boxY = r.y;
  if (label) {
    canvas.text(r.x, r.y, truncate(label, r.w), st, r.w);
    boxY = r.y + 1;
  }
  const boxH = r.h - (label ? 1 : 0);
  if (r.w < 2 || boxH < 2) return;
  fillBg(canvas, { x: r.x, y: boxY, w: r.w, h: boxH }, st);
  canvas.box(r.x, boxY, r.w, boxH, 'single', borderStyle(st), '', titleStyle(st));
  const innerX = r.x + 1;
  const innerY = boxY + 1;
  const innerW = r.w - 2;
  const innerH = boxH - 2;
  if (innerW <= 0 || innerH <= 0) return;
  fillBg(canvas, { x: innerX, y: innerY, w: innerW, h: innerH }, st);

  const before = [...node.value].slice(0, node.cursor).join('');
  const beforeLines = before.split('\n');
  const lineIdx = beforeLines.length - 1;
  const colText = beforeLines[lineIdx];
  if (lineIdx < node.scrollTop) node.scrollTop = lineIdx;
  if (lineIdx >= node.scrollTop + innerH) node.scrollTop = lineIdx - innerH + 1;
  node.scrollTop = Math.max(0, node.scrollTop);

  const lines = node.value.split('\n');
  for (let i = 0; i < innerH; i++) {
    const line = lines[node.scrollTop + i];
    if (line === undefined) break;
    canvas.text(innerX, innerY + i, truncate(line, innerW), st, innerW);
  }
  if (ui.focusUid === node.uid) {
    const col = Math.min(textWidth(colText), innerW - 1);
    ui.cursor = { x: innerX + col, y: innerY + lineIdx - node.scrollTop, visible: true };
  }
}

function drawCheckbox(node, canvas, ui, inherited) {
  const r = node.rect;
  const st = styleOf(node, ui, inherited);
  const focused = ui.focusUid === node.uid;
  const mark = node.checked ? '[x]' : '[ ]';
  const ms = focused ? { ...st, reverse: true, bold: true } : st;
  canvas.text(r.x, r.y, mark, ms, 3);
  canvas.text(r.x + 4, r.y, truncate(collapse(node.text), Math.max(0, r.w - 4)), st, r.w - 4);
}

function drawRadio(node, canvas, ui, inherited) {
  const r = node.rect;
  const st = styleOf(node, ui, inherited);
  const groupFocused = node.parent && ui.focusUid === node.parent.uid;
  const highlighted = groupFocused && node.checked;
  const mark = node.checked ? '(•)' : '( )';
  const ms = highlighted ? { ...st, reverse: true, bold: true } : st;
  canvas.text(r.x, r.y, mark, ms, 3);
  canvas.text(r.x + 4, r.y, truncate(collapse(node.text), Math.max(0, r.w - 4)), st, r.w - 4);
}

function ensureListScroll(node, count, viewH) {
  if (viewH <= 0) return;
  if (node.cursor < node.scroll) node.scroll = node.cursor;
  if (node.cursor >= node.scroll + viewH) node.scroll = node.cursor - viewH + 1;
  node.scroll = Math.max(0, Math.min(node.scroll, Math.max(0, count - viewH)));
}

function drawSelect(node, canvas, ui, inherited) {
  const r = node.rect;
  const st = styleOf(node, ui, inherited);
  const focused = ui.focusUid === node.uid;
  const invalid = ui.invalid && ui.invalid.has(node.uid);
  const fs = invalid && !st.fg ? { ...st, fg: 'bright-red' } : st;

  if (node.selectSize <= 1) {
    const option = node.options[node.selectedIndex];
    const caption = option ? option.caption : '';
    const style = focused ? { ...fs, reverse: true } : fs;
    fillBg(canvas, r, style);
    let text = `[ ${caption} ▾ ]`;
    if (textWidth(text) > r.w) text = truncate(`[ ${caption}`, Math.max(0, r.w - 4)) + ' ▾ ]';
    canvas.text(r.x, r.y, truncate(text, r.w), style, r.w);
    return;
  }

  fillBg(canvas, r, st);
  const viewH = Math.min(r.h, node.options.length);
  ensureListScroll(node, node.options.length, viewH);
  for (let i = 0; i < viewH; i++) {
    const idx = node.scroll + i;
    const option = node.options[idx];
    if (!option) break;
    const marker = node.multiple
      ? node.selected.has(idx)
        ? '[x] '
        : '[ ] '
      : node.selectedIndex === idx
        ? '● '
        : '  ';
    const line = truncate(marker + option.caption, r.w);
    const style = focused && node.cursor === idx ? { ...fs, reverse: true } : fs;
    canvas.text(r.x, r.y + i, line, style, r.w);
  }
}

function drawMenu(node, canvas, ui, inherited) {
  const r = node.rect;
  const st = styleOf(node, ui, inherited);
  const focused = ui.focusUid === node.uid;
  fillBg(canvas, r, st);
  const viewH = Math.min(r.h, node.items.length);
  ensureListScroll(node, node.items.length, viewH);
  for (let i = 0; i < viewH; i++) {
    const idx = node.scroll + i;
    const item = node.items[idx];
    if (!item) break;
    const style = focused && node.cursor === idx ? { ...st, reverse: true } : st;
    const hintW = Math.min(textWidth(item.hint), Math.max(0, r.w - 4));
    const capW = r.w - hintW - (hintW ? 1 : 0);
    canvas.text(r.x, r.y + i, truncate(item.caption, capW), style, capW);
    if (hintW > 0) {
      canvas.text(r.x + r.w - hintW, r.y + i, item.hint, { ...style, dim: true }, hintW);
    }
  }
}

function drawFilepicker(node, canvas, ui, inherited) {
  const r = node.rect;
  initFilepicker(node);
  const st = styleOf(node, ui, inherited);
  const focused = ui.focusUid === node.uid;
  const label = collapse(node.text);
  let y = r.y;
  if (label) {
    canvas.text(r.x, y, truncate(label, r.w), st, r.w);
    y++;
  }
  const saveH = node.mode === 'save' ? 1 : 0;
  const listH = r.h - (label ? 1 : 0) - 1 - saveH;
  if (listH < 0) return;

  canvas.text(r.x, y, truncate(displayPath(node.cwd), r.w), { ...st, dim: true }, r.w);
  y++;

  const viewH = Math.max(0, listH);
  ensureListScroll(node, node.entries.length, viewH);
  if (node.dirError) {
    canvas.text(r.x, y, truncate(node.dirError, r.w), { ...st, fg: 'bright-red', dim: true }, r.w);
  } else {
    for (let i = 0; i < viewH; i++) {
      const entry = node.entries[node.scroll + i];
      if (!entry) break;
      const selected = node.multiple && node.selected.has(entry.path);
      const marker = selected ? '*' : ' ';
      const name = entry.name + (entry.isDir ? '/' : '');
      const style = focused && node.cursor === node.scroll + i ? { ...st, reverse: true } : st;
      canvas.text(r.x, y + i, truncate(marker + ' ' + name, r.w), style, r.w);
    }
  }

  if (node.mode === 'save') {
    const sy = r.y + r.h - 1;
    canvas.text(r.x, sy, 'Name: ', st, Math.min(r.w, 6));
    const nameW = Math.max(0, r.w - 6);
    canvas.text(r.x + 6, sy, truncate(node.name || '', nameW), st, nameW);
    if (focused) {
      const cx = r.x + 6 + Math.min(textWidth(node.name || ''), Math.max(0, nameW - 1));
      ui.cursor = { x: cx, y: sy, visible: true };
    }
  }
}

function drawCalendar(node, canvas, ui, inherited) {
  const r = node.rect;
  const st = styleOf(node, ui, inherited);
  const d = node.date;
  const first = startOfMonth(d);
  const lead =
    (first.getUTCDay() - (node.weekStart === 'mon' ? 1 : 0) + 7) % 7;
  const count = daysInMonth(d);

  canvas.text(
    r.x,
    r.y,
    padLine(`${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`, Math.min(21, r.w), 'center'),
    { ...st, bold: true },
    r.w
  );
  const names =
    node.weekStart === 'mon'
      ? ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
      : ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  if (r.h > 1) {
    canvas.text(
      r.x,
      r.y + 1,
      names.map((n) => ' ' + n).join(''),
      { ...st, dim: true },
      r.w
    );
  }
  const rows = Math.min(6, Math.max(0, r.h - 2));
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < 7; col++) {
      const idx = row * 7 + col - lead;
      if (idx < 0 || idx >= count) continue;
      const date = addDays(first, idx);
      const thisMonth = date.getUTCMonth() === d.getUTCMonth();
      let style = st;
      if (!thisMonth) style = { ...st, dim: true };
      if (node.date.getTime() === date.getTime()) {
        style = { ...st, reverse: true, bold: true };
      }
      canvas.text(
        r.x + col * 3,
        r.y + 2 + row,
        ' ' + String(date.getUTCDate()).padStart(2, ' '),
        style,
        3
      );
    }
  }
}

function drawProgress(node, canvas, ui, inherited) {
  const r = node.rect;
  const st = styleOf(node, ui, inherited);
  if (r.w < 4) return;
  const inner = r.w - 2;
  const cells = new Array(inner).fill('░');
  if (node.indeterminate) {
    const block = Math.max(1, Math.floor(inner / 4));
    const phase = Math.floor(Date.now() / 140);
    const pos = (phase % (inner + block)) - block;
    for (let i = 0; i < block; i++) {
      const at = pos + i;
      if (at >= 0 && at < inner) cells[at] = '█';
    }
  } else {
    const ratio = Math.max(0, Math.min(1, node.progressValue / node.progressMax));
    const filled = Math.round(inner * ratio);
    for (let i = 0; i < filled; i++) cells[i] = '█';
  }
  canvas.text(r.x, r.y, '[' + cells.join('') + ']', st, r.w);
}

function drawStatus(win, canvas, ui) {
  const r = win.rect;
  if (!r || r.w < 4 || r.h < 1) return;
  const y = r.y + r.h - 1;
  const w = r.w - 4;
  const text = truncate(` ${ui.error} `, w);
  canvas.text(r.x + 2, y, text, { fg: 'bright-red', bold: true, reverse: true }, w);
}

export function drawDropdown(node, canvas, ui) {
  const r = node.rect;
  if (!r) return;
  const count = node.options.length;
  const rows = Math.max(1, Math.min(count, 8));
  const st = resolveStyle(ui.rules, node, ui, {});
  // A dropdown floats over the widgets below it, so its rectangle must be
  // opaque even when the theme leaves the background unset.
  const base = st.bg ? st : { ...st, bg: 'default' };
  const border = { fg: st['border-fg'] ?? st.fg, bg: base.bg };
  let w = r.w;
  for (const option of node.options) {
    w = Math.max(w, Math.min(canvas.w - 2, textWidth(option.caption) + 6));
  }
  w = Math.max(6, Math.min(w, canvas.w - Math.max(0, r.x) - 1));
  const h = rows + 2;
  let y = r.y + 1;
  if (y + h > canvas.h) y = Math.max(0, r.y - h + 1);
  if (y + h > canvas.h) y = Math.max(0, canvas.h - h);
  const x = Math.max(0, Math.min(r.x, canvas.w - w));

  fillBg(canvas, { x, y, w, h }, base);
  canvas.box(x, y, w, h, 'single', border, '', border);
  ensureListScroll(node, count, rows);
  for (let i = 0; i < rows; i++) {
    const idx = node.scroll + i;
    const option = node.options[idx];
    if (!option) break;
    const style = node.cursor === idx ? { ...base, reverse: true } : base;
    const marker = node.multiple
      ? node.selected.has(idx)
        ? '[x] '
        : '[ ] '
      : '';
    canvas.text(x + 1, y + 1 + i, truncate(marker + option.caption, w - 2), style, w - 2);
  }
}
