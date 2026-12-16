/* =========================================================
   DERA SHANWARI — RIDER DELIVERY APPLICATION
   Mobile-first interface with Daylight & Night-Driving modes,
   Customer Call/WhatsApp/Navigation, Live GPS, COD Collection,
   and Counter Cash Handover submission.
   ========================================================= */

import {
  escapeHtml,
  formatPkr,
  normalizePhoneWa,
  normalizeAssignment
} from './shared/schema.js';
import { evaluateAssignmentTransition } from './shared/ops-logic.js';
import {
  bootOpsFirebase,
  signInOpsWithGoogle,
  signOutOps,
  buildLocalPreviewState,
  showOpsToast
} from './shared/ops-session.js';
import { showConfirmDialog, withActionLock } from './shared/ui-helpers.js';
import { getSavedLanguage, setSavedLanguage, t } from './shared/i18n.js';

const preview = buildLocalPreviewState();
const RIDER_THEME_KEY = 'dera_rider_theme_v1';

const state = {
  fb: null,
  user: null,
  role: 'guest',
  isAdmin: false,
  liveMode: false,
  lang: setSavedLanguage(getSavedLanguage()),
  nightMode: localStorage.getItem(RIDER_THEME_KEY) === 'dark',
  isOnline: true,
  lastCoords: null,
  activeTab: 'deliveries',
  assignments: preview.assignments.map((a) => normalizeAssignment(a.id, a)),
  unsub: null
};

const $ = (id) => document.getElementById(id);

function applyRiderTheme() {
  document.documentElement.setAttribute('data-ops-theme', state.nightMode ? 'rider-dark' : 'rider-light');
  $('btnRiderTheme').textContent = state.nightMode
    ? (state.lang === 'ur' ? 'ڈے موڈ' : 'Day')
    : (state.lang === 'ur' ? 'نائٹ موڈ' : 'Night');
  $('btnRiderTheme').setAttribute('aria-label', state.nightMode ? t('daylightMode', state.lang) : t('nightMode', state.lang));
  try { localStorage.setItem(RIDER_THEME_KEY, state.nightMode ? 'dark' : 'light'); } catch (_) {}
}

function updateDutyBar() {
  $('riderDutyTitle').textContent = `Rider Status: ${state.isOnline ? 'ONLINE' : 'OFFLINE'}`;
  $('riderDutySub').textContent = state.lastCoords
    ? `GPS: ${state.lastCoords.lat.toFixed(5)}, ${state.lastCoords.lng.toFixed(5)} · ${state.liveMode ? 'Live Firebase Sync' : 'Preview Mode'}`
    : (state.liveMode ? `Signed in as ${state.user?.email} · Live Firebase Sync` : 'Local Preview Mode — Sign in with your Rider Google account for live dispatches.');
  const btn = $('btnToggleDuty');
  btn.textContent = state.isOnline ? 'Online' : 'Offline';
  btn.classList.toggle('success', state.isOnline);
}

