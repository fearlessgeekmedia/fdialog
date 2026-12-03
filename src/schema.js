// Structural schema for fdialog documents. Unknown elements and attributes are
// errors so typos are caught before anything is drawn.

const INPUT_COMMON = ['disabled', 'autofocus', 'show-if', 'class'];

const CONTENT = [
  'pane',
  'tabs',
  'group',
  'buttons',
  'label',
  'separator',
  'spacer',
  'input',
  'textarea',
  'checkbox',
  'select',
  'menu',
  'filepicker',
  'calendar',
  'progress',
];

const SHORTCUT_BASE = ['id', 'title', 'width', 'height', 'border', 'class'];

export const ELEMENTS = {
  fdialog: {
    attrs: ['version'],
    children: ['style', 'window', 'msgbox', 'yesno', 'confirm', 'infobox'],
    text: false,
  },
  style: { attrs: [], children: [], text: true },

  window: {
    attrs: ['id', 'title', 'width', 'height', 'border', 'center', 'padding', 'class'],
    children: CONTENT,
    text: false,
  },
  pane: {
    attrs: ['dir', 'gap', 'padding', 'title', 'width', 'height', 'scroll', 'show-if', 'class'],
    children: CONTENT,
    text: false,
  },
  tabs: {
    attrs: ['id', 'width', 'height', 'show-if', 'class'],
    children: ['tab'],
    text: false,
    idRequired: true,
  },
  tab: { attrs: ['title', 'value'], children: CONTENT, text: false },
  group: {
    attrs: ['id', 'dir', 'show-if', 'class'],
    children: ['radio'],
    text: false,
    idRequired: true,
    minChildren: 1,
  },
  buttons: { attrs: ['align', 'class', 'show-if'], children: ['button'], text: false },

  label: {
    attrs: ['id', 'align', 'wrap', 'style', 'class', 'show-if'],
    children: [],
    text: true,
  },
  separator: { attrs: ['char', 'class', 'show-if'], children: [], text: false },
  spacer: { attrs: ['size', 'class', 'show-if'], children: [], text: false },

  input: {
    attrs: [
      'id',
      'type',
      'default',
      'placeholder',
      'required',
      'pattern',
      'minlength',
      'maxlength',
      'min',
      'max',
      'error',
      ...INPUT_COMMON,
    ],
    children: [],
    text: true,
    idRequired: true,
  },
  textarea: {
    attrs: ['id', 'rows', 'default', 'required', 'maxlength', 'error', ...INPUT_COMMON],
    children: [],
    text: true,
    idRequired: true,
  },
  checkbox: {
    attrs: ['id', 'checked', ...INPUT_COMMON],
    children: [],
    text: true,
    idRequired: true,
  },
  radio: {
    attrs: ['value', 'checked', ...INPUT_COMMON],
    children: [],
    text: true,
    requiredAttrs: ['value'],
  },
  select: {
    attrs: ['id', 'size', 'multiple', ...INPUT_COMMON],
    children: ['option'],
    text: false,
    idRequired: true,
    minChildren: 1,
  },
  option: { attrs: ['value', 'selected'], children: [], text: true },
  menu: {
    attrs: ['id', 'disabled', 'autofocus', 'show-if', 'class'],
    children: ['item'],
    text: false,
    idRequired: true,
    minChildren: 1,
  },
  item: { attrs: ['value', 'hint'], children: [], text: true },
  filepicker: {
    attrs: [
      'id',
      'mode',
      'start',
      'filter',
      'multiple',
      'hidden',
      'required',
      ...INPUT_COMMON,
    ],
    children: [],
    text: true,
    idRequired: true,
  },
  calendar: {
    attrs: ['id', 'default', 'min', 'max', 'week-start', ...INPUT_COMMON],
    children: [],
    text: false,
    idRequired: true,
  },
  progress: {
    attrs: ['id', 'value', 'max', 'indeterminate', 'source', 'label-for', 'autoclose', 'class', 'show-if'],
    children: [],
    text: false,
  },
  button: {
    attrs: ['value', 'default', 'cancel', 'hotkey', 'goto', 'validate', 'disabled', 'class'],
    children: [],
    text: true,
  },

  msgbox: { attrs: SHORTCUT_BASE, children: [], text: true },
  yesno: {
    attrs: [...SHORTCUT_BASE, 'default', 'yes-label', 'no-label'],
    children: [],
    text: true,
  },
  confirm: {
    attrs: [...SHORTCUT_BASE, 'default', 'ok-label', 'cancel-label'],
    children: [],
    text: true,
  },
  infobox: { attrs: [...SHORTCUT_BASE, 'timeout'], children: [], text: true },
};

export const SHORTCUTS = new Set(['msgbox', 'yesno', 'confirm', 'infobox']);

export function validateStructure(root, fail) {
  if (root.tag !== 'fdialog') {
    fail(`root element must be <fdialog>, found <${root.tag}>`, root.line, root.col);
  }

  const checkChildren = (el) => {
    const def = ELEMENTS[el.tag];
    if (!def) fail(`unknown element <${el.tag}>`, el.line, el.col);
    if (!/^[a-z][a-z0-9-]*$/.test(el.tag)) {
      fail(`element names must be lowercase, found <${el.tag}>`, el.line, el.col);
    }
    for (const [name, value] of Object.entries(el.attrs)) {
      if (!/^[a-z][a-z0-9-]*$/.test(name)) {
        const p = el.attrPos[name];
        fail(`attribute names must be lowercase: "${name}"`, p?.line ?? el.line, p?.col ?? el.col);
      }
      if (!def.attrs.includes(name)) {
        const p = el.attrPos[name];
        fail(
          `unknown attribute "${name}" on <${el.tag}>`,
          p?.line ?? el.line,
          p?.col ?? el.col
        );
      }
    }
    if (!def.text && el.text.trim()) {
      fail(`<${el.tag}> cannot contain text`, el.line, el.col);
    }
    if (el.children.length && !def.children.length) {
      fail(`<${el.tag}> cannot have child elements`, el.children[0].line, el.children[0].col);
    }
    for (const child of el.children) {
      if (!def.children.includes(child.tag)) {
        fail(`<${child.tag}> is not allowed inside <${el.tag}>`, child.line, child.col);
      }
      checkChildren(child);
    }
    if (def.minChildren && el.children.length < def.minChildren) {
      fail(`<${el.tag}> needs at least ${def.minChildren} child element(s)`, el.line, el.col);
    }
  };

  checkChildren(root);

  let styleCount = 0;
  let windows = 0;
  let sawWindow = false;
  for (const child of root.children) {
    if (child.tag === 'style') {
      styleCount++;
      if (styleCount > 1) fail('only one <style> block is allowed', child.line, child.col);
      if (sawWindow) fail('<style> must come before all windows', child.line, child.col);
    } else {
      sawWindow = true;
      windows++;
    }
  }
  if (!windows) fail('document contains no windows', root.line, root.col);
}
