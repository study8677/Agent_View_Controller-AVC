import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Exercise the same init, inline handlers and JSON bindings as the embedded page.
async function review(input) {
  const elements = new Map();
  const listeners = new Map();
  const timers = [];
  const results = [];
  const focused = [];
  let cancellations = 0;
  function element(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, {
        id, innerHTML: '', textContent: '', style: {}, children: [], dataset: {},
        classList: {
          add: name => classes.add(name), remove: name => classes.delete(name),
          contains: name => classes.has(name),
        },
        appendChild(child) { this.children.push(child); },
        get lastChild() { return this.children.at(-1); },
        removeChild(child) { this.children.splice(this.children.indexOf(child), 1); },
        getBoundingClientRect() { return { left: 10, top: 20 }; },
        focus() { focused.push(id); },
      });
    }
    return elements.get(id);
  }
  const document = {
    body: element('body'), documentElement: {}, activeElement: element('body'),
    getElementById: element, querySelector: element, querySelectorAll: () => [], createElement: () => ({}),
    createElementNS: (_, tagName) => ({ tagName, dataset: {}, setAttribute() {}, addEventListener() {} }),
    createRange: () => ({ selectNodeContents() {} }),
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
  };
  const context = vm.createContext({
    document,
    window: {
      getInputData: async () => JSON.stringify(input),
      confirmResult: json => results.push(JSON.parse(json)),
      cancelAction: () => cancellations++,
      getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    },
    setTimeout(fn, ms) { timers.push({ fn, ms }); },
  });
  const run = code => vm.runInContext(code, context);
  for (const file of ['app', 'views/plan', 'views/graph']) {
    run(fs.readFileSync(new URL('../ui/' + file + '.js', import.meta.url), 'utf8'));
  }
  await context.init();

  function handler(name, index) {
    const html = element('graph-nodes').innerHTML;
    const code = [...html.matchAll(new RegExp(name + '="([^"]+)"', 'g'))][index]?.[1];
    assert.ok(code, 'missing ' + name);
    return run('(function(event) { ' + code + ' })');
  }
  function edit(index, textContent) {
    const editor = {
      isContentEditable: true, blurs: 0,
      get textContent() { return textContent; },
      set textContent(value) { textContent = String(value); },
      onblur: handler('onblur', index),
      classList: { contains: name => name === 'graph-node-label' },
      blur() {
        this.blurs++;
        document.activeElement = document.body;
        this.onblur();
      },
    };
    document.activeElement = editor;
    return editor;
  }
  return {
    context, document, element, timers, results, focused, edit, handler, listeners,
    get cancellations() { return cancellations; },
    get graph() { return run('graphState'); },
    get state() { return JSON.parse(run('JSON.stringify(currentState)')); },
    press(key, extra = {}) { listeners.get('keydown')({ key, preventDefault() {}, ...extra }); },
    pick(index, editable = true) {
      handler('onmousedown', index)({
        button: 0, clientX: 110, clientY: 120, target: { isContentEditable: editable }, preventDefault() {},
      });
    },
    finish() {
      const pending = timers.filter(timer => timer.ms === 600);
      assert.equal(pending.length, 1);
      pending[0].fn();
      assert.equal(results.length, 1);
      return results[0];
    },
  };
}

function graph(ids, edges = []) {
  return review({ view: 'graph', data: {
    nodes: ids.map((id, i) => ({ id, label: 'N' + i, x: 100 + i * 300, y: 100 })), edges,
  } });
}

for (const view of ['plan', 'graph']) {
  test(view + ' supports adding and confirming with missing or null collections', async () => {
    for (const data of [undefined, null, {}, view === 'plan' ? { steps: null } : { nodes: null, edges: null }]) {
      const h = await review({ view, data, metadata: 42 });
      h.press('a');
      h.context.handleConfirm();
      const result = h.finish();
      assert.equal(result.metadata, 42);
      assert.equal(result.data[view === 'plan' ? 'steps' : 'nodes'].length, 1);
      if (view === 'graph') assert.deepEqual(result.data.edges, []);
    }
  });
}

