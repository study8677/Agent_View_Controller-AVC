// ===== Plan View =====
// Renders a draggable, editable list of execution steps.
// Reads/writes currentState.data.steps[].
// Each step shape: { id, label, status, skipped? }
//
// Keyboard navigation (when no field is being edited):
//   ↓/j  ↑/k          move focus between steps
//   Space             toggle skip on focused step
//   Enter             enter edit mode on focused step's label
//   Delete/Backspace  remove focused step
//   Alt+↑/K Alt+↓/J   reorder focused step
//   A/a               add a new step at the end and focus+edit it
// Cmd/Ctrl+Enter (handled in app.js) always confirms regardless of focus.

let draggedStep = null;
let focusedIndex = 0; // which step is currently keyboard-focused
const pendingPlanDeletions = new Set();

function stepFallbackLabel(index) {
  return 'Step ' + (index + 1);
}

function resolveStepText(text, index) {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  return trimmed || stepFallbackLabel(index);
}

function getStepDisplayLabel(step, index) {
  const raw = step.label !== undefined ? step.label : step.name;
  return resolveStepText(raw, index);
}

function setStepLabel(step, index, text) {
  const value = resolveStepText(text, index);
  if (step.label !== undefined) step.label = value;
  else step.name = value;
  return value;
}

function normalizePlanSteps() {
  const steps = currentState.data?.steps || [];
  steps.forEach((step, i) => {
    const raw = step.label !== undefined ? step.label : step.name;
    setStepLabel(step, i, raw);
  });
}

function stepIndex(el) {
  return Number(el.closest('.step-item').dataset.index);
}

function renderPlanView() {
  const steps = currentState.data?.steps || [];
  const container = document.getElementById('content');
  const editable = currentState.editable !== false;

  // Clamp focused index to the new step list bounds.
  if (steps.length === 0) {
    focusedIndex = -1;
  } else if (focusedIndex < 0 || focusedIndex >= steps.length) {
    focusedIndex = Math.max(0, Math.min(focusedIndex, steps.length - 1));
  }

  let html = '<div class="plan-container"><ul class="step-list" id="step-list">';

  steps.forEach((step, i) => {
    const skippedCls = step.skipped ? ' skipped' : '';
    const focusedCls = i === focusedIndex ? ' focused' : '';
    const status = typeof step.status === 'string' && step.status ? step.status : 'pending';
    const statusCls = ['pending', 'active', 'done'].includes(status) ? status : '';
    html += `
      <li class="step-item${skippedCls}${focusedCls}" draggable="${editable}" data-index="${i}"
          onmousedown="setFocusedIndex(stepIndex(this))"
          ondragstart="onDragStart(event)" ondragover="onDragOver(event)"
          ondragenter="onDragEnter(event)" ondragleave="onDragLeave(event)"
          ondrop="onDrop(event)" ondragend="onDragEnd(event)">
        <div class="drag-handle"><span></span><span></span><span></span></div>
        <div class="step-number">${i + 1}</div>
        <div class="step-content">
          <span class="step-label" contenteditable="${editable}"
                onfocus="setFocusedIndex(stepIndex(this))"
                onblur="onStepEdit(stepIndex(this), this.textContent)">${escHtml(getStepDisplayLabel(step, i))}</span>
        </div>
        <span class="step-status ${statusCls}">${escHtml(status)}</span>
        <div class="step-actions">
          <button class="step-btn skip-btn" title="${step.skipped ? t.restore : t.skip}" onclick="toggleSkip(stepIndex(this))">
            ${step.skipped ? '↩' : '⏭'}
          </button>
          <button class="step-btn delete-btn" title="${t.delete}" onclick="deleteStep(stepIndex(this))">✕</button>
        </div>
      </li>`;
  });

  html += '</ul>';
  html += `<button class="add-step-btn" onclick="addStep()">${escHtml(t.addStep)}</button>`;
  html += '</div>';

  container.innerHTML = html;
  updateInfo();
}

function setFocusedIndex(i) {
  if (i === focusedIndex) return;
  focusedIndex = i;
  // Update class flags only — avoid a full re-render here so we don't blow
  // away an in-progress contenteditable session if the user is clicking
  // between labels.
  document.querySelectorAll('.step-item').forEach(el => {
    const idx = parseInt(el.dataset.index);
    el.classList.toggle('focused', idx === focusedIndex);
  });
}

