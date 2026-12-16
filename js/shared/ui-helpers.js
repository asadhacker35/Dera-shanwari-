/* =========================================================
   DERA SHANWARI — SHARED UI, DOUBLE-SUBMIT LOCK & QR HELPERS
   ========================================================= */

import { escapeHtml } from './schema.js';

const activeLocks = new Set();

/**
 * Prevents double-taps and concurrent duplicate submissions on async actions.
 */
export async function withActionLock(lockKey, buttonEl, fn) {
  if (activeLocks.has(lockKey)) return { locked: true };
  activeLocks.add(lockKey);
  const prevDisabled = buttonEl ? buttonEl.disabled : false;
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.setAttribute('aria-busy', 'true');
    buttonEl.classList.add('is-loading');
  }
  try {
    return await fn();
  } finally {
    activeLocks.delete(lockKey);
    if (buttonEl) {
      buttonEl.disabled = prevDisabled;
      buttonEl.removeAttribute('aria-busy');
      buttonEl.classList.remove('is-loading');
    }
  }
}

/**
 * Formats milliseconds into human-readable age (e.g. "2m ago", "Just now").
 */
export function formatAgeShort(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 10) return 'just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m ago`;
}

/**
 * Renders a compact sync status badge for any record.
 */
export function renderSyncStateBadge(syncState = 'synced') {
  const map = {
    synced: { cls: 'sync-chip synced', label: 'Synced' },
    pending_sync: { cls: 'sync-chip pending', label: 'Pending Sync' },
    local_only: { cls: 'sync-chip local', label: 'Local Only' },
    failed: { cls: 'sync-chip failed', label: 'Sync Failed' }
  };
  const cfg = map[syncState] || map.synced;
  return `<span class="${cfg.cls}">${escapeHtml(cfg.label)}</span>`;
}

/**
 * Accessible confirmation modal (replaces raw window.confirm for financial/destructive actions).
 */
export function showConfirmDialog({
  title = 'Confirm Action',
  message = 'Are you sure?',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  requireReason = false,
  reasonPlaceholder = 'Enter reason (required for audit log)...'
}) {
  return new Promise((resolve) => {
    const existing = document.getElementById('dsSharedConfirmDialog');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'dsSharedConfirmDialog';
    overlay.className = 'ds-confirm-overlay';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML = `
      <div class="ds-confirm-card">
        <h3 class="ds-confirm-title">${escapeHtml(title)}</h3>
        <p class="ds-confirm-msg">${escapeHtml(message)}</p>
        ${requireReason ? `<input type="text" id="dsConfirmReasonInput" class="ds-confirm-input" placeholder="${escapeHtml(reasonPlaceholder)}" />` : ''}
        <p id="dsConfirmErr" class="ds-confirm-err" style="display:none;"></p>
        <div class="ds-confirm-actions">
          <button type="button" class="ds-cbtn neutral" data-cact="cancel">${escapeHtml(cancelLabel)}</button>
          <button type="button" class="ds-cbtn ${danger ? 'danger' : 'primary'}" data-cact="ok">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);
    const reasonInput = overlay.querySelector('#dsConfirmReasonInput');
    const errEl = overlay.querySelector('#dsConfirmErr');
    const okBtn = overlay.querySelector('[data-cact="ok"]');
    const cancelBtn = overlay.querySelector('[data-cact="cancel"]');

    const cleanup = (result) => {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      resolve(result);
    };

    const onKey = (ev) => {
      if (ev.key === 'Escape') cleanup({ confirmed: false, reason: '' });
    };
    document.addEventListener('keydown', onKey);

    cancelBtn.addEventListener('click', () => cleanup({ confirmed: false, reason: '' }));
    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay) cleanup({ confirmed: false, reason: '' });
    });

    okBtn.addEventListener('click', () => {
      const reason = reasonInput ? reasonInput.value.trim() : '';
      if (requireReason && reason.length < 3) {
        errEl.textContent = 'Please provide a brief reason (min 3 characters) for the audit log.';
        errEl.style.display = 'block';
        reasonInput.focus();
        return;
      }
      cleanup({ confirmed: true, reason });
    });

    (reasonInput || okBtn).focus();
  });
}

/**
 * Sets document dir/lang for English, Roman Urdu, and Urdu RTL cleanly.
 */
export function applyDocumentLanguage(lang) {
  const isUrdu = lang === 'ur';
  document.documentElement.lang = isUrdu ? 'ur' : 'en';
  document.documentElement.dir = isUrdu ? 'rtl' : 'ltr';
  document.documentElement.classList.toggle('rtl-mode', isUrdu);
}