for (const [name, input] of [
  ['invalid data', { view: 'plan', data: [] }],
  ['non-array steps', { view: 'plan', data: { steps: 'x' } }],
  ['null step', { view: 'plan', data: { steps: [null] } }],
  ['non-text step', { view: 'plan', data: { steps: [{ label: ['one', 'two'] }] } }],
  ['string skip flag', { view: 'plan', data: { steps: [{ name: 'one', skipped: 'false' }] } }],
  ['non-array nodes', { view: 'graph', data: { nodes: {} } }],
  ['non-array edges', { view: 'graph', data: { edges: 7 } }],
  ['null edge', { view: 'graph', data: { edges: [null] } }],
  ['missing endpoint', { view: 'graph', data: { nodes: [{ id: 0 }], edges: [{ from: 0 }] } }],
  ['orphan edge', { view: 'graph', data: { nodes: [{ id: 0 }], edges: [{ from: '0', to: 0 }] } }],
  ['missing ID', { view: 'graph', data: { nodes: [{}] } }],
  ['duplicate ID', { view: 'graph', data: { nodes: [{ id: 0 }, { id: 0 }] } }],
  ['inherited view name', { view: 'constructor' }],
  ['unknown view', { view: '<unknown>' }],
]) {
  test(name + ' shows an error and leaves only cancellation available', async () => {
    const h = await review(input);
    const html = h.element('content').innerHTML;
    assert.match(html, /class="error-view"/);
    assert.doesNotMatch(html, /<unknown>/);
    assert.equal(h.element('btn-confirm').disabled, true);
    h.press('a');
    h.press('Enter', { ctrlKey: true });
    h.context.handleConfirm();
    h.press('Escape');
    h.context.handleCancel();
    assert.equal(h.cancellations, 1);
    assert.deepEqual(h.timers, []);
    assert.deepEqual(h.results, []);
  });
}

test('plan displays literal title, label and status while preserving custom fields and locale', async () => {
  const text = `A & "B" <C> 'D'`;
  const input = {
    view: 'plan', title: text, lang: 'zh-CN',
    data: { steps: [{ label: text, status: text, custom: 1 }, { name: 'ok', status: 'active' }] },
  };
  const h = await review(input);
  assert.equal(h.document.documentElement.lang, 'zh-CN');
  assert.equal(h.element('page-title').textContent, text);
  const html = h.element('content').innerHTML;
  assert.equal(html.split('A &amp; &quot;B&quot; &lt;C&gt; &#39;D&#39;').length, 3);
  assert.ok(!html.includes(text));
  assert.match(html, /class="step-status active">active</);
  h.context.handleConfirm();
  assert.deepEqual(h.finish(), input);
});

test('plan numbers blank steps after settling animated deletions on confirm', async () => {
  const h = await review({ view: 'plan', data: { steps: [{ label: 'remove' }, { id: 2, label: ' ' }] } });
  h.press('Delete');
  assert.equal(h.state.data.steps.length, 2);
  h.context.handleConfirm();
  h.timers.find(timer => timer.ms === 160).fn();
  assert.deepEqual(h.finish().data.steps, [{ id: 2, label: 'Step 1' }]);
});

test('read-only plans keep their exact step data through shortcuts, pointer actions and confirmation', async () => {
  const input = { view: 'plan', editable: false, data: { steps: [{ label: '  ' }, { name: ' keep ' }] } };
  const h = await review(input);
  assert.ok(h.element('content').classList.contains('readonly'));
  assert.doesNotMatch(h.element('content').innerHTML, /(?:draggable|contenteditable)="true"/);
  h.press(' ');
  h.press('Delete');
  h.press('a');
  h.press('ArrowDown', { altKey: true });
  h.context.onStepEdit(0, 'new');
  h.context.toggleSkip(0);
  h.context.deleteStep(0);
  h.context.addStep();
  h.context.onDragStart({ currentTarget: { dataset: { index: '0' } } });
  h.context.onDrop({ preventDefault() {} });
  assert.deepEqual(h.timers, []);
  assert.deepEqual(h.state, input);
  h.press('Enter');
  assert.deepEqual(h.finish(), input);
});

test('read-only graphs allow selection but never return layout or edits', async () => {
  const input = { view: 'graph', editable: false, data: {
    nodes: [{ id: 0 }, { id: '0' }], edges: [{ from: 0, to: '0' }],
  } };
  const h = await review(input);
  assert.ok(h.element('content').classList.contains('readonly'));
  assert.doesNotMatch(h.element('graph-nodes').innerHTML, /contenteditable="true"/);
  const displayed = h.state;
  assert.ok(Number.isFinite(displayed.data.nodes[0].x));
  h.press('a');
  h.press('Delete');
  h.context.graphAddNode();
  h.context.graphStartEdge();
  h.pick(1, false);
  assert.equal(h.graph.selectedNodeId, '0');
  assert.equal(h.graph.draggingNodeId, null);
  assert.equal(h.graph.drawingEdge, false);
  h.context.graphDeleteNode(0);
  h.context.graphSaveNodeLabel(0, { textContent: 'new' });
  h.context.graphSelectEdge(0);
  h.press('Backspace');
  h.context.graphDeleteEdge(0);
  assert.deepEqual(h.state, displayed);
  assert.deepEqual(h.timers, []);
  h.press('Enter', { ctrlKey: true });
  assert.deepEqual(h.finish(), input);
});