function onStepEdit(index, text) {
  if (currentState.editable === false) return;
  const steps = currentState.data.steps;
  if (steps[index]) {
    const value = setStepLabel(steps[index], index, text);
    const el = document.querySelector(`.step-item[data-index="${index}"] .step-label`);
    if (el && el.textContent !== value) el.textContent = value;
  }
  updateInfo();
}

function toggleSkip(index) {
  if (currentState.editable === false) return;
  const steps = currentState.data.steps;
  if (steps[index]) {
    const currentBtn = document.querySelector(`.step-item[data-index="${index}"] .skip-btn`);
    const restoreSkipFocus = Boolean(currentBtn && document.activeElement === currentBtn);
    steps[index].skipped = !steps[index].skipped;
    renderPlanView();
    if (restoreSkipFocus) {
      const nextBtn = document.querySelector(`.step-item[data-index="${index}"] .skip-btn`);
      if (nextBtn && typeof nextBtn.focus === 'function') nextBtn.focus();
    }
  }
}

function deleteStep(index) {
  if (currentState.editable === false) return;
  const steps = currentState.data.steps;
  const editor = document.activeElement;
  const editing = editor?.classList?.contains('step-label');
  if (editing && stepIndex(editor) === index) commitLabelEdit(editor);
  steps.splice(index, 1);
  // If we removed the last item, step focus back; otherwise the next item
  // slides into this index and we keep the index.
  if (focusedIndex >= steps.length) focusedIndex = steps.length - 1;

  // An animated deletion can finish while another row is being edited.
  // Replacing its DOM would blur the old index into a different step.
  if (editing && document.activeElement === editor) {
    document.querySelector(`.step-item[data-index="${index}"]`).remove();
    document.querySelectorAll('.step-item').forEach((row, i) => {
      row.dataset.index = String(i);
      row.querySelector('.step-number').textContent = i + 1;
      const label = row.querySelector('.step-label');
      if (label !== editor) label.textContent = getStepDisplayLabel(steps[i], i);
    });
    updateInfo();
    return;
  }
  renderPlanView();
}

function settlePlanDeletion(target) {
  if (!pendingPlanDeletions.delete(target)) return;
  // Focus or order may have changed during the animation: remove the
  // original step wherever it is now, and do nothing if it is gone.
  const at = (currentState.data?.steps || []).indexOf(target);
  if (at === -1) return;
  if (at < focusedIndex) focusedIndex--;
  deleteStep(at);
}

function settlePendingPlanDeletions() {
  for (const target of pendingPlanDeletions) settlePlanDeletion(target);
}

function addStep() {
  if (currentState.editable === false) return;
  currentState.data ??= {};
  currentState.data.steps ??= [];
  const steps = currentState.data.steps;
  // Raw JSON may contain named IDs. Reserve numeric IDs and numeric strings
  // without letting a nonnumeric ID poison the next number with NaN.
  const used = new Set();
  let highest = -Infinity;
  for (const { id } of steps) {
    const numeric = typeof id === 'number' || typeof id === 'string' ? Number(id) : NaN;
    if (Number.isSafeInteger(numeric)) {
      used.add(numeric);
      highest = Math.max(highest, numeric);
    }
  }
  let newId = highest + 1;
  // At the safe integer limit (or with no numeric IDs), find a free integer
  // rather than generating an ID that can no longer be incremented reliably.
  if (!Number.isSafeInteger(newId)) {
    newId = 1;
    while (used.has(newId)) newId++;
  }
  const newStep = { id: newId, label: t.newStep, status: 'pending' };
  steps.push(newStep);
  const expectedIndex = steps.length - 1;
  focusedIndex = expectedIndex;
  renderPlanView();
  setTimeout(() => {
    const currentSteps = currentState.data?.steps || [];
    if (focusedIndex !== expectedIndex || currentSteps[focusedIndex] !== newStep) return;
    editFocusedStep(true);
  }, 50);
}

// ===== Keyboard helpers =====