function renderRiderTab() {
  const mount = $('riderContentMount');
  if (state.activeTab === 'deliveries') {
    const active = state.assignments.filter((a) => !['delivered', 'failed', 'cancelled'].includes(a.status));
    if (!active.length) {
      mount.innerHTML = `<div class="ops-panel"><div class="ops-panel-body"><p class="ops-muted">No active delivery assignments right now. Stay Online to receive dispatches from Counter/Admin.</p></div></div>`;
      return;
    }

    mount.innerHTML = `<div class="rider-grid">${active.map((a) => {
      const waPhone = normalizePhoneWa(a.customerPhone);
      const mapQuery = encodeURIComponent(a.deliveryAddress || 'Mandi Bahauddin');
      const nextStep =
        a.status === 'assigned' ? { next: 'accepted', label: 'Accept Delivery' } :
        a.status === 'accepted' ? { next: 'picked_up', label: 'Picked Up from Kitchen' } :
        a.status === 'picked_up' ? { next: 'on_the_way', label: 'Start Navigation (On Way)' } :
        { next: 'delivered', label: a.cashDuePkr > 0 ? `Confirm Delivered & Collect ${formatPkr(a.cashDuePkr)}` : 'Confirm Delivered (Prepaid)' };

      return `
        <article class="ops-panel" style="margin-bottom:0;">
          <div class="ops-panel-head">
            <div>
              <div class="mono" style="font-size:17px;font-weight:800;">${escapeHtml(a.orderNumber)}</div>
              <div class="st-text info">${escapeHtml(a.status.replace(/_/g, ' ').toUpperCase())}</div>
            </div>
            <div style="text-align:right;">
              <div class="mono" style="font-size:17px;font-weight:800;">${escapeHtml(formatPkr(a.totalPkr))}</div>
              <div class="st-text ${a.cashDuePkr > 0 ? 'warn' : 'ok'}">${a.cashDuePkr > 0 ? `COD: ${escapeHtml(formatPkr(a.cashDuePkr))}` : 'PREPAID'}</div>
            </div>
          </div>
          <div class="ops-panel-body" style="display:flex;flex-direction:column;gap:12px;">
            <div>
              <div style="font-weight:700;font-size:15px;">${escapeHtml(a.customerName)}</div>
              <div class="ops-muted">${escapeHtml(a.deliveryAddress || 'No address provided')}</div>
              ${a.itemsSummary ? `<div class="ops-muted" style="margin-top:4px;">${escapeHtml(a.itemsSummary)}</div>` : ''}
            </div>

            <div class="ops-inline-actions">
              ${a.customerPhone ? `<a href="tel:${escapeHtml(a.customerPhone)}" class="ops-btn sm" style="flex:1;">Call Customer</a>` : ''}
              ${waPhone ? `<a href="https://wa.me/${waPhone}" target="_blank" rel="noopener" class="ops-btn sm" style="flex:1;">WhatsApp</a>` : ''}
              <a href="https://www.google.com/maps/search/?api=1&query=${mapQuery}" target="_blank" rel="noopener" class="ops-btn sm" style="flex:1;">Navigate</a>
            </div>

            <div style="display:flex;flex-direction:column;gap:8px;">
              <button type="button" class="ops-btn primary lg full" data-asg-next="${a.id}" data-next="${nextStep.next}">${escapeHtml(nextStep.label)}</button>
              <button type="button" class="ops-btn danger sm full" data-asg-fail="${a.id}">Report Delivery Failed</button>
            </div>
          </div>
        </article>
      `;
    }).join('')}</div>`;

    mount.querySelectorAll('[data-asg-next]').forEach((b) => {
      b.addEventListener('click', () => handleDeliveryStep(b.dataset.asgNext, b.dataset.next, b));
    });
    mount.querySelectorAll('[data-asg-fail]').forEach((b) => {
      b.addEventListener('click', async () => {
        const dlg = await showConfirmDialog({
          title: 'Report Failed Delivery',
          message: 'Enter reason why delivery could not be completed (customer unreachable, wrong address, refused).',
          confirmLabel: 'Mark Failed',
          danger: true,
          requireReason: true
        });
        if (dlg.confirmed) await handleDeliveryStep(b.dataset.asgFail, 'failed', b, dlg.reason);
      });
    });
    return;
  }

  if (state.activeTab === 'cod') {
    const withRider = state.assignments.filter((a) => a.cashHandoverStatus === 'with_rider');
    const submitted = state.assignments.filter((a) => a.cashHandoverStatus === 'submitted_by_rider');
    const totalHolding = withRider.reduce((s, a) => s + (a.cashCollectedPkr || a.cashDuePkr), 0);
    const totalSubmitted = submitted.reduce((s, a) => s + (a.cashCollectedPkr || a.cashDuePkr), 0);

    mount.innerHTML = `
      <div class="ops-kpi-grid" style="grid-template-columns:repeat(2,minmax(0,1fr));">
        <div class="ops-kpi">
          <div class="ops-kpi-label">Cash In Hand (To Submit)</div>
          <div class="ops-kpi-value">${escapeHtml(formatPkr(totalHolding))}</div>
          <div class="ops-kpi-sub">${withRider.length} delivered COD orders</div>
        </div>
        <div class="ops-kpi">
          <div class="ops-kpi-label">Submitted (Awaiting Counter)</div>
          <div class="ops-kpi-value">${escapeHtml(formatPkr(totalSubmitted))}</div>
          <div class="ops-kpi-sub">${submitted.length} pending verification</div>
        </div>
      </div>

      <section class="ops-panel">
        <div class="ops-panel-head"><h2>COD Handover Ledger</h2></div>
        <div class="ops-table-wrap">
          <table class="ops-table">
            <thead><tr><th>Order #</th><th>Status</th><th class="num">Collected</th><th>Action</th></tr></thead>
            <tbody>
              ${state.assignments.filter((a) => a.cashDuePkr > 0 && a.status === 'delivered').map((a) => `
                <tr>
                  <td class="mono"><strong>${escapeHtml(a.orderNumber)}</strong></td>
                  <td><span class="st-text ${a.cashHandoverStatus === 'received_by_counter' ? 'ok' : 'warn'}">${escapeHtml(a.cashHandoverStatus.replace(/_/g, ' '))}</span></td>
                  <td class="num"><strong>${escapeHtml(formatPkr(a.cashCollectedPkr || a.cashDuePkr))}</strong></td>
                  <td>
                    ${a.cashHandoverStatus === 'with_rider'
                      ? `<button type="button" class="ops-btn sm primary" data-submit-cod="${a.id}">Submit to Counter</button>`
                      : `<span class="ops-muted">${a.cashHandoverStatus === 'received_by_counter' ? 'Settled' : 'Waiting Counter'}</span>`}
                  </td>
                </tr>
              `).join('') || '<tr><td colspan="4" class="ops-muted">No delivered COD orders yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>
    `;

    mount.querySelectorAll('[data-submit-cod]').forEach((b) => {
      b.addEventListener('click', () => handleSubmitCodToCounter(b.dataset.submitCod, b));
    });
    return;
  }

  if (state.activeTab === 'history') {
    const done = state.assignments.filter((a) => ['delivered', 'failed', 'cancelled'].includes(a.status));
    mount.innerHTML = `
      <section class="ops-panel">
        <div class="ops-panel-head"><h2>Completed &amp; Past Deliveries (${done.length})</h2></div>
        <div class="ops-table-wrap">
          <table class="ops-table">
            <thead><tr><th>Order #</th><th>Customer</th><th>Status</th><th class="num">Amount</th></tr></thead>
            <tbody>
              ${done.map((a) => `
                <tr>
                  <td class="mono"><strong>${escapeHtml(a.orderNumber)}</strong></td>
                  <td>${escapeHtml(a.customerName)}<div class="ops-muted">${escapeHtml(a.deliveryAddress)}</div></td>
                  <td><span class="st-text ${a.status === 'delivered' ? 'ok' : 'err'}">${escapeHtml(a.status.toUpperCase())}</span></td>
                  <td class="num">${escapeHtml(formatPkr(a.totalPkr))}</td>
                </tr>
              `).join('') || '<tr><td colspan="4" class="ops-muted">No completed deliveries yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>
    `;
    return;
  }

  // Profile tab
  mount.innerHTML = `
    <section class="ops-panel">
      <div class="ops-panel-head"><h2>Rider Profile &amp; Display Preferences</h2></div>
      <div class="ops-panel-body" style="display:flex;flex-direction:column;gap:14px;">
        <div><strong>Account:</strong> ${escapeHtml(state.user?.email || 'Local Preview Rider')}</div>
        <div><strong>Role:</strong> ${escapeHtml(state.role.toUpperCase())}</div>
        <div class="ops-inline-actions">
          <button type="button" id="btnProfileDay" class="ops-btn ${!state.nightMode ? 'primary' : ''}">Daylight Light Mode</button>
          <button type="button" id="btnProfileNight" class="ops-btn ${state.nightMode ? 'primary' : ''}">Night-Driving Dark Mode</button>
        </div>
      </div>
    </section>
  `;
  $('btnProfileDay').addEventListener('click', () => { state.nightMode = false; applyRiderTheme(); renderRiderTab(); });
  $('btnProfileNight').addEventListener('click', () => { state.nightMode = true; applyRiderTheme(); renderRiderTab(); });
}

