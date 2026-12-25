import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

// Loads ui/app.js + ui/views/graph.js in a VM context with fake timers and
// stubbed window.confirmResult / label blur, so IME composition guards
// (#41) can be replayed without a native GUI or a real input method.
function createHarness(activeElement) {
  const docListeners = new Map();
  const timers = [];
  const state = { results: [], canceled: 0, blurs: 0, prevented: 0 };
  const labelEl = {
    tagName: 'SPAN',
    isContentEditable: true,
    classList: { contains: () => false },
    blur() { state.blurs++; },
  };
  const document = {
    activeElement: activeElement || labelEl,
    documentElement: { lang: '' },
    body: { appendChild() {} },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener() {},
    getElementById: () => ({
      textContent: '', innerHTML: '', style: {},
      classList: { add() {}, remove() {}, contains: () => false },
    }),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({
      tagName: 'DIV', className: '', textContent: '', innerHTML: '',
      classList: { add() {}, remove() {} }, appendChild() {},
    }),
  };
  const sandbox = {
    console, document,
    window: {
      confirmResult: (json) => { state.results.push(JSON.parse(json)); },
      cancelAction: () => { state.canceled++; },
      getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    Math, JSON, Object, Array, Map, Set, Number, String, parseInt,
    CSS: { escape: (s) => String(s) },
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(repoRoot, 'ui/app.js'), 'utf8'), context, { filename: 'ui/app.js' });
  vm.runInContext(fs.readFileSync(path.join(repoRoot, 'ui/views/graph.js'), 'utf8'), context, { filename: 'ui/views/graph.js' });
  vm.runInContext(`
    inputData = {
      view: 'graph', editable: true,
      data: { nodes: [ { id: 'n1', label: 'Start', x: 100, y: 100 } ], edges: [] },
    };
    currentState = JSON.parse(JSON.stringify(inputData));
    t = I18N.en;
    renderGraphContent = () => {};
    updateInfo = () => {};
    installKeyboardShortcuts();
  `, context);

  function dispatchKey(key, extra = {}) {
    const evt = {
      key,
      metaKey: false, ctrlKey: false, altKey: false, shiftKey: false,
      ...extra,
      preventDefault() { state.prevented++; },
    };
    for (const fn of docListeners.get('keydown') || []) fn(evt);
  }
  return { context, state, timers, labelEl, dispatchKey };
}

// A keydown event aimed at an editable graph label (the element-level
// onkeydown handler), as the graph view would receive it mid-composition.
// `counters` accumulates blur/preventDefault calls for the assertions.
function labelKeyEvent(counters, overrides = {}) {
  return {
    key: 'Enter',
    isComposing: true,
    target: { blur() { counters.blurs++; } },
    preventDefault() { counters.prevented++; },
    stopPropagation() {},
    ...overrides,
  };
}

test('Enter while composing stays with the input method', () => {
  const h = createHarness();
  const c = { blurs: 0, prevented: 0 };
  h.context.graphLabelKey(labelKeyEvent(c));
  assert.equal(c.blurs, 0, 'must not blur the label');
  assert.equal(c.prevented, 0, 'must not preventDefault');
});

test('Enter with compatibility keyCode 229 stays with the input method', () => {
  const h = createHarness();
  const c = { blurs: 0, prevented: 0 };
  h.context.graphLabelKey(labelKeyEvent(c, { isComposing: false, keyCode: 229 }));
  assert.equal(c.blurs, 0);
  assert.equal(c.prevented, 0);
});

test('Escape while composing stays with the input method', () => {
  const h = createHarness();
  const c = { blurs: 0, prevented: 0 };
  h.context.graphLabelKey(labelKeyEvent(c, { key: 'Escape' }));
  assert.equal(c.blurs, 0);
  assert.equal(c.prevented, 0);
});

test('ordinary Enter after composition still commits the label', () => {
  const h = createHarness();
  const c = { blurs: 0, prevented: 0 };
  h.context.graphLabelKey(labelKeyEvent(c, { isComposing: false }));
  assert.equal(c.blurs, 1);
  assert.equal(c.prevented, 1);
});

test('Ctrl+Enter while composing does not confirm the review', () => {
  const h = createHarness();
  h.dispatchKey('Enter', { ctrlKey: true, isComposing: true });
  h.dispatchKey('Enter', { ctrlKey: true, keyCode: 229 });
  assert.equal(h.state.results.length, 0, 'no confirmation may be queued');
  assert.equal(h.timers.length, 0, 'no animation timer may be queued');
  assert.equal(h.state.canceled, 0);
});

test('Escape while composing does not blur the label or cancel', () => {
  const h = createHarness();
  h.dispatchKey('Escape', { isComposing: true });
  assert.equal(h.state.blurs, 0);
  assert.equal(h.state.canceled, 0);
});

test('ordinary Ctrl+Enter and Escape still work after composition ends', () => {
  const h = createHarness();
  h.dispatchKey('Enter', { ctrlKey: true });
  assert.equal(h.timers.length, 1, 'ordinary Ctrl+Enter confirms');
  h.timers[0].fn();
  assert.equal(h.state.results.length, 1);

  const body = { tagName: 'BODY', isContentEditable: false, classList: { contains: () => false }, blur() {} };
  const h2 = createHarness(body);
  h2.dispatchKey('Escape');
  assert.equal(h2.state.canceled, 1, 'ordinary Escape cancels');
});