// Scroll the focused step into view (no-op if already visible). Used after
// arrow-key navigation and reorder so long plans stay usable.
function scrollFocusedIntoView() {
  if (focusedIndex < 0) return;
  const el = document.querySelector(`.step-item[data-index="${focusedIndex}"]`);
  if (el && el.scrollIntoView) {
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

// Begin editing the focused step's label. Optionally select-all so a
// brand-new step's placeholder is replaced on first keystroke.
function editFocusedStep(selectAllText = false) {
  if (focusedIndex < 0) return;
  const el = document.querySelector(`.step-item[data-index="${focusedIndex}"] .step-label`);
  if (!el) return;
  el.focus();
  if (selectAllText) selectAll(el);
}

// Move the focused step ±1 position in the list, then re-render.
// Returns true if anything moved.
function moveFocusedStep(delta) {
  if (currentState.editable === false) return false;
  const steps = currentState.data?.steps || [];
  const target = focusedIndex + delta;
  if (focusedIndex < 0 || target < 0 || target >= steps.length) return false;
  const [moved] = steps.splice(focusedIndex, 1);
  steps.splice(target, 0, moved);
  focusedIndex = target;
  renderPlanView();
  setTimeout(scrollFocusedIntoView, 0);
  return true;
}

// The dispatcher app.js calls into for plan-specific key handling. Returns
// true if the event was consumed (so app.js can stop processing).
function handlePlanKey(e) {
  const steps = currentState.data?.steps || [];
  if (steps.length === 0 && e.key.toLowerCase() !== 'a') return false;

  const k = e.key;

  // Reorder: Alt + arrow / J / K
  if (e.altKey && (k === 'ArrowUp' || k === 'k' || k === 'K')) {
    if (moveFocusedStep(-1)) { e.preventDefault(); return true; }
    return false;
  }
  if (e.altKey && (k === 'ArrowDown' || k === 'j' || k === 'J')) {
    if (moveFocusedStep(1)) { e.preventDefault(); return true; }
    return false;
  }

  // Navigation
  if (k === 'ArrowDown' || k === 'j' || k === 'J') {
    if (focusedIndex < steps.length - 1) {
      setFocusedIndex(focusedIndex + 1);
      scrollFocusedIntoView();
    }
    e.preventDefault();
    return true;
  }
  if (k === 'ArrowUp' || k === 'k' || k === 'K') {
    if (focusedIndex > 0) {
      setFocusedIndex(focusedIndex - 1);
      scrollFocusedIntoView();
    }
    e.preventDefault();
    return true;
  }

  if (currentState.editable === false) return false;

  // Toggle skip
  if (k === ' ' || k === 'Spacebar') {
    if (focusedIndex >= 0) {
      e.preventDefault();
      toggleSkip(focusedIndex);
      return true;
    }
  }

  // Enter edit mode on focused step (without leaking to global confirm)
  if (k === 'Enter' && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
    if (focusedIndex >= 0) {
      e.preventDefault();
      editFocusedStep(false);
      return true;
    }
  }

  // Delete focused step. Animate it out so the user sees the effect.
  if (k === 'Delete' || k === 'Backspace') {
    if (focusedIndex >= 0) {
      e.preventDefault();
      const index = focusedIndex;
      const target = steps[index];
      const el = document.querySelector(`.step-item[data-index="${index}"]`);
      if (el) {
        if (!pendingPlanDeletions.has(target)) {
          pendingPlanDeletions.add(target);
          el.classList.add('removing');
          setTimeout(() => settlePlanDeletion(target), 160);
        }
      } else {
        deleteStep(index);
      }
      return true;
    }
  }

  // Add new step
  if (k === 'a' || k === 'A') {
    e.preventDefault();
    addStep();
    return true;
  }

  return false;
}

// ===== Drag & Drop =====
function onDragStart(e) {
  if (currentState.editable === false) return;
  draggedStep = currentState.data.steps[Number(e.currentTarget.dataset.index)];
  e.currentTarget.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
}

function onDragOver(e) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
function onDragEnter(e) { e.currentTarget.classList.add('drag-over'); }
function onDragLeave(e) { e.currentTarget.classList.remove('drag-over'); }

function onDrop(e) {
  e.preventDefault();
  if (currentState.editable === false || !draggedStep) return;
  const target = e.currentTarget;
  target.classList.remove('drag-over');
  const dropIndex = parseInt(target.dataset.index);

  const steps = currentState.data.steps;
  const source = steps.indexOf(draggedStep);
  draggedStep = null;
  if (source >= 0 && source !== dropIndex && steps[dropIndex]) {
    const [moved] = steps.splice(source, 1);
    steps.splice(dropIndex, 0, moved);
    // Follow the dragged step with focus so keyboard nav stays intuitive
    // after a mouse drag.
    focusedIndex = dropIndex;
    renderPlanView();
  }
}

function onDragEnd(e) {
  e.currentTarget.classList.remove('dragging');
  document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
  draggedStep = null;
}

// Register with the dispatcher.
registerView('plan', renderPlanView);
registerKeyHandler('plan', handlePlanKey);
registerInfoUpdater('plan', () => {
  const steps = currentState.data?.steps || [];
  const active = steps.filter((s) => !s.skipped).length;
  return t.stepsActive(active, steps.length);
});
