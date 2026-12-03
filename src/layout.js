// Layout: resolve width/height specs, measure widgets, and assign rectangles.
// Windows are columns; panes/rows use flex-like distribution of the main axis.

import { textWidth, maxTextWidth, wrapText } from './util.js';

export const BUTTON_GAP = 2;

const FLOW_SKIP = new Set(['option', 'item', 'tab']);

export function chromeOf(node) {
  if (node.tag === 'window' || node.tag === 'pane') {
    const border =
      node.tag === 'window' ? node.border !== 'none' : !!node.title;
    return { b: border ? 1 : 0, p: node.padding ?? 0 };
  }
  return { b: 0, p: 0 };
}

export function inputParts(node, width) {
  const label = String(node.text ?? '').replace(/\s+/g, ' ').trim();
  const labelW = textWidth(label);
  // Put the label above the field when side by side would leave no room.
  const two = labelW > 0 && width < labelW + 14;
  return { label, labelW, two };
}

export function buttonWidth(btn) {
  return textWidth(btn.caption ?? '') + 4;
}

export function flowKids(node) {
  return node.children.filter((c) => c.visible && !FLOW_SKIP.has(c.tag));
}

function contentDir(node) {
  if (node.tag === 'window') return 'column';
  return node.dir || 'column';
}

function isFlexMain(kid, axis) {
  if (kid.tag === 'spacer' && kid.spacerSize === null) return true;
  const spec = axis === 'width' ? kid.sizeSpec.width : kid.sizeSpec.height;
  return spec.type === 'fill';
}

export function naturalWidth(node) {
  switch (node.tag) {
    case 'window': {
      const c = chromeOf(node);
      return contentNaturalWidth(node) + 2 * (c.b + c.p);
    }
    case 'pane': {
      const c = chromeOf(node);
      const kids = flowKids(node);
      let inner;
      if (contentDir(node) === 'row') {
        inner =
          kids.reduce((sum, k) => sum + naturalWidth(k), 0) +
          (node.gap || 0) * Math.max(0, kids.length - 1);
      } else {
        inner = kids.reduce((m, k) => Math.max(m, naturalWidth(k)), 0);
      }
      if (node.title) inner = Math.max(inner, textWidth(node.title) + 4);
      return inner + 2 * (c.b + c.p);
    }
    case 'tab': {
      const kids = flowKids(node);
      if (contentDir(node) === 'row') {
        return kids.reduce((s, k) => s + naturalWidth(k), 0);
      }
      return kids.reduce((m, k) => Math.max(m, naturalWidth(k)), 0);
    }
    case 'tabs': {
      const bar = node.children
        .filter((t) => t.visible)
        .reduce((s, t) => s + textWidth(t.title) + 3, 0);
      const tab = node.children[node.active];
      const content = tab && tab.visible ? naturalWidth(tab) : 0;
      return Math.max(bar + 2, content + 2, 12);
    }
    case 'group': {
      const radios = node.children.filter((r) => r.visible);
      if (node.dir === 'row') {
        return radios.reduce((s, r) => s + naturalWidth(r), 0) + Math.max(0, radios.length - 1) * 2;
      }
      return radios.reduce((m, r) => Math.max(m, naturalWidth(r)), 0);
    }
    case 'buttons': {
      const kids = node.children.filter((b) => b.visible);
      return (
        kids.reduce((s, b) => s + buttonWidth(b), 0) +
        BUTTON_GAP * Math.max(0, kids.length - 1)
      );
    }
    case 'label':
      return maxTextWidth(node.text, node.wrap);
    case 'separator':
      return 10;
    case 'spacer':
      return node.spacerSize ?? 0;
    case 'input': {
      const { labelW } = inputParts(node, Infinity);
      return labelW + (labelW ? 1 : 0) + 18;
    }
    case 'textarea': {
      const { labelW } = inputParts(node, Infinity);
      return Math.max(labelW, 24);
    }
    case 'checkbox':
    case 'radio':
      return textWidth(String(node.text ?? '').trim()) + 4;
    case 'select': {
      const longest = node.options.reduce(
        (m, o) => Math.max(m, textWidth(o.caption)),
        0
      );
      return Math.max(12, longest + (node.multiple ? 6 : 4));
    }
    case 'menu': {
      const longest = node.items.reduce(
        (m, it) => Math.max(m, textWidth(it.caption) + textWidth(it.hint) + 2),
        0
      );
      return Math.max(20, longest + 2);
    }
    case 'filepicker': {
      const { labelW } = inputParts(node, Infinity);
      return Math.max(38, labelW);
    }
    case 'calendar':
      return 21;
    case 'progress':
      return 30;
    case 'button':
      return buttonWidth(node);
    default:
      return 0;
  }
}