async function handleDeliveryStep(assignmentId, nextStatus, btnEl, failureReason = '') {
  const a = state.assignments.find((x) => x.id === assignmentId);
  if (!a) return;

  const evalRes = evaluateAssignmentTransition(a, nextStatus, {
    cashCollectedPkr: nextStatus === 'delivered' ? a.cashDuePkr : null,
    failureReason
  });
  if (!evalRes.ok) { showOpsToast(evalRes.error, true); return; }

  await withActionLock(`rider_asg_${assignmentId}`, btnEl, async () => {
    if (state.liveMode && state.fb?.db) {
      const { doc, updateDoc, serverTimestamp } = state.fb.fs;
      await updateDoc(doc(state.fb.db, 'deliveryAssignments', a.id), {
        ...evalRes.patch,
        updatedAt: serverTimestamp()
      });
      if (a.orderId && (nextStatus === 'on_the_way' || nextStatus === 'delivered')) {
        try {
          await updateDoc(doc(state.fb.db, 'orders', a.orderId), {
            status: nextStatus === 'delivered' ? 'delivered' : 'dispatched',
            cashHandoverStatus: evalRes.patch.cashHandoverStatus || a.cashHandoverStatus,
            updatedAt: serverTimestamp()
          });
        } catch (_) {}
      }
    } else {
      Object.assign(a, evalRes.patch);
      renderRiderTab();
    }
    showOpsToast(`${a.orderNumber} updated to ${nextStatus.replace(/_/g, ' ').toUpperCase()}.`);
  });
}

