/* =========================================================
   DERA SHANWARI — KITCHEN DISPLAY SYSTEM (KDS)
   High-contrast dark interface with live station routing,
   SLA elapsed timers, audio chime, and KOT reprint support.
   ========================================================= */

import { escapeHtml, normalizeOrder, orderTypeDisplayLabel } from './shared/schema.js';
import {
  KITCHEN_STATIONS,
  resolveKitchenStation,
  computeKdsTimerState,
  evaluateOrderStatusTransition
} from './shared/ops-logic.js';
import {
  bootOpsFirebase,
  signInOpsWithGoogle,
  signOutOps,
  buildLocalPreviewState,
  showOpsToast
} from './shared/ops-session.js';
import { openThermalPreviewModal } from './shared/printer.js';
import { withActionLock } from './shared/ui-helpers.js';
import { getSavedLanguage, setSavedLanguage, t } from './shared/i18n.js';

const preview = buildLocalPreviewState();

const state = {
  fb: null,
  user: null,
  role: 'guest',
  isAdmin: false,
  liveMode: false,
  lang: setSavedLanguage(getSavedLanguage()),
  station: 'all',
  soundOn: true,
  seenOrderIds: new Set(preview.orders.map((o) => o.id)),
  settings: preview.settings,
  orders: preview.orders.map((o) => normalizeOrder(o.id, o)),
  unsub: null
};

const $ = (id) => document.getElementById(id);

function playNewOrderChime() {
  if (!state.soundOn || typeof window === 'undefined') return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1174, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch (_) {}
}

function renderStationTabs() {
  const wrap = $('kdsStationFilters');
  wrap.innerHTML = KITCHEN_STATIONS.map((st) => `
    <button type="button" class="ops-seg-btn ${state.station === st.id ? 'active' : ''}" data-station="${st.id}">
      ${escapeHtml(state.lang === 'ur' ? st.labelUr : st.labelEn)}
    </button>
  `).join('');
  wrap.querySelectorAll('[data-station]').forEach((b) => {
    b.addEventListener('click', () => {
      state.station = b.dataset.station;
      renderStationTabs();
      renderBoard();
    });
  });
}

function orderMatchesStation(order) {
  if (state.station === 'all') return true;
  return order.items.some((it) => resolveKitchenStation(it.name) === state.station);
}

function renderBoard() {
  const board = $('kdsBoard');
  const active = state.orders
    .filter((o) => ['new', 'preparing', 'ready'].includes(o.status) && orderMatchesStation(o))
    .sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0));

  const newCount = active.filter((o) => o.status === 'new').length;
  const prepCount = active.filter((o) => o.status === 'preparing').length;
  const readyCount = active.filter((o) => o.status === 'ready').length;
  $('kdsSummaryText').textContent = `NEW: ${newCount} · COOKING: ${prepCount} · READY: ${readyCount}${state.liveMode ? ' · LIVE' : ' · PREVIEW'}`;

  if (!active.length) {
    board.innerHTML = `<div class="ops-panel" style="grid-column:1/-1;"><div class="ops-panel-body"><p class="ops-muted">No active kitchen tickets in this station. Incoming POS, Waiter, and Customer Website orders appear here automatically.</p></div></div>`;
    return;
  }

  board.innerHTML = active.map((o) => {
    const timer = computeKdsTimerState(o.createdAt);
    const primaryAction =
      o.status === 'new'
        ? `<button type="button" class="ops-btn primary lg" style="flex:1;" data-kds-next="${o.id}" data-next="preparing">${escapeHtml(t('startCooking', state.lang))}</button>`
        : o.status === 'preparing'
          ? `<button type="button" class="ops-btn success lg" style="flex:1;" data-kds-next="${o.id}" data-next="ready">${escapeHtml(t('markReady', state.lang))}</button>`
          : `<span class="st-text ok" style="flex:1;display:flex;align-items:center;justify-content:center;font-size:14px;">READY FOR PICKUP</span>`;

    return `
      <article class="kds-ticket ${timer.tier}">
        <div>
          <div class="kds-ticket-head">
            <div>
              <div class="mono" style="font-size:19px;font-weight:800;">${escapeHtml(o.orderNumber)}</div>
              <div class="ops-muted">${escapeHtml(orderTypeDisplayLabel(o.orderType))}${o.tableLabel ? ` · ${escapeHtml(o.tableLabel)}` : ''} · ${escapeHtml(o.channel.replace('_', ' '))}</div>
            </div>
            <div style="text-align:right;">
              <div class="mono" style="font-size:18px;font-weight:800;">${timer.elapsedMin}m</div>
              <div class="st-text ${timer.tier === 'urgent' ? 'err' : (timer.tier === 'warning' ? 'warn' : 'ok')}">${escapeHtml(timer.label)} · ${escapeHtml(o.status.toUpperCase())}</div>
            </div>
          </div>

          <div class="kds-ticket-items">
            ${o.items.map((it) => `
              <div class="kds-item-row">
                <span><span class="mono" style="color:var(--ops-accent);margin-right:6px;">${it.quantity}×</span>${escapeHtml(it.name)}${it.variantName ? ` <span class="ops-muted">(${escapeHtml(it.variantName)})</span>` : ''}</span>
              </div>
            `).join('')}
            ${o.note ? `<div style="padding-top:8px;border-top:1px dashed var(--ops-border-strong);color:var(--ops-warning);font-weight:600;">Note: ${escapeHtml(o.note)}</div>` : ''}
          </div>
        </div>

        <div class="kds-ticket-foot">
          ${primaryAction}
          <button type="button" class="ops-btn lg" data-kds-print="${o.id}">KOT</button>
        </div>
      </article>
    `;
  }).join('');

  board.querySelectorAll('[data-kds-next]').forEach((btn) => {
    btn.addEventListener('click', () => advanceTicket(btn.dataset.kdsNext, btn.dataset.next, btn));
  });
  board.querySelectorAll('[data-kds-print]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ord = state.orders.find((x) => x.id === btn.dataset.kdsPrint);
      if (ord) openThermalPreviewModal({ order: ord, jobType: 'kot', initialWidth: '80mm', restaurant: state.settings });
    });
  });
}

