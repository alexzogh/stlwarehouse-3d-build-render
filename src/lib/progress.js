// Global busy / progress overlay (feature: progress + cancel).
//
// A single viewport-scoped modal used by long-running operations (CSG in a
// worker, batch build ops, big exports). Two modes:
//   - indeterminate: a sliding stripe, no percentage (work whose progress we
//     cannot measure, e.g. a single CSG evaluate).
//   - determinate: a fixed-width fill driven by setProgress(0..1, text).
//
// An optional Cancel button invokes a caller-supplied callback (e.g. terminate
// the CSG worker). The overlay is a singleton: showing it again replaces the
// previous content.
const $ = (id) => document.getElementById(id);

let currentOnCancel = null;

function els() {
  return {
    overlay: $('progress-overlay'),
    title: $('progress-title'),
    text: $('progress-text'),
    fill: $('progress-fill'),
    percent: $('progress-percent'),
    cancel: $('btn-progress-cancel'),
  };
}

// Show the overlay. options:
//   { title, text, indeterminate = false, onCancel = null }
// onCancel: called when the Cancel button is clicked (button hidden if null).
export function showProgress(options = {}) {
  const { overlay, title, text, fill, percent, cancel } = els();
  if (!overlay) return;

  currentOnCancel = typeof options.onCancel === 'function' ? options.onCancel : null;
  title.textContent = options.title || 'Working…';
  text.textContent = options.text || '';

  if (options.indeterminate) {
    overlay.classList.add('indeterminate');
    fill.style.width = '';
    percent.textContent = '';
  } else {
    overlay.classList.remove('indeterminate');
    fill.style.width = '0%';
    percent.textContent = '';
  }

  if (currentOnCancel) {
    cancel.classList.remove('hidden');
  } else {
    cancel.classList.add('hidden');
  }

  overlay.classList.remove('hidden');
}

// Update a determinate progress bar. fraction: 0..1. text: optional caption.
export function setProgress(fraction, text) {
  const { fill, percent, text: textEl, overlay } = els();
  if (!overlay || overlay.classList.contains('indeterminate')) return;
  const pct = Math.max(0, Math.min(1, fraction)) * 100;
  fill.style.width = `${pct.toFixed(1)}%`;
  if (text != null) textEl.textContent = text;
  percent.textContent = `${Math.round(pct)}%`;
}

// Hide the overlay and clear the cancel callback.
export function hideProgress() {
  const { overlay, cancel } = els();
  currentOnCancel = null;
  if (overlay) overlay.classList.add('hidden');
  if (cancel) cancel.classList.add('hidden');
}

export function progressVisible() {
  const { overlay } = els();
  return !!overlay && !overlay.classList.contains('hidden');
}

// Wire the Cancel button once at startup.
export function initProgressOverlay() {
  const { cancel } = els();
  if (!cancel) return;
  cancel.addEventListener('click', () => {
    const cb = currentOnCancel;
    // Hide immediately so the UI feels responsive; the callback may be async.
    hideProgress();
    if (cb) {
      try { cb(); } catch (e) { console.error('progress cancel failed', e); }
    }
  });
}