function contentNaturalWidth(node) {
  return naturalWidthForContent(node);
}

// Natural width of a container's contents, before chrome is added.
function naturalWidthForContent(node) {
  const kids = flowKids(node);
  if (!kids.length) return 0;
  if (contentDir(node) === 'row') {
    return (
      kids.reduce((s, k) => s + naturalWidth(k), 0) +
      (node.gap || 0) * Math.max(0, kids.length - 1)
    );
  }
  return kids.reduce((m, k) => Math.max(m, naturalWidth(k)), 0);
}

export function naturalHeight(node, width) {
  const w = Math.max(1, width);
  switch (node.tag) {
    case 'window':
    case 'pane': {
      const c = chromeOf(node);
      return contentNaturalHeight(node, w) + 2 * (c.b + c.p);
    }
    case 'tab':
    case 'group': {
      return contentNaturalHeight(node, w);
    }
    case 'tabs': {
      const tab = node.children[node.active];
      const content = tab && tab.visible ? naturalHeight(tab, w - 2) : 0;
      return content + 3;
    }
    case 'buttons':
      return 1;
    case 'label': {
      const text = String(node.text ?? '');
      if (node.wrap === 'pre') return Math.max(1, text.split('\n').length);
      return Math.max(1, wrapText(text, w, node.wrap).length);
    }
    case 'separator':
      return 1;
    case 'spacer':
      return node.spacerSize ?? 0;
    case 'input':
      return inputParts(node, w).two ? 2 : 1;
    case 'textarea':
      return (inputParts(node, w).labelW ? 1 : 0) + node.rows + 2;
    case 'checkbox':
    case 'radio':
      return 1;
    case 'select':
      return Math.max(1, Math.min(node.selectSize, node.options.length));
    case 'menu':
      return node.items.length;
    case 'filepicker':
      return (
        (inputParts(node, w).labelW ? 1 : 0) +
        1 +
        5 +
        (node.mode === 'save' ? 1 : 0)
      );
    case 'calendar':
      return 8;
    case 'progress':
      return 1;
    case 'button':
      return 1;
    default:
      return 0;
  }
}

function contentNaturalHeight(node, width) {
  const c = chromeOf(node);
  const innerW = Math.max(1, width - 2 * (c.b + c.p));
  const kids = flowKids(node);
  if (!kids.length) return 0;
  if (contentDir(node) === 'row') {
    return kids.reduce(
      (m, k) => Math.max(m, naturalHeight(k, Math.max(1, naturalWidth(k)))),
      0
    );
  }
  const total = kids.reduce((s, k) => s + naturalHeight(k, innerW), 0);
  return total + (node.gap || 0) * Math.max(0, kids.length - 1);
}

function crossSize(spec, avail) {
  if (spec.type === 'cells') return Math.min(spec.n, avail);
  if (spec.type === 'percent') {
    return Math.max(0, Math.floor((avail * spec.n) / 100));
  }
  return avail;
}

function allocate(kids, avail, gap, axis, measure) {
  const sizes = new Array(kids.length).fill(0);
  const flexIdx = [];
  let used = gap * Math.max(0, kids.length - 1);
  kids.forEach((kid, i) => {
    const spec = axis === 'width' ? kid.sizeSpec.width : kid.sizeSpec.height;
    if (spec.type === 'cells') {
      sizes[i] = spec.n;
      used += spec.n;
    } else if (spec.type === 'percent') {
      const v = Math.max(0, Math.floor((avail * spec.n) / 100));
      sizes[i] = v;
      used += v;
    } else if (isFlexMain(kid, axis)) {
      flexIdx.push(i);
    } else {
      const v = Math.max(0, Math.floor(measure(i)));
      sizes[i] = v;
      used += v;
    }
  });
  const remaining = Math.max(0, avail - used);
  if (flexIdx.length) {
    const each = Math.floor(remaining / flexIdx.length);
    let extra = remaining - each * flexIdx.length;
    for (const i of flexIdx) sizes[i] = each + (extra-- > 0 ? 1 : 0);
  }
  return sizes;
}

