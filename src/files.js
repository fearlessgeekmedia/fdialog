// File picker backend: directory listing, filtering, navigation and values.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { globToRegExp } from './util.js';

export function expandHome(p) {
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function displayPath(p) {
  const home = os.homedir();
  if (p === home) return '~';
  if (p.startsWith(home + path.sep)) return '~' + p.slice(home.length);
  return p;
}

function filtersFor(node) {
  if (!node.filter) return null;
  return node.filter
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(globToRegExp);
}

export function refreshEntries(node) {
  try {
    const dirents = fs.readdirSync(node.cwd, { withFileTypes: true });
    const filters = filtersFor(node);
    const entries = [];
    for (const d of dirents) {
      const name = d.name;
      if (!node.showHidden && name.startsWith('.')) continue;
      let isDir = d.isDirectory();
      if (!isDir && d.isSymbolicLink()) {
        try {
          isDir = fs.statSync(path.join(node.cwd, name)).isDirectory();
        } catch {
          isDir = false;
        }
      }
      if (!isDir && filters && !filters.some((re) => re.test(name))) continue;
      entries.push({ name, path: path.join(node.cwd, name), isDir });
    }
    entries.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    node.entries = entries;
    node.dirError = null;
  } catch (err) {
    node.entries = [];
    node.dirError = err.message;
  }
  if (node.cursor >= node.entries.length) node.cursor = Math.max(0, node.entries.length - 1);
  if (node.cursor < 0) node.cursor = 0;
}

export function initFilepicker(node) {
  if (node.pickerReady) return;
  node.pickerReady = true;
  node.cwd = path.resolve(expandHome(node.start || '.'));
  node.cursor = 0;
  node.scroll = 0;
  node.selected = new Set();
  node.selection = null;
  node.name = node.mode === 'save' ? '' : null;
  node.dirError = null;
  node.entries = [];
  refreshEntries(node);
}

export function currentEntry(node) {
  return node.entries[node.cursor] || null;
}

export function filepickerMove(node, delta) {
  initFilepicker(node);
  if (!node.entries.length) return false;
  const next = Math.max(0, Math.min(node.entries.length - 1, node.cursor + delta));
  if (next === node.cursor) return false;
  node.cursor = next;
  return true;
}

export function filepickerHome(node, end = false) {
  initFilepicker(node);
  if (!node.entries.length) return false;
  const next = end ? node.entries.length - 1 : 0;
  if (next === node.cursor) return false;
  node.cursor = next;
  return true;
}

export function filepickerToggle(node) {
  initFilepicker(node);
  const entry = currentEntry(node);
  if (!entry) return false;
  if (node.mode !== 'file') return false;
  if (node.multiple) {
    if (node.selected.has(entry.path)) node.selected.delete(entry.path);
    else node.selected.add(entry.path);
    return true;
  }
  if (entry.isDir) return false;
  node.selection = entry.path;
  return true;
}

export function filepickerParent(node) {
  initFilepicker(node);
  const parent = path.dirname(node.cwd);
  if (parent === node.cwd) return false;
  node.cwd = parent;
  node.cursor = 0;
  node.scroll = 0;
  refreshEntries(node);
  return true;
}

export function filepickerEnter(node) {
  initFilepicker(node);
  // A typed save name takes precedence over the highlighted entry.
  if (node.mode === 'save' && node.name) return 'pick';
  const entry = currentEntry(node);
  if (!entry) {
    if (node.mode === 'save' && node.name) return 'pick';
    return 'none';
  }
  if (entry.isDir) {
    node.cwd = entry.path;
    node.cursor = 0;
    node.scroll = 0;
    refreshEntries(node);
    return 'descend';
  }
  if (node.mode === 'save') {
    node.name = entry.name;
    return 'pick';
  }
  if (node.mode === 'dir') return 'none';
  if (node.multiple) node.selected.add(entry.path);
  else node.selection = entry.path;
  return 'pick';
}

export function filepickerType(node, ch) {
  if (node.mode !== 'save') return false;
  initFilepicker(node);
  if (!node.name) node.name = '';
  if ([...node.name].length >= 255) return false;
  node.name += ch;
  return true;
}

export function filepickerBackspace(node) {
  if (node.mode !== 'save' || !node.name) return false;
  node.name = [...node.name].slice(0, -1).join('');
  return true;
}

export function filepickerValue(node) {
  initFilepicker(node);
  if (node.mode === 'dir') return node.cwd;
  if (node.mode === 'save') {
    if (!node.name) return '';
    return path.resolve(node.cwd, expandHome(node.name));
  }
  if (node.multiple) return [...node.selected];
  if (node.selection) return node.selection;
  const entry = currentEntry(node);
  return entry && !entry.isDir ? entry.path : '';
}

export function filepickerDisplay(node) {
  initFilepicker(node);
  if (node.mode === 'dir') return node.cwd;
  if (node.mode === 'save' && node.name) return node.name;
  if (node.selection) return displayPath(node.selection);
  const entry = currentEntry(node);
  return entry ? entry.name : '';
}