test('settling a deletion keeps edits on the original step, including after reindexing', async () => {
  const h = await review({ view: 'plan', data: { steps: [{ label: 'A' }, { label: 'B' }, { label: 'C' }] } });
  const rows = [0, 1, 2].map(i => ({
    dataset: { index: String(i) },
    querySelector: name => h.element(name + i),
    remove() { rows.splice(rows.indexOf(this), 1); },
    classList: { add() {}, toggle() {} },
  }));
  const editor = rows[1].querySelector('.step-label');
  const row = rows[1];
  editor.classList.add('step-label');
  editor.isContentEditable = true;
  editor.closest = () => row;
  editor.blur = function () {
    h.document.activeElement = h.document.body;
    h.context.onStepEdit(h.context.stepIndex(this), this.textContent);
  };
  h.document.querySelector = selector => rows.find(r => selector === `.step-item[data-index="${r.dataset.index}"]`);
  h.document.querySelectorAll = () => rows;
  h.press('Delete');
  h.press('ArrowDown');
  h.document.activeElement = editor;
  editor.textContent = 'B edited';
  h.timers.shift().fn();
  assert.equal(h.document.activeElement, editor);
  assert.equal(row.dataset.index, '0');
  assert.equal(row.querySelector('.step-number').textContent, 1);
  h.context.handleConfirm();
  assert.deepEqual(h.finish().data.steps, [{ label: 'B edited' }, { label: 'C' }]);
});

test('drag follows the original step across deletions and cannot replay a completed drop', async () => {
  const h = await review({ view: 'plan', data: { steps: [{ label: 'A' }, { label: 'B' }, { label: 'C' }] } });
  const event = index => ({
    currentTarget: { dataset: { index: String(index) }, classList: { add() {}, remove() {} } },
    dataTransfer: {}, preventDefault() {},
  });
  h.context.onDragStart(event(2));
  h.context.deleteStep(0);
  h.context.onDrop(event(0));
  h.context.onDrop(event(1));
  assert.deepEqual(h.state.data.steps, [{ label: 'C' }, { label: 'B' }]);
  h.context.onDragStart(event(0));
  h.context.deleteStep(0);
  h.context.onDrop(event(0));
  assert.deepEqual(h.state.data.steps, [{ label: 'B' }]);
});

test('editing a node transfers selection from an edge and background clicks clear it', async () => {
  const h = await graph(['0', 0], [{ from: '0', to: 0 }]);
  h.context.graphSelectEdge(0);
  h.handler('onfocus', 1)();
  const hit = h.element('graph-edges-svg').lastChild;
  h.edit(1, 'updated').blur();
  assert.equal(h.element('graph-edges-svg').lastChild, hit);
  assert.equal(h.graph.selectedNodeId, 0);
  assert.equal(h.graph.selectedEdge, null);
  h.press('Delete');
  assert.deepEqual(h.state.data.nodes.map(n => n.id), ['0']);
  h.context.graphViewportClick({ target: h.element('graph-world') });
  h.press('Delete');
  assert.deepEqual(h.state.data.nodes.map(n => n.id), ['0']);
});

test('graph keeps arbitrary ID text out of handlers and selectors, and uses SVG text for edge labels', async () => {
  const id = 'A"&\'\\\n<node>';
  const h = await review({ view: 'graph', data: {
    nodes: [{ id, label: '<name>', type: '<type>', x: 'invalid', y: 42 }, { id: 1 }],
    edges: [{ from: id, to: 1, label: '<edge>' }],
  } });
  const html = h.element('graph-nodes').innerHTML;
  assert.ok(!html.includes(id));
  assert.match(html, /&lt;name&gt;/);
  assert.match(html, /&lt;type&gt;/);
  assert.doesNotMatch(html, /NaN|<node>/);
  assert.equal(h.element('graph-edges-svg').lastChild.textContent, '<edge>');
  h.handler('ondblclick', 0)();
  assert.deepEqual(h.focused, ['.graph-node[data-node-index="0"] .graph-node-label']);
  h.edit(0, 'edited').blur();
  assert.equal(h.state.data.nodes[0].id, id);
  assert.equal(h.state.data.nodes[0].label, 'edited');
});