export function clearRects(node) {
  node.rect = null;
  for (const child of node.children) clearRects(child);
}

export function layoutWindow(win, termW, termH) {
  clearRects(win);

  let w = resolveSize(win.sizeSpec.width, termW, () => naturalWidth(win));
  w = Math.max(4, Math.min(Math.floor(w), termW));

  let h = resolveSize(win.sizeSpec.height, termH, () =>
    naturalHeight(win, w)
  );
  h = Math.max(3, Math.min(Math.floor(h), termH));

  const x = win.center ? Math.max(0, Math.floor((termW - w) / 2)) : 0;
  const y = win.center ? Math.max(0, Math.floor((termH - h) / 2)) : 0;
  layoutNode(win, x, y, w, h);
  return { x, y, w, h };
}

function resolveSize(spec, avail, auto) {
  if (spec.type === 'cells') return spec.n;
  if (spec.type === 'percent') return (avail * spec.n) / 100;
  if (spec.type === 'fill') return avail;
  return auto();
}

export function layoutNode(node, x, y, w, h) {
  if (w <= 0 || h <= 0) {
    node.rect = { x, y, w: Math.max(0, w), h: Math.max(0, h) };
    return;
  }
  node.rect = { x, y, w, h };

  switch (node.tag) {
    case 'window':
      layoutContainer(node, x, y, w, h, 'column', 0);
      break;
    case 'pane':
      layoutContainer(node, x, y, w, h, contentDir(node), node.gap || 0);
      break;
    case 'tab':
      layoutContainer(node, x, y, w, h, 'column', 0);
      break;
    case 'group':
      layoutContainer(node, x, y, w, h, contentDir(node), node.dir === 'row' ? 2 : 0);
      break;
    case 'tabs': {
      if (w < 2 || h < 2) break;
      const tab = node.children[node.active];
      if (tab && tab.visible) layoutNode(tab, x + 1, y + 1, w - 2, h - 2);
      break;
    }
    case 'buttons':
      layoutButtons(node, x, y, w, h);
      break;
    default:
      break;
  }
}

function layoutContainer(node, x, y, w, h, dir, gap) {
  const c = chromeOf(node);
  const innerX = x + c.b + c.p;
  const innerY = y + c.b + c.p;
  const innerW = w - 2 * (c.b + c.p);
  const innerH = h - 2 * (c.b + c.p);
  if (innerW <= 0 || innerH <= 0) return;
  layoutFlow(node, innerX, innerY, innerW, innerH, dir, gap);
}

export function layoutFlow(node, x, y, w, h, dir, gap) {
  const kids = flowKids(node);
  if (!kids.length) return;

  if (dir === 'row') {
    const widths = allocate(kids, w, gap, 'width', (i) => naturalWidth(kids[i]));
    let cx = x;
    kids.forEach((kid, i) => {
      const cw = Math.max(0, widths[i]);
      const ch = Math.max(0, crossSize(kid.sizeSpec.height, h));
      layoutNode(kid, cx, y, cw, ch);
      cx += cw + gap;
    });
  } else {
    const widths = kids.map((k) => crossSize(k.sizeSpec.width, w));
    const heights = allocate(kids, h, gap, 'height', (i) =>
      naturalHeight(kids[i], widths[i])
    );
    let cy = y;
    kids.forEach((kid, i) => {
      const ch = Math.max(0, heights[i]);
      layoutNode(kid, x, cy, Math.max(0, widths[i]), ch);
      cy += ch + gap;
    });
  }
}

function layoutButtons(node, x, y, w, h) {
  const kids = node.children.filter((b) => b.visible);
  if (!kids.length) return;
  const widths = kids.map(buttonWidth);
  const total =
    widths.reduce((a, b) => a + b, 0) + BUTTON_GAP * (kids.length - 1);
  let start;
  if (node.align === 'left') start = x;
  else if (node.align === 'right') start = x + w - total;
  else start = x + Math.floor((w - total) / 2);
  start = Math.max(x, Math.min(start, x + w - total));
  let cx = start;
  kids.forEach((kid, i) => {
    layoutNode(kid, cx, y, widths[i], 1);
    cx += widths[i] + BUTTON_GAP;
  });
}