async function handleSubmitCodToCounter(assignmentId, btnEl) {
  const a = state.assignments.find((x) => x.id === assignmentId);
  if (!a || a.cashHandoverStatus !== 'with_rider') return;

  await withActionLock(`cod_sub_${assignmentId}`, btnEl, async () => {
    if (state.liveMode && state.fb?.db) {
      const { doc, updateDoc, serverTimestamp } = state.fb.fs;
      await updateDoc(doc(state.fb.db, 'deliveryAssignments', a.id), {
        cashHandoverStatus: 'submitted_by_rider',
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        version: a.version + 1
      });
    } else {
      a.cashHandoverStatus = 'submitted_by_rider';
      renderRiderTab();
    }
    showOpsToast(`Submitted ${formatPkr(a.cashCollectedPkr || a.cashDuePkr)} to Counter for verification.`);
  });
}

function attachRiderListener() {
  if (state.unsub) { try { state.unsub(); } catch (_) {} state.unsub = null; }
  if (!state.liveMode || !state.fb?.db || !state.fb?.fs || !state.user) return;

  const { collection, query, where, limit, onSnapshot } = state.fb.fs;
  const q = (state.isAdmin || state.role === 'counter')
    ? query(collection(state.fb.db, 'deliveryAssignments'), limit(60))
    : query(collection(state.fb.db, 'deliveryAssignments'), where('riderId', '==', state.user.uid), limit(60));

  state.unsub = onSnapshot(q, (snap) => {
    const rows = [];
    snap.forEach((d) => rows.push(normalizeAssignment(d.id, d.data() || {})));
    state.assignments = rows;
    renderRiderTab();
  }, () => {});
}

// Events
$('btnRiderTheme').addEventListener('click', () => { state.nightMode = !state.nightMode; applyRiderTheme(); });
$('btnRiderLang').addEventListener('click', () => {
  state.lang = setSavedLanguage(state.lang === 'en' ? 'ur' : 'en');
  $('btnRiderLang').textContent = t('languageLabel', state.lang);
  $('btnRiderAuth').textContent = state.user
    ? t('signOut', state.lang)
    : (state.lang === 'ur' ? 'سائن ان' : 'Sign in');
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n, state.lang); });
  applyRiderTheme();
});
$('btnRiderAuth').addEventListener('click', async () => {
  if (state.user) await signOutOps(state.fb);
  else await signInOpsWithGoogle(state.fb);
});
$('btnToggleDuty').addEventListener('click', async () => {
  state.isOnline = !state.isOnline;
  updateDutyBar();
  if (state.liveMode && state.fb?.db && state.user) {
    try {
      await state.fb.fs.setDoc(state.fb.fs.doc(state.fb.db, 'riders', state.user.uid), {
        name: state.user.displayName || 'Rider',
        approvalStatus: state.role === 'rider' || state.isAdmin ? 'approved' : 'pending',
        isOnline: state.isOnline,
        dutyStatus: state.isOnline ? 'available' : 'offline',
        updatedAt: state.fb.fs.serverTimestamp()
      }, { merge: true });
    } catch (_) {}
  }
  showOpsToast(`Duty status set to ${state.isOnline ? 'ONLINE' : 'OFFLINE'}.`);
});
$('btnPingGps').addEventListener('click', () => {
  if (!navigator.geolocation) { showOpsToast('Geolocation not supported on this device.', true); return; }
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      state.lastCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      updateDutyBar();
      if (state.liveMode && state.fb?.db && state.user) {
        try {
          await state.fb.fs.updateDoc(state.fb.fs.doc(state.fb.db, 'riders', state.user.uid), {
            lastLat: state.lastCoords.lat,
            lastLng: state.lastCoords.lng,
            lastLocationAt: state.fb.fs.serverTimestamp(),
            updatedAt: state.fb.fs.serverTimestamp()
          });
        } catch (_) {}
      }
      showOpsToast('GPS location updated.');
    },
    () => showOpsToast('Unable to read GPS location (check browser permission).', true)
  );
});

document.querySelectorAll('[data-rtab]').forEach((b) => {
  b.addEventListener('click', () => {
    state.activeTab = b.dataset.rtab;
    document.querySelectorAll('[data-rtab]').forEach((x) => x.classList.toggle('active', x.dataset.rtab === state.activeTab));
    renderRiderTab();
  });
});

applyRiderTheme();
updateDutyBar();
renderRiderTab();

bootOpsFirebase({
  onSessionChange: ({ fb, user, role, isAdmin }) => {
    state.fb = fb;
    state.user = user;
    state.role = role;
    state.isAdmin = isAdmin;
    state.liveMode = Boolean(user && (isAdmin || role === 'counter' || role === 'rider'));
    $('btnRiderAuth').textContent = user
      ? t('signOut', state.lang)
      : (state.lang === 'ur' ? 'سائن ان' : 'Sign in');
    $('btnRiderAuth').setAttribute('aria-label', user ? t('signOut', state.lang) : t('signInGoogle', state.lang));
    $('btnRiderAuth').classList.toggle('primary', !user);
    updateDutyBar();
    if (state.liveMode) attachRiderListener();
  }
});