for (const action of ['click', 'ctrlKey', 'metaKey']) {
  test('graph ' + action + ' commits the focused editor once and freezes the accepted graph', async () => {
    const h = await graph(['0', 0], [{ from: 0, to: '0' }]);
    const editor = h.edit(1, '  revised  ');
    if (action === 'click') h.context.handleConfirm();
    else h.press('Enter', { [action]: true });
    assert.equal(editor.blurs, 1);
    const accepted = h.state;
    assert.equal(accepted.data.nodes[1].label, 'revised');
    assert.equal(accepted.data.nodes[0].label, 'N0');
    assert.equal(h.element('content').inert, true);
    h.press('Delete');
    h.press('a');
    h.context.graphDeleteEdge(0);
    h.context.graphAddNode();
    h.context.graphSaveNodeLabel(0, { textContent: 'late' });
    h.press('Escape');
    h.context.handleCancel();
    h.context.handleConfirm();
    assert.equal(h.cancellations, 0);
    assert.deepEqual(h.state, accepted);
    assert.deepEqual(h.finish(), accepted);
  });
}

test('cancel wins over repeated cancellation and late confirmation', async () => {
  const h = await graph([1]);
  h.press('Escape');
  h.context.handleCancel();
  h.context.handleConfirm();
  assert.equal(h.cancellations, 1);
  assert.deepEqual(h.timers, []);
});

for (const id of [0, 1, '']) {
  test('edge source ' + JSON.stringify(id) + ' survives label clicks, self and duplicate checks', async () => {
    const other = id === '' ? 0 : String(id);
    const labelled = { from: id, to: other, label: 'existing' };
    const h = await graph([id, other], [labelled]);
    for (const [from, to] of [[0, 0], [0, 1], [0, 1], [1, 0]]) {
      h.context.graphStartEdge();
      h.pick(from);
      assert.equal(h.element('graph-mode-hint').textContent, 'Click another node to connect');
      h.pick(to);
      assert.equal(h.graph.drawingEdge, false);
      assert.equal(h.graph.pendingEdgeStart, null);
    }
    assert.deepEqual(h.state.data.edges, [labelled, { from: id, to: other }, { from: other, to: id }]);
  });
}

test('selecting an existing edge cancels drawing and clears the pending source', async () => {
  const h = await graph([0, 1], [{ from: 0, to: 1 }]);
  h.context.graphStartEdge();
  h.pick(0);
  assert.equal(h.graph.pendingEdgeStart, 0);
  h.context.graphSelectEdge(0);
  assert.equal(h.graph.selectedEdge.idx, 0);
  assert.equal(h.graph.selectedNodeId, null);
  assert.equal(h.graph.drawingEdge, false);
  assert.equal(h.graph.pendingEdgeStart, null);
  assert.equal(h.element('graph-mode-hint').textContent, '');
  assert.equal(h.element('body').classList.contains('graph-edge-mode'), false);
  assert.equal(h.element('graph-edge-btn').classList.contains('active'), false);
  assert.doesNotMatch(h.element('graph-nodes').innerHTML, /pending-edge/);
  h.press('Delete');
  h.pick(1, false);
  assert.deepEqual(h.state.data.edges, []);
});

test('frozen graph ignores edge and viewport clicks even if the content element is gone', async () => {
  const h = await graph([0, 1], [{ from: 0, to: 1 }, { from: 1, to: 0 }]);
  h.context.graphSelectEdge(0);
  h.document.getElementById = id => id === 'content' ? null : h.element(id);
  h.context.handleConfirm();
  h.context.graphSelectEdge(1);
  assert.equal(h.graph.selectedEdge.idx, 0);
  h.context.graphViewportClick({ target: h.element('graph-world') });
  assert.equal(h.graph.selectedEdge.idx, 0);
  assert.deepEqual(h.finish(), h.state);
});

test('deleting the picked edge source exits drawing mode, drops incident edges and retains zero focus', async () => {
  const edge = { from: 'a', to: 0 };
  const h = await graph(['a', '0', 0], [edge, { from: '0', to: 'a' }]);
  h.context.graphStartEdge();
  h.pick(1);
  h.press('Delete');
  assert.deepEqual(h.state.data.nodes.map(n => n.id), ['a', 0]);
  assert.deepEqual(h.state.data.edges, [edge]);
  assert.equal(h.graph.selectedNodeId, 0);
  assert.equal(h.graph.pendingEdgeStart, null);
  assert.equal(h.graph.drawingEdge, false);
  assert.equal(h.element('graph-edge-btn').classList.contains('active'), false);
  assert.equal(h.element('body').classList.contains('graph-edge-mode'), false);
  assert.equal(h.element('graph-mode-hint').textContent, '');
  h.context.graphStartEdge();
  h.press('Delete');
  assert.equal(h.graph.drawingEdge, false);
  h.context.graphStartEdge();
  assert.equal(h.graph.drawingEdge, false);
});

