// Document model: parse XML, validate it, build the widget tree, resolve
// styles/themes, evaluate show-if conditions and produce output values.

import { parseXml, XmlError } from './xml.js';
import { ELEMENTS, validateStructure } from './schema.js';
import {
  baseRules,
  parseStyleSheet,
  sortRules,
  parseInlineStyle,
  StyleError,
} from './style.js';
import {
  collapse,
  slugify,
  parseISODate,
  formatISO,
  clampDate,
  todayISO,
} from './util.js';
import { filepickerValue } from './files.js';

export class DocError extends Error {
  constructor(message, file, line, col) {
    super(message);
    this.name = 'DocError';
    this.file = file;
    this.line = line;
    this.col = col;
  }
}

const ID_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = new Set(['button', 'window']);
const OUTPUT_TAGS = new Set([
  'input',
  'textarea',
  'checkbox',
  'group',
  'select',
  'menu',
  'tabs',
  'filepicker',
  'calendar',
]);

export function loadDocument(source, opts = {}) {
  const file = opts.file || '<stdin>';
  const vars = opts.vars || {};
  const themeRules = opts.themeRules || [];
  const docFromStdin = !!opts.docFromStdin;

  const fail = (message, line = 1, col = 1) => {
    throw new DocError(message, file, line, col);
  };

  // ---- parse ----
  let root;
  try {
    root = parseXml(source);
  } catch (err) {
    if (err instanceof XmlError) fail(err.message, err.line, err.col);
    throw err;
  }
  validateStructure(root, fail);

  // ---- interpolation ----
  const interpolate = (text, node) =>
    String(text).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_m, name, def) => {
      if (Object.prototype.hasOwnProperty.call(vars, name)) return vars[name];
      if (def !== undefined) return def;
      fail(
        `undefined variable "\${${name}}" (pass --set ${name}=...)`,
        node.line,
        node.col
      );
    });

  const interpolateTree = (el) => {
    for (const [name, value] of Object.entries(el.attrs)) {
      el.attrs[name] = interpolate(value, el);
    }
    for (const t of el.textNodes) t.text = interpolate(t.text, el);
    el.text = el.textNodes.map((t) => t.text).join('');
    for (const child of el.children) interpolateTree(child);
  };
  interpolateTree(root);

  // ---- styles ----
  let docRules = [];
  const styleEls = root.children.filter((c) => c.tag === 'style');
  if (styleEls.length) {
    const styleEl = styleEls[0];
    const text = styleEl.textNodes.map((t) => t.text).join('');
    const first = styleEl.textNodes[0] || { line: styleEl.line, col: styleEl.col + 7 };
    try {
      docRules = parseStyleSheet(text, first.line, first.col);
    } catch (err) {
      if (err instanceof StyleError) fail(err.message, err.line, err.col);
      throw err;
    }
  }
  let styleRules;
  try {
    styleRules = sortRules([...baseRules(), ...themeRules, ...docRules]);
  } catch (err) {
    if (err instanceof StyleError) fail(err.message, err.line, err.col);
    throw err;
  }

  // ---- build raw tree ----
  let uidCounter = 1;

  const mkNode = (tag, attrs, text, line, col, parent) => {
    const n = {
      tag,
      attrs: attrs || {},
      text,
      rawText: text,
      line,
      col,
      parent,
      uid: uidCounter++,
      id: (attrs && attrs.id) || null,
      classes:
        attrs && attrs.class
          ? collapse(attrs.class)
              .split(' ')
              .filter(Boolean)
          : [],
      children: [],
      visible: true,
      disabled: false,
      autofocus: false,
      sizeSpec: {
        width: { type: 'auto' },
        height: { type: 'auto' },
      },
    };
    return n;
  };

  const rawTree = (el, parent) => {
    const n = mkNode(el.tag, el.attrs, el.text, el.line, el.col, parent);
    n.children = el.children.map((c) => rawTree(c, n));
    return n;
  };

  const buildShortcut = (el) => {
    const w = mkNode('window', { ...el.attrs }, '', el.line, el.col, null);
    w.isWindow = true;
    w.shortcut = el.tag;
    const label = mkNode('label', {}, el.text, el.line, el.col, w);
    w.children.push(label);
    w.children.push(mkNode('spacer', {}, '', el.line, el.col, w));

    if (el.tag !== 'infobox') {
      const buttons = mkNode('buttons', { align: 'center' }, '', el.line, el.col, w);
      const addButton = (caption, value, extra = {}) => {
        const b = mkNode(
          'button',
          { value, ...extra },
          caption,
          el.line,
          el.col,
          buttons
        );
        buttons.children.push(b);
      };
      if (el.tag === 'msgbox') {
        addButton('OK', 'ok', { default: 'true' });
      } else if (el.tag === 'yesno') {
        const preferred = el.attrs.default || 'yes';
        addButton(el.attrs['yes-label'] ?? 'Yes', 'yes', {
          default: preferred === 'yes' ? 'true' : 'false',
        });
        addButton(el.attrs['no-label'] ?? 'No', 'no', {
          cancel: 'true',
          default: preferred === 'yes' ? 'false' : 'true',
        });
      } else if (el.tag === 'confirm') {
        const preferred = el.attrs.default || 'ok';
        addButton(el.attrs['ok-label'] ?? 'OK', 'ok', {
          default: preferred === 'ok' ? 'true' : 'false',
        });
        addButton(el.attrs['cancel-label'] ?? 'Cancel', 'cancel', {
          cancel: 'true',
          default: preferred === 'ok' ? 'false' : 'true',
        });
      }
      w.children.push(buttons);
    }
    normalizeTree(w);
    return w;
  };

  // ---- normalization helpers ----
  const boolAttr = (n, name, def = false) => {
    const v = n.attrs[name];
    if (v === undefined) return def;
    if (v !== 'true' && v !== 'false') {
      fail(`"${name}" on <${n.tag}> must be true or false`, n.line, n.col);
    }
    return v === 'true';
  };

  const intAttr = (n, name, def, min = 0) => {
    const v = n.attrs[name];
    if (v === undefined) return def;
    const num = Number(v);
    if (!Number.isInteger(num) || num < min) {
      fail(`"${name}" on <${n.tag}> must be an integer >= ${min}`, n.line, n.col);
    }
    return num;
  };

  const numAttr = (n, name, def) => {
    const v = n.attrs[name];
    if (v === undefined) return def;
    const num = Number(v);
    if (!Number.isFinite(num)) {
      fail(`"${name}" on <${n.tag}> must be a number`, n.line, n.col);
    }
    return num;
  };

  const sizeAttr = (n, name) => {
    const v = n.attrs[name];
    if (v === undefined) return { type: 'auto' };
    if (v === 'auto' || v === 'fill') return { type: v };
    if (/^\d+$/.test(v)) return { type: 'cells', n: Number(v) };
    if (/^\d+%$/.test(v)) return { type: 'percent', n: Number(v.slice(0, -1)) };
    fail(`"${name}" on <${n.tag}> must be a number, "50%", "fill" or "auto"`, n.line, n.col);
  };

  const choice = (n, name, def, allowed) => {
    const v = n.attrs[name] ?? def;
    if (!allowed.includes(v)) {
      fail(`"${name}" on <${n.tag}> must be one of: ${allowed.join(', ')}`, n.line, n.col);
    }
    return v;
  };

  const normalizeNode = (n) => {
    n.disabled = boolAttr(n, 'disabled', false);
    n.autofocus = boolAttr(n, 'autofocus', false);

    switch (n.tag) {
      case 'window': {
        n.isWindow = true;
        n.title = n.attrs.title ?? '';
        n.border = choice(n, 'border', 'single', ['single', 'double', 'rounded', 'none']);
        n.center = boolAttr(n, 'center', true);
        n.padding = intAttr(n, 'padding', 1, 0);
        n.sizeSpec = {
          width: sizeAttr(n, 'width'),
          height: sizeAttr(n, 'height'),
        };
        break;
      }
      case 'pane': {
        n.dir = choice(n, 'dir', 'column', ['column', 'row']);
        n.gap = intAttr(n, 'gap', 0, 0);
        n.padding = intAttr(n, 'padding', 0, 0);
        n.title = n.attrs.title ?? '';
        n.scroll = boolAttr(n, 'scroll', false);
        n.sizeSpec = {
          width: sizeAttr(n, 'width'),
          height: sizeAttr(n, 'height'),
        };
        break;
      }
      case 'tabs': {
        n.active = 0;
        n.sizeSpec = {
          width: sizeAttr(n, 'width'),
          height: sizeAttr(n, 'height'),
        };
        if (!n.children.length) fail('<tabs> needs at least one <tab>', n.line, n.col);
        n.children.forEach((tab, i) => {
          tab.index = i;
          tab.title = tab.attrs.title ?? '';
          tab.value = tab.attrs.value ?? slugify(tab.title, `tab${i + 1}`);
        });
        break;
      }
      case 'group': {
        n.dir = choice(n, 'dir', 'column', ['column', 'row']);
        const checked = n.children.filter((r) => r.tag === 'radio' && r.checked);
        if (checked.length > 1) {
          fail('only one radio in a group may be checked', checked[1].line, checked[1].col);
        }
        break;
      }
      case 'buttons':
        n.align = choice(n, 'align', 'center', ['left', 'center', 'right']);
        break;

      case 'label':
        n.align = choice(n, 'align', 'left', ['left', 'center', 'right']);
        n.wrap = choice(n, 'wrap', 'true', ['true', 'false', 'pre']);
        n.text =
          n.wrap === 'pre'
            ? String(n.rawText).replace(/^\s+|\s+$/g, '')
            : collapse(n.rawText);
        n.rawText = n.text;
        if (n.attrs.style) {
          try {
            n.inlineStyle = parseInlineStyle(n.attrs.style);
          } catch (err) {
            fail(err.message, n.line, n.col);
          }
        }
        break;

      case 'separator':
        n.char = n.attrs.char ?? '─';
        break;

      case 'spacer':
        n.spacerSize = n.attrs.size === undefined ? null : intAttr(n, 'size', 0, 0);
        break;

      case 'input': {
        n.inputType = choice(n, 'type', 'text', ['text', 'password', 'number']);
        n.value = String(n.attrs.default ?? '').replace(/[\r\n]+/g, ' ');
        n.cursor = n.value.length;
        n.viewOffset = 0;
        n.required = boolAttr(n, 'required', false);
        n.placeholder = n.attrs.placeholder ?? '';
        n.minlength = intAttr(n, 'minlength', 0, 0);
        n.maxlength = intAttr(n, 'maxlength', 0, 0);
        n.min = n.attrs.min === undefined ? null : numAttr(n, 'min', 0);
        n.max = n.attrs.max === undefined ? null : numAttr(n, 'max', 0);
        n.error = n.attrs.error ?? null;
        n.pattern = n.attrs.pattern ?? null;
        if (n.pattern) {
          try {
            n.patternRe = new RegExp(n.pattern);
          } catch (err) {
            fail(`invalid pattern "${n.pattern}": ${err.message}`, n.line, n.col);
          }
        }
        break;
      }
      case 'textarea': {
        n.rows = intAttr(n, 'rows', 4, 1);
        n.value = String(n.attrs.default ?? '');
        n.cursor = n.value.length;
        n.required = boolAttr(n, 'required', false);
        n.maxlength = intAttr(n, 'maxlength', 0, 0);
        n.error = n.attrs.error ?? null;
        n.scrollTop = 0;
        break;
      }
      case 'checkbox':
        n.checked = boolAttr(n, 'checked', false);
        break;
      case 'radio':
        n.value = n.attrs.value ?? '';
        n.checked = boolAttr(n, 'checked', false);
        break;

      case 'select': {
        n.multiple = boolAttr(n, 'multiple', false);
        n.selectSize = intAttr(n, 'size', 1, 1);
        if (n.multiple && n.selectSize <= 1) n.selectSize = 4;
        n.options = n.children.map((o) => ({
          value: o.attrs.value ?? collapse(o.text),
          caption: collapse(o.text) || o.attrs.value || '',
          selected: boolAttr(o, 'selected', false),
        }));
        n.selected = new Set();
        n.options.forEach((o, i) => {
          if (o.selected) n.selected.add(i);
        });
        if (!n.multiple) {
          let idx = n.options.findIndex((o) => o.selected);
          if (idx < 0) idx = 0;
          n.selectedIndex = idx;
          n.selected = new Set([idx]);
        } else {
          n.selectedIndex = n.selected.size ? Math.min(...n.selected) : 0;
        }
        n.cursor = n.selectedIndex;
        n.scroll = 0;
        break;
      }
      case 'menu': {
        n.items = n.children.map((item) => ({
          value: item.attrs.value ?? collapse(item.text),
          caption: collapse(item.text) || item.attrs.value || '',
          hint: item.attrs.hint ?? '',
        }));
        n.cursor = 0;
        n.scroll = 0;
        break;
      }
      case 'filepicker': {
        n.mode = choice(n, 'mode', 'file', ['file', 'dir', 'save']);
        n.start = n.attrs.start ?? '.';
        n.filter = n.attrs.filter ?? null;
        n.multiple = boolAttr(n, 'multiple', false);
        n.showHidden = boolAttr(n, 'hidden', false);
        n.required = boolAttr(n, 'required', false);
        n.pickerReady = false;
        break;
      }
      case 'calendar': {
        n.weekStart = choice(n, 'week-start', 'sun', ['sun', 'mon']);
        n.minDate = n.attrs.min ? parseISODate(n.attrs.min) : null;
        n.maxDate = n.attrs.max ? parseISODate(n.attrs.max) : null;
        if (n.attrs.min && !n.minDate) {
          fail('"min" must be YYYY-MM-DD', n.line, n.col);
        }
        if (n.attrs.max && !n.maxDate) {
          fail('"max" must be YYYY-MM-DD', n.line, n.col);
        }
        let date = parseISODate(n.attrs.default ?? 'today');
        if (!date) fail('"default" must be YYYY-MM-DD or "today"', n.line, n.col);
        n.date = clampDate(date, n.minDate, n.maxDate);
        break;
      }
      case 'progress': {
        n.progressMax = numAttr(n, 'max', 100);
        if (n.progressMax <= 0) fail('"max" must be greater than zero', n.line, n.col);
        n.progressValue = numAttr(n, 'value', 0);
        n.indeterminate = boolAttr(n, 'indeterminate', false);
        n.source = n.attrs.source ?? null;
        n.labelFor = n.attrs['label-for'] ?? null;
        n.autoclose = boolAttr(n, 'autoclose', false);
        if (n.source) {
          const s = n.source;
          if (s !== 'stdin' && !s.startsWith('file:') && !s.startsWith('cmd:')) {
            fail('"source" must be "stdin", "file:<path>" or "cmd:<command>"', n.line, n.col);
          }
          if (s === 'stdin' && docFromStdin) {
            fail('a "stdin" progress feed needs the document to come from a file', n.line, n.col);
          }
          if (n.id == null) {
            fail('<progress> with a source or label-for requires an id', n.line, n.col);
          }
        }
        break;
      }
      case 'button': {
        n.caption = collapse(n.text);
        n.value = n.attrs.value ?? (n.caption.toLowerCase() || 'ok');
        n.default = boolAttr(n, 'default', false);
        n.cancel = boolAttr(n, 'cancel', false);
        n.gotoId = n.attrs.goto ?? null;
        n.validate = n.attrs.validate === 'false' ? false : true;
        if (n.attrs.validate !== undefined && n.attrs.validate !== 'true' && n.attrs.validate !== 'false') {
          fail('"validate" must be true or false', n.line, n.col);
        }
        if (n.attrs.hotkey !== undefined) {
          if (!/^[A-Za-z]$/.test(n.attrs.hotkey)) {
            fail('"hotkey" must be a single letter', n.line, n.col);
          }
          n.hotkey = n.attrs.hotkey.toLowerCase();
        } else {
          n.hotkey = null;
        }
        break;
      }
      default:
        break;
    }
  };

  const normalizeTree = (n) => {
    for (const child of n.children) normalizeTree(child);
    normalizeNode(n);
  };

  // ---- windows ----
  const windows = [];
  for (const el of root.children) {
    if (el.tag === 'style') continue;
    const win = el.tag === 'window' ? rawTree(el, null) : buildShortcut(el);
    if (el.tag === 'window') normalizeTree(win);
    win.isWindow = true;
    windows.push(win);
  }

  windows.forEach((win, i) => {
    win.index = i;
    win.key = win.id || `@window${i}`;
  });

  const windowsById = new Map();
  for (const win of windows) {
    if (win.id) windowsById.set(win.id, win);
  }

  const allNodes = [];
  const byUid = new Map();
  const byId = new Map();

  const assignWindow = (n, win) => {
    n.window = win;
    n.windowKey = win.key;
    for (const child of n.children) assignWindow(child, win);
  };
  for (const win of windows) assignWindow(win, win);

  const collectIds = (n) => {
    allNodes.push(n);
    byUid.set(n.uid, n);
    if (n.id) {
      if (!ID_RE.test(n.id)) {
        fail(`invalid id "${n.id}": use letters, digits and underscore, not starting with a digit`, n.line, n.col);
      }
      if (RESERVED.has(n.id)) {
        fail(`"${n.id}" is a reserved output key and cannot be an id`, n.line, n.col);
      }
      if (byId.has(n.id)) {
        fail(`duplicate id "${n.id}"`, n.line, n.col);
      }
      byId.set(n.id, n);
    }
    for (const child of n.children) collectIds(child);
  };
  for (const win of windows) collectIds(win);

  for (const n of allNodes) {
    const def = ELEMENTS[n.tag];
    if (def && def.idRequired && !n.id) {
      fail(`<${n.tag}> requires an id`, n.line, n.col);
    }
  }

  const outputNodes = allNodes.filter((n) => OUTPUT_TAGS.has(n.tag));

  // ---- cross references ----
  for (const n of allNodes) {
    if (n.tag !== 'button' || !n.gotoId) continue;
    if (!windowsById.has(n.gotoId)) {
      fail(`goto target "${n.gotoId}" is not a window in this document`, n.line, n.col);
    }
  }

  for (const n of allNodes) {
    if (n.tag !== 'progress' || !n.labelFor) continue;
    const target = byId.get(n.labelFor);
    if (!target) {
      fail(`label-for target "${n.labelFor}" does not exist`, n.line, n.col);
    }
    if (target.tag !== 'label') {
      fail(`label-for target "${n.labelFor}" is not a <label>`, n.line, n.col);
    }
  }

  for (const win of windows) {
    const nodes = allNodes.filter((n) => n.window === win);
    const defaults = nodes.filter((n) => n.tag === 'button' && n.default);
    if (defaults.length > 1) {
      fail('more than one default button in this window', defaults[1].line, defaults[1].col);
    }
    const hotkeys = new Map();
    for (const b of nodes) {
      if (b.tag !== 'button' || !b.hotkey) continue;
      if (hotkeys.has(b.hotkey)) {
        fail(`duplicate hotkey "${b.hotkey}" in this window`, b.line, b.col);
      }
      hotkeys.set(b.hotkey, b);
    }
  }

  // ---- conditions ----
  const tokenizeCondition = (expr, node) => {
    const toks = [];
    let i = 0;
    while (i < expr.length) {
      const c = expr[i];
      if (/\s/.test(c)) {
        i++;
        continue;
      }
      if (c === '(' || c === ')') {
        toks.push({ type: c });
        i++;
        continue;
      }
      if (c === '=') {
        toks.push({ type: '=' });
        i++;
        continue;
      }
      if (c === '!') {
        if (expr[i + 1] === '=') {
          toks.push({ type: '!=' });
          i += 2;
        } else {
          toks.push({ type: '!' });
          i++;
        }
        continue;
      }
      if (c === '"' || c === "'") {
        const quote = c;
        i++;
        let out = '';
        let closed = false;
        while (i < expr.length) {
          if (expr[i] === '\\' && i + 1 < expr.length) {
            out += expr[i + 1];
            i += 2;
            continue;
          }
          if (expr[i] === quote) {
            i++;
            closed = true;
            break;
          }
          out += expr[i++];
        }
        if (!closed) fail('unterminated quoted value in show-if', node.line, node.col);
        toks.push({ type: 'string', value: out });
        continue;
      }
      const start = i;
      while (i < expr.length && !/[\s()=!]/.test(expr[i])) i++;
      const word = expr.slice(start, i);
      if (word === 'and' || word === 'or') toks.push({ type: word });
      else toks.push({ type: 'word', value: word });
    }
    return toks;
  };

  const compileCondition = (expr, node) => {
    const toks = tokenizeCondition(expr, node);
    const refs = [];
    let pos = 0;
    const peek = () => toks[pos];
    const next = () => toks[pos++];

    const parseOr = () => {
      let left = parseAnd();
      while (peek() && peek().type === 'or') {
        next();
        left = { kind: 'or', left, right: parseAnd() };
      }
      return left;
    };
    const parseAnd = () => {
      let left = parseUnary();
      while (peek() && peek().type === 'and') {
        next();
        left = { kind: 'and', left, right: parseUnary() };
      }
      return left;
    };
    const parseUnary = () => {
      const t = peek();
      if (!t) fail('unexpected end of show-if condition', node.line, node.col);
      if (t.type === '!') {
        next();
        return { kind: 'not', expr: parseUnary() };
      }
      if (t.type === '(') {
        next();
        const inner = parseOr();
        if (!peek() || peek().type !== ')') {
          fail('expected ")" in show-if condition', node.line, node.col);
        }
        next();
        return inner;
      }
      if (t.type === 'word') {
        next();
        const ref = t.value;
        if (!ID_RE.test(ref)) {
          fail(`invalid id "${ref}" in show-if`, node.line, node.col);
        }
        const op = peek();
        if (op && (op.type === '=' || op.type === '!=')) {
          next();
          const value = peek();
          if (!value || (value.type !== 'word' && value.type !== 'string')) {
            fail(`missing value after "${ref}${op.type}" in show-if`, node.line, node.col);
          }
          next();
          refs.push(ref);
          return { kind: 'cmp', name: ref, op: op.type, value: value.value ?? '' };
        }
        refs.push(ref);
        return { kind: 'id', name: ref };
      }
      fail('unexpected token in show-if condition', node.line, node.col);
    };

    const ast = parseOr();
    if (pos !== toks.length) {
      fail('unexpected token in show-if condition', node.line, node.col);
    }
    return { ast, refs };
  };

  for (const n of allNodes) {
    if (n.attrs['show-if'] === undefined) continue;
    const { ast, refs } = compileCondition(n.attrs['show-if'], n);
    for (const ref of refs) {
      if (!byId.has(ref)) {
        fail(`show-if references unknown id "${ref}"`, n.line, n.col);
      }
      if (ref === n.id) {
        fail('show-if cannot reference the element itself', n.line, n.col);
      }
    }
    n.showIf = ast;
    n.showIfRefs = refs;
  }

  // show-if cycles
  {
    const state = new Map();
    const stack = [];
    const visit = (n) => {
      const s = state.get(n) || 0;
      if (s === 1) {
        fail(
          `show-if cycle: ${stack.map((x) => x.id || x.tag).concat(n.id || n.tag).join(' → ')}`,
          n.line,
          n.col
        );
      }
      if (s === 2) return;
      state.set(n, 1);
      stack.push(n);
      for (const ref of n.showIfRefs || []) visit(byId.get(ref));
      stack.pop();
      state.set(n, 2);
    };
    for (const n of allNodes) if (n.showIf) visit(n);
  }

  const doc = {
    file,
    root,
    windows,
    windowsById,
    allNodes,
    outputNodes,
    byId,
    byUid,
    styleRules,
    version: root.attrs.version ?? null,
  };
  refreshVisibility(doc);
  return doc;
}