async function advanceTicket(orderId, nextStatus, btnEl) {
  const ord = state.orders.find((x) => x.id === orderId);
  if (!ord) return;
  const res = evaluateOrderStatusTransition(ord, nextStatus, { actorUid: state.user?.uid || 'kds_preview' });
  if (!res.ok) { showOpsToast(res.error, true); return; }

  await withActionLock(`kds_${orderId}`, btnEl, async () => {
    if (state.liveMode && state.fb?.db) {
      const { doc, updateDoc, serverTimestamp } = state.fb.fs;
      const tsField = nextStatus === 'preparing' ? { acceptedAt: serverTimestamp() } : { readyAt: serverTimestamp() };
      await updateDoc(doc(state.fb.db, 'orders', ord.id), {
        ...res.patch,
        ...tsField,
        updatedAt: serverTimestamp()
      });
      if (ord.trackingToken) {
        try {
          await updateDoc(doc(state.fb.db, 'publicOrderTracking', ord.trackingToken), {
            status: nextStatus,
            updatedAt: serverTimestamp()
          });
        } catch (_) {}
      }
    } else {
      Object.assign(ord, res.patch);
      renderBoard();
    }
    showOpsToast(`${ord.orderNumber} marked ${nextStatus.toUpperCase()}.`);
  });
}

function attachKdsListener() {
  if (state.unsub) { try { state.unsub(); } catch (_) {} state.unsub = null; }
  if (!state.liveMode || !state.fb?.db || !state.fb?.fs) return;

  const { collection, query, limit, onSnapshot } = state.fb.fs;
  state.unsub = onSnapshot(query(collection(state.fb.db, 'orders'), limit(100)), (snap) => {
    let hasNew = false;
    const rows = [];
    snap.forEach((d) => {
      const ord = normalizeOrder(d.id, d.data() || {});
      if (ord.status === 'new' && !state.seenOrderIds.has(ord.id)) {
        hasNew = true;
        state.seenOrderIds.add(ord.id);
      }
      rows.push(ord);
    });
    state.orders = rows;
    if (hasNew) playNewOrderChime();
    renderBoard();
  }, () => {});
}

$('btnKdsSound').addEventListener('click', () => {
  state.soundOn = !state.soundOn;
  $('btnKdsSound').textContent = state.soundOn ? 'Sound: ON' : 'Sound: OFF';
});

$('btnKdsLang').addEventListener('click', () => {
  state.lang = setSavedLanguage(state.lang === 'en' ? 'ur' : 'en');
  $('btnKdsLang').textContent = t('languageLabel', state.lang);
  renderStationTabs();
  renderBoard();
});

$('btnKdsAuth').addEventListener('click', async () => {
  if (state.user) await signOutOps(state.fb);
  else await signInOpsWithGoogle(state.fb);
});

renderStationTabs();
renderBoard();
setInterval(() => renderBoard(), 30000);

bootOpsFirebase({
  onSessionChange: ({ fb, user, role, isAdmin }) => {
    state.fb = fb;
    state.user = user;
    state.role = role;
    state.isAdmin = isAdmin;
    state.liveMode = Boolean(user && (isAdmin || role === 'counter' || role === 'kitchen'));
    $('btnKdsAuth').textContent = user ? t('signOut', state.lang) : t('signInGoogle', state.lang);
    $('btnKdsAuth').classList.toggle('primary', !user);
    if (state.liveMode) attachKdsListener();
    renderBoard();
  }
});