test('dragging numeric zero commits the previous edit, moves only its own DOM node and ends on confirm', async () => {
  const h = await graph(['0', 0]);
  const editor = h.edit(0, 'kept');
  h.pick(1, false);
  assert.equal(editor.blurs, 1);
  assert.equal(h.graph.draggingNodeId, 0);
  const move = h.listeners.get('mousemove');
  move({ clientX: 2000, clientY: -50 });
  const [first, second] = h.state.data.nodes;
  assert.equal(first.label, 'kept');
  assert.deepEqual([first.x, first.y, second.x, second.y], [100, 100, 1530, 28]);
  assert.deepEqual(h.element('.graph-node[data-node-index="1"]').style, { left: '1460px', top: '0px' });
  h.context.handleConfirm();
  assert.equal(h.listeners.has('mousemove'), false);
  assert.equal(h.listeners.has('mouseup'), false);
  move({ clientX: 42, clientY: 51 });
  assert.deepEqual(h.finish().data.nodes, [first, second]);
  assert.deepEqual(h.state.data.nodes, [first, second]);
});

test('delayed graph focus ignores a replacement node, changed selection and confirmation', async () => {
  const h = await graph([1]);
  h.press('a');
  h.press('Delete');
  h.press('a');
  h.timers[0].fn();
  assert.deepEqual(h.focused, []);
  h.timers[1].fn();
  assert.equal(h.focused.length, 1);
  h.press('a');
  h.press('Tab');
  h.timers[2].fn();
  h.press('a');
  h.context.handleConfirm();
  h.timers[3].fn();
  assert.equal(h.focused.length, 1);
});

test('confirming an untouched plan preserves omitted and null fields', async () => {
  for (const input of [{ view: 'plan' }, { view: 'plan', data: null }, { view: 'plan', data: { steps: null } }]) {
    const h = await review(input);
    h.context.handleConfirm();
    assert.deepEqual(h.finish(), input);
  }
});

test('restarting edge mode clears the previous source highlight and background click cancels', async () => {
  const h = await graph([0, '0']);
  h.context.graphStartEdge();
  h.pick(0);
  assert.match(h.element('graph-nodes').innerHTML, /pending-edge/);
  h.context.graphStartEdge();
  assert.doesNotMatch(h.element('graph-nodes').innerHTML, /pending-edge/);
  assert.equal(h.graph.pendingEdgeStart, null);
  h.pick(1);
  h.context.graphViewportClick({ target: h.element('graph-world') });
  assert.equal(h.graph.drawingEdge, false);
  assert.deepEqual(h.state.data.edges, []);
});

test('background blur saves a cleared graph label only once and preserves numeric zero', async () => {
  const h = await graph([0]);
  h.document.hasFocus = () => false;
  const editor = h.edit(0, '');
  const save = editor.onblur;
  let saves = 0;
  editor.onblur = function () { saves++; save.call(this); };
  h.context.handleConfirm();
  assert.equal(saves, 1);
  assert.equal(editor.textContent, '0');
  assert.equal(h.finish().data.nodes[0].label, 0);
});

test('Escape commits a graph label even when a background document suppresses blur', async () => {
  const h = await graph([0]);
  h.document.hasFocus = () => false;
  const editor = h.edit(0, 'saved');
  editor.blur = () => { h.document.activeElement = h.document.body; };
  h.handler('onkeydown', 0)({
    key: 'Escape', target: editor, preventDefault() {}, stopPropagation() {},
  });
  assert.equal(h.state.data.nodes[0].label, 'saved');
  assert.equal(h.cancellations, 0);
});

for (const view of ['plan', 'graph']) {
  test(view + ' commits when a background document suppresses blur', async () => {
    const h = view === 'graph' ? await graph([0]) :
      await review({ view, data: { steps: [{ label: 'old' }] } });
    h.document.hasFocus = () => false;
    const editor = {
      isContentEditable: true, textContent: 'saved',
      classList: { contains: name => name === 'graph-node-label' },
      onblur: view === 'graph' ? h.handler('onblur', 0) : function () { h.context.onStepEdit(0, this.textContent); },
      blur() { h.document.activeElement = h.document.body; },
    };
    h.document.activeElement = editor;
    h.context.handleConfirm();
    const data = h.finish().data;
    assert.equal((data.steps ?? data.nodes)[0].label, 'saved');
  });
}