// ---- values and visibility ----

export function menuValue(node) {
  const item = node.items[node.cursor];
  return item ? item.value : '';
}

export function selectValue(node) {
  if (node.multiple) {
    return node.options
      .filter((_o, i) => node.selected.has(i))
      .map((o) => o.value);
  }
  const o = node.options[node.selectedIndex];
  return o ? o.value : '';
}

export function groupValue(node) {
  const checked = node.children.find((r) => r.tag === 'radio' && r.checked);
  return checked ? checked.value : '';
}

export function tabsValue(node) {
  const tab = node.children[node.active];
  return tab ? tab.value : '';
}

export function nodeValue(node) {
  switch (node.tag) {
    case 'input': {
      if (node.inputType === 'number' && node.value !== '') {
        const n = Number(node.value);
        return Number.isFinite(n) ? n : node.value;
      }
      return node.value;
    }
    case 'textarea':
      return node.value;
    case 'checkbox':
      return !!node.checked;
    case 'group':
      return groupValue(node);
    case 'select':
      return selectValue(node);
    case 'menu':
      return menuValue(node);
    case 'tabs':
      return tabsValue(node);
    case 'filepicker':
      return filepickerValue(node);
    case 'calendar':
      return formatISO(node.date);
    default:
      return undefined;
  }
}

export function nodeTruthy(node) {
  switch (node.tag) {
    case 'input':
    case 'textarea':
      return node.value !== '';
    case 'checkbox':
      return !!node.checked;
    case 'group':
      return groupValue(node) !== '';
    case 'select': {
      if (node.multiple) return node.selected.size > 0;
      return selectValue(node) !== '';
    }
    case 'menu':
      return menuValue(node) !== '';
    case 'tabs':
      return tabsValue(node) !== '';
    case 'filepicker': {
      const v = filepickerValue(node);
      return Array.isArray(v) ? v.length > 0 : v !== '';
    }
    case 'calendar':
      return true;
    case 'label':
      return collapse(node.text) !== '';
    case 'progress':
      return (node.progressValue || 0) > 0;
    default:
      return false;
  }
}

export function refreshVisibility(doc) {
  const memo = new Map();

  const cond = (node) => {
    if (memo.has(node)) return memo.get(node);
    memo.set(node, false);
    let value = true;
    if (node.showIf) {
      const evalAst = (ast) => {
        switch (ast.kind) {
          case 'and':
            return evalAst(ast.left) && evalAst(ast.right);
          case 'or':
            return evalAst(ast.left) || evalAst(ast.right);
          case 'not':
            return !evalAst(ast.expr);
          case 'id': {
            const target = doc.byId.get(ast.name);
            return !!(target && cond(target) && nodeTruthy(target));
          }
          case 'cmp': {
            const target = doc.byId.get(ast.name);
            if (!target || !cond(target)) return false;
            const v = nodeValue(target);
            if (Array.isArray(v)) {
              const hit = v.map(String).includes(String(ast.value));
              return ast.op === '=' ? hit : !hit;
            }
            const equal = String(v) === String(ast.value);
            return ast.op === '=' ? equal : !equal;
          }
          default:
            return false;
        }
      };
      value = evalAst(node.showIf);
    }
    memo.set(node, value);
    return value;
  };

  const walk = (node, parentVisible) => {
    let tabActive = true;
    if (node.parent && node.parent.tag === 'tabs') {
      tabActive = node.parent.children[node.parent.active] === node;
    }
    // A tab itself stays visible so its title can be drawn in the tab bar;
    // only its contents are hidden while another tab is active.
    node.visible = parentVisible && cond(node);
    for (const child of node.children) walk(child, node.visible && tabActive);
  };

  for (const win of doc.windows) walk(win, true);
}

export function collectValues(doc, visitedWindows, activeWindow, buttonValue) {
  const values = {};
  for (const node of doc.outputNodes) {
    if (!visitedWindows.has(node.windowKey)) continue;
    if (!node.visible || node.disabled) continue;
    const value = nodeValue(node);
    if (value === undefined) continue;
    values[node.id] = value;
  }
  if (buttonValue !== null && buttonValue !== undefined) {
    values.button = buttonValue;
  }
  if (activeWindow.id) values.window = activeWindow.id;
  return values;
}

export function windowForId(doc, id) {
  return doc.windowsById.get(id) || null;
}
