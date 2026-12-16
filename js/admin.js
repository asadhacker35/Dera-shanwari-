/* =========================================================
   DERA SHANWARI — ADMIN APPLICATION (SWIFTPOS TERMINAL)
   Full live Firestore CRUD + Real-Time Subscriptions + Audit Logs
   ========================================================= */

import {
  escapeHtml,
  toPkrInt,
  formatPkr,
  normalizeOrder,
  normalizeTable,
  normalizeMenuItem,
  normalizeDailyDeal,
  normalizeRider,
  normalizeAssignment,
  reconcileFinancialReport,
  orderTypeDisplayLabel
} from './shared/schema.js';
import {
  evaluatePaymentProofDecision,
  evaluateCodSettlement,
  evaluateOrderStatusTransition,
  applyInventoryAdjustment
} from './shared/ops-logic.js';
import {
  bootOpsFirebase,
  signInOpsWithGoogle,
  signOutOps,
  writeOpsAuditLog,
  seedInitialRestaurantData,
  buildLocalPreviewState,
  showOpsToast,
  OperationType,
  handleFirestoreError
} from './shared/ops-session.js';
import {
  loadPrinterProfiles,
  savePrinterProfiles,
  loadLocalPrintQueue,
  saveLocalPrintQueue,
  openThermalPreviewModal
} from './shared/printer.js';
import { showConfirmDialog, withActionLock } from './shared/ui-helpers.js';
import { getSavedLanguage, setSavedLanguage, t } from './shared/i18n.js';

const preview = buildLocalPreviewState();

const state = {
  fb: null,
  user: null,
  role: 'guest',
  isAdmin: false,
  liveMode: false,
  lang: setSavedLanguage(getSavedLanguage()),
  activeTab: 'overview',
  orderFilterStatus: 'all',
  orderFilterChannel: 'all',
  openingCashPkr: 10000,
  unsubs: [],
  // Operational data
  settings: preview.settings,
  orders: preview.orders,
  tables: preview.tables,
  menuItems: preview.menuItems,
  dailyDeals: preview.dailyDeals,
  riders: preview.riders,
  assignments: preview.assignments,
  inventory: preview.inventory,
  staff: preview.staff,
  expenses: preview.expenses,
  attendance: preview.attendance,
  auditLogs: preview.auditLogs
};

const $ = (id) => document.getElementById(id);

function clearListeners() {
  state.unsubs.forEach((u) => { try { u(); } catch (_) {} });
  state.unsubs = [];
}

function attachAdminListeners() {
  clearListeners();
  const fb = state.fb;
  if (!fb?.db || !fb?.fs || !state.user || !state.liveMode) return;

  const { collection, doc, query, limit, onSnapshot } = fb.fs;

  const listenCol = (colName, maxDocs, onData) => {
    const q = query(collection(fb.db, colName), limit(maxDocs));
    const unsub = onSnapshot(q, (snap) => {
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...(d.data() || {}) }));
      onData(list);
      updateNavCounts();
      renderActiveTab();
    }, (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, colName, fb.auth);
      } catch (_) {
        showOpsToast(`Permission notice on ${colName}: verify your account role.`, true);
      }
    });
    state.unsubs.push(unsub);
  };

  state.unsubs.push(
    onSnapshot(doc(fb.db, 'restaurantSettings', 'default'), (snap) => {
      if (snap.exists()) {
        state.settings = { ...state.settings, ...snap.data() };
        if (state.activeTab === 'settings') renderActiveTab();
      }
    }, () => {})
  );

  listenCol('orders', 150, (rows) => {
    state.orders = rows.map((r) => normalizeOrder(r.id, r)).sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));
  });
  listenCol('tables', 60, (rows) => {
    state.tables = rows.map((r) => normalizeTable(r.id, r)).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  });
  listenCol('menuItems', 200, (rows) => {
    state.menuItems = rows.map((r) => normalizeMenuItem(r.id, r));
  });
  listenCol('dailyDeals', 50, (rows) => {
    state.dailyDeals = rows.map((r) => normalizeDailyDeal(r.id, r));
  });
  listenCol('riders', 60, (rows) => {
    state.riders = rows.map((r) => normalizeRider(r.id, r));
  });
  listenCol('deliveryAssignments', 120, (rows) => {
    state.assignments = rows.map((r) => normalizeAssignment(r.id, r));
  });
  listenCol('inventory', 120, (rows) => { state.inventory = rows; });
  listenCol('staff', 80, (rows) => { state.staff = rows; });
  listenCol('expenses', 120, (rows) => { state.expenses = rows; });
  listenCol('attendance', 120, (rows) => { state.attendance = rows; });
  if (state.isAdmin) {
    listenCol('auditLogs', 80, (rows) => {
      state.auditLogs = rows.sort((a, b) => Date.parse(b.clientTimestamp || 0) - Date.parse(a.clientTimestamp || 0));
    });
  }
}

function updateNavCounts() {
  const activeOrders = state.orders.filter((o) => !['completed', 'cancelled'].includes(o.status)).length;
  const pendingProofs = state.orders.filter((o) => o.paymentVerificationStatus === 'pending_review' && o.status !== 'cancelled').length;
  const occupiedTables = state.tables.filter((tb) => tb.status === 'occupied').length;
  const pendingCod = state.assignments.filter((a) => ['with_rider', 'submitted_by_rider'].includes(a.cashHandoverStatus)).length;
  const lowStock = state.inventory.filter((i) => Number(i.stockQty) <= Number(i.minThreshold)).length;

  $('navCountOrders').textContent = String(activeOrders);
  $('navCountProofs').textContent = String(pendingProofs);
  $('navCountTables').textContent = `${occupiedTables}/${state.tables.length}`;
  $('navCountCod').textContent = String(pendingCod);
  $('navCountLowStock').textContent = String(lowStock);
}

function renderAuthBanner() {
  const banner = $('adminAuthBanner');
  const title = $('adminAuthTitle');
  const sub = $('adminAuthSub');
  const actions = $('adminAuthBannerActions');
  const topBtn = $('btnAdminAuth');

  if (state.user && (state.isAdmin || state.role === 'counter')) {
    banner.classList.remove('preview');
    title.textContent = `Live Firebase Sync Active · ${state.user.email}`;
    sub.textContent = `Role: ${state.isAdmin ? 'Owner / Admin' : state.role} · Database: ${state.fb?.runtime?.databaseId || ''}`;
    topBtn.textContent = t('signOut', state.lang);
    topBtn.classList.remove('primary');
    actions.innerHTML = state.isAdmin && state.menuItems.length === 0
      ? `<button type="button" id="btnSeedDb" class="ops-btn primary sm">Initialize Menu, Tables &amp; Settings</button>`
      : '';
    const seedBtn = $('btnSeedDb');
    if (seedBtn) {
      seedBtn.addEventListener('click', () => withActionLock('seed_db', seedBtn, async () => {
        await seedInitialRestaurantData(state.fb, state.user);
        showOpsToast('Initialized Dera Shanwari catalog, tables, inventory & settings in Firestore.');
      }));
    }
    return;
  }

  if (state.user && !state.isAdmin && state.role !== 'counter') {
    banner.classList.add('preview');
    title.textContent = `Signed in as ${state.user.email} (${state.role})`;
    sub.textContent = 'This account does not have Owner/Admin privileges. Showing read-only local preview until Owner approves your role.';
    topBtn.textContent = t('signOut', state.lang);
    topBtn.classList.remove('primary');
    actions.innerHTML = '';
    return;
  }

  banner.classList.add('preview');
  title.textContent = 'Local Preview Mode — Sign in with Owner Google Account for Live Firebase Sync';
  sub.textContent = 'All operational workflows below work locally right now. Sign in with derashanwariresturantfastfood@gmail.com to connect live to Firestore.';
  topBtn.textContent = t('signInGoogle', state.lang);
  topBtn.classList.add('primary');
  actions.innerHTML = `<button type="button" id="btnBannerGoogleSignIn" class="ops-btn primary sm">Sign in with Google</button>`;
  $('btnBannerGoogleSignIn').addEventListener('click', () => signInOpsWithGoogle(state.fb));
}

// =========================================================================
// TAB RENDERERS
// =========================================================================

function renderActiveTab() {
  const mount = $('adminTabMount');
  if (!mount) return;
  const tab = state.activeTab;
  if (tab === 'overview') renderOverviewTab(mount);
  else if (tab === 'orders') renderOrdersTab(mount);
  else if (tab === 'payments') renderPaymentsTab(mount);
  else if (tab === 'tables') renderTablesTab(mount);
  else if (tab === 'menu') renderMenuTab(mount);
  else if (tab === 'riders') renderRidersTab(mount);
  else if (tab === 'inventory') renderInventoryTab(mount);
  else if (tab === 'staff') renderStaffTab(mount);
  else if (tab === 'finance') renderFinanceTab(mount);
  else if (tab === 'settings') renderSettingsTab(mount);
}

function renderOverviewTab(mount) {
  const rep = reconcileFinancialReport({
    orders: state.orders,
    expenses: state.expenses,
    assignments: state.assignments,
    openingCashPkr: state.openingCashPkr
  });
  const pendingProofs = state.orders.filter((o) => o.paymentVerificationStatus === 'pending_review' && o.status !== 'cancelled');
  const pendingCod = state.assignments.filter((a) => ['with_rider', 'submitted_by_rider'].includes(a.cashHandoverStatus));
  const lowStock = state.inventory.filter((i) => Number(i.stockQty) <= Number(i.minThreshold));
  const activeOrders = state.orders.filter((o) => !['completed', 'cancelled'].includes(o.status));

  mount.innerHTML = `
    <div class="ops-page-header">
      <div>
        <div class="ops-breadcrumb">Admin / Overview</div>
        <h1>Restaurant Operations Overview</h1>
      </div>
      <div class="ops-inline-actions">
        <a href="/pos" class="ops-btn primary">New POS Order</a>
        <a href="/kds" class="ops-btn">Open Kitchen Display</a>
      </div>
    </div>

    <div class="ops-kpi-grid">
      <div class="ops-kpi">
        <div class="ops-kpi-label">Net Billed Sales</div>
        <div class="ops-kpi-value">${escapeHtml(formatPkr(rep.netBilledPkr))}</div>
        <div class="ops-kpi-sub">${rep.totalOrders} orders · ${rep.cancelledOrders} cancelled</div>
      </div>
      <div class="ops-kpi">
        <div class="ops-kpi-label">Active Orders</div>
        <div class="ops-kpi-value">${activeOrders.length}</div>
        <div class="ops-kpi-sub">${state.tables.filter((x) => x.status === 'occupied').length} of ${state.tables.length} tables occupied</div>
      </div>
      <div class="ops-kpi">
        <div class="ops-kpi-label">Pending Payment Proofs</div>
        <div class="ops-kpi-value">${pendingProofs.length}</div>
        <div class="ops-kpi-sub">JazzCash / Easypaisa manual verification</div>
      </div>
      <div class="ops-kpi">
        <div class="ops-kpi-label">Unsettled Rider COD</div>
        <div class="ops-kpi-value">${escapeHtml(formatPkr(rep.codWithRiderPkr + rep.codSubmittedPkr))}</div>
        <div class="ops-kpi-sub">${pendingCod.length} delivery handovers pending</div>
      </div>
    </div>

    <section class="ops-panel">
      <div class="ops-panel-head">
        <h2>Recent Live Orders</h2>
        <button type="button" class="ops-btn sm" data-go-tab="orders">View All Orders</button>
      </div>
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Order #</th>
              <th>Source / Type</th>
              <th>Customer / Table</th>
              <th>Status</th>
              <th>Payment</th>
              <th class="num">Total</th>
            </tr>
          </thead>
          <tbody>
            ${state.orders.slice(0, 8).map((o) => `
              <tr>
                <td class="mono"><strong>${escapeHtml(o.orderNumber)}</strong></td>
                <td>${escapeHtml(o.channel.replace('_', ' '))} · ${escapeHtml(orderTypeDisplayLabel(o.orderType))}</td>
                <td>${escapeHtml(o.tableLabel || o.customerName || 'Walk-in')}</td>
                <td><span class="st-text ${o.status === 'cancelled' ? 'err' : (o.status === 'completed' ? 'ok' : 'info')}">${escapeHtml(o.status.toUpperCase())}</span></td>
                <td>${escapeHtml(o.paymentMethod)} · <span class="st-text ${o.paymentStatus === 'paid' ? 'ok' : 'warn'}">${escapeHtml(o.paymentStatus)}</span></td>
                <td class="num">${escapeHtml(formatPkr(o.totalPkr))}</td>
              </tr>
            `).join('') || '<tr><td colspan="6" class="ops-muted">No orders recorded yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </section>

    ${lowStock.length ? `
      <section class="ops-panel">
        <div class="ops-panel-head">
          <h2>Low Stock Inventory Alerts (${lowStock.length})</h2>
          <button type="button" class="ops-btn sm" data-go-tab="inventory">Manage Inventory</button>
        </div>
        <div class="ops-panel-body">
          ${lowStock.map((i) => `<div style="padding:6px 0;border-bottom:1px solid var(--ops-border);display:flex;justify-content:space-between;">
            <span><strong>${escapeHtml(i.name)}</strong> · ${escapeHtml(i.category || '')}</span>
            <span class="st-text err mono">${i.stockQty} ${escapeHtml(i.unit)} (Min: ${i.minThreshold})</span>
          </div>`).join('')}
        </div>
      </section>
    ` : ''}
  `;

  mount.querySelectorAll('[data-go-tab]').forEach((b) => {
    b.addEventListener('click', () => switchTab(b.dataset.goTab));
  });
}

function renderOrdersTab(mount) {
  const filtered = state.orders.filter((o) => {
    if (state.orderFilterStatus !== 'all' && o.status !== state.orderFilterStatus) return false;
    if (state.orderFilterChannel !== 'all' && o.channel !== state.orderFilterChannel) return false;
    return true;
  });

  const approvedRiders = state.riders.filter((r) => r.approvalStatus === 'approved');

  mount.innerHTML = `
    <div class="ops-page-header">
      <div>
        <div class="ops-breadcrumb">Admin / Orders &amp; Dispatch</div>
        <h1>All Orders (${filtered.length})</h1>
      </div>
      <div class="ops-inline-actions">
        <select id="selOrderStatusFilter" class="ops-select" style="width:auto;" aria-label="Filter by status">
          <option value="all">All Statuses</option>
          ${['new', 'preparing', 'ready', 'dispatched', 'delivered', 'completed', 'cancelled'].map((s) =>
            `<option value="${s}" ${state.orderFilterStatus === s ? 'selected' : ''}>${s.toUpperCase()}</option>`
          ).join('')}
        </select>
        <select id="selOrderChannelFilter" class="ops-select" style="width:auto;" aria-label="Filter by source">
          <option value="all">All Sources</option>
          <option value="customer_web" ${state.orderFilterChannel === 'customer_web' ? 'selected' : ''}>Customer Website</option>
          <option value="counter_pos" ${state.orderFilterChannel === 'counter_pos' ? 'selected' : ''}>Counter POS</option>
          <option value="waiter_app" ${state.orderFilterChannel === 'waiter_app' ? 'selected' : ''}>Waiter App</option>
          <option value="whatsapp" ${state.orderFilterChannel === 'whatsapp' ? 'selected' : ''}>WhatsApp</option>
        </select>
      </div>
    </div>

    <section class="ops-panel">
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Order #</th>
              <th>Customer &amp; Items</th>
              <th>Status</th>
              <th>Payment</th>
              <th>Rider</th>
              <th class="num">Total</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map((o) => {
              const nextBtn =
                o.status === 'new' ? `<button type="button" class="ops-btn sm primary" data-ord-next="${o.id}" data-next="preparing">Accept / Cook</button>` :
                o.status === 'preparing' ? `<button type="button" class="ops-btn sm primary" data-ord-next="${o.id}" data-next="ready">Mark Ready</button>` :
                o.status === 'ready' && o.orderType !== 'delivery' ? `<button type="button" class="ops-btn sm success" data-ord-next="${o.id}" data-next="completed">Complete</button>` :
                o.status === 'delivered' ? `<button type="button" class="ops-btn sm success" data-ord-next="${o.id}" data-next="completed">Complete</button>` : '';
              return `
                <tr>
                  <td>
                    <div class="mono"><strong>${escapeHtml(o.orderNumber)}</strong></div>
                    <div class="ops-muted">${escapeHtml(o.channel.replace('_', ' '))} · ${escapeHtml(orderTypeDisplayLabel(o.orderType))}</div>
                  </td>
                  <td>
                    <div><strong>${escapeHtml(o.tableLabel || o.customerName || 'Walk-in')}</strong> ${o.customerPhone ? `<span class="ops-muted mono">${escapeHtml(o.customerPhone)}</span>` : ''}</div>
                    <div class="ops-muted">${o.items.map((i) => `${i.quantity}x ${escapeHtml(i.name)}${i.variantName ? ` (${escapeHtml(i.variantName)})` : ''}`).join(', ')}</div>
                  </td>
                  <td><span class="st-text ${o.status === 'cancelled' ? 'err' : (o.status === 'completed' ? 'ok' : 'info')}">${escapeHtml(o.status.toUpperCase())}</span></td>
                  <td>
                    <div>${escapeHtml(o.paymentMethod)}</div>
                    <span class="st-text ${o.paymentStatus === 'paid' ? 'ok' : 'warn'}">${escapeHtml(o.paymentStatus)}</span>
                    ${o.paymentVerificationStatus === 'pending_review' ? '<div class="st-text warn">Proof Pending</div>' : ''}
                  </td>
                  <td>
                    ${o.orderType === 'delivery' && !['completed', 'cancelled'].includes(o.status) ? `
                      <select class="ops-select" style="min-width:130px;" data-assign-rider="${o.id}" aria-label="Assign rider for ${escapeHtml(o.orderNumber)}">
                        <option value="">${o.riderName ? escapeHtml(o.riderName) : 'Assign Rider...'}</option>
                        ${approvedRiders.map((r) => `<option value="${r.id}" ${o.riderId === r.id ? 'selected' : ''}>${escapeHtml(r.name)}</option>`).join('')}
                      </select>
                    ` : `<span class="ops-muted">${escapeHtml(o.riderName || '—')}</span>`}
                  </td>
                  <td class="num"><strong>${escapeHtml(formatPkr(o.totalPkr))}</strong></td>
                  <td>
                    <div class="ops-inline-actions">
                      ${nextBtn}
                      <button type="button" class="ops-btn sm" data-print-order="${o.id}" data-ptype="receipt">Receipt</button>
                      <button type="button" class="ops-btn sm" data-print-order="${o.id}" data-ptype="kot">KOT</button>
                      ${!['completed', 'cancelled'].includes(o.status) ? `<button type="button" class="ops-btn sm danger" data-ord-cancel="${o.id}">Cancel</button>` : ''}
                    </div>
                  </td>
                </tr>
              `;
            }).join('') || '<tr><td colspan="7" class="ops-muted">No orders match the current filter.</td></tr>'}
          </tbody>
        </table>
      </div>
    </section>
  `;

  $('selOrderStatusFilter').addEventListener('change', (e) => { state.orderFilterStatus = e.target.value; renderActiveTab(); });
  $('selOrderChannelFilter').addEventListener('change', (e) => { state.orderFilterChannel = e.target.value; renderActiveTab(); });

  mount.querySelectorAll('[data-ord-next]').forEach((btn) => {
    btn.addEventListener('click', () => handleOrderStatusChange(btn.dataset.ordNext, btn.dataset.next, btn));
  });
  mount.querySelectorAll('[data-ord-cancel]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const dlg = await showConfirmDialog({
        title: 'Cancel Order',
        message: 'Cancelling an order is logged permanently in the audit trail.',
        confirmLabel: 'Cancel Order',
        danger: true,
        requireReason: true
      });
      if (dlg.confirmed) await handleOrderStatusChange(btn.dataset.ordCancel, 'cancelled', btn, dlg.reason);
    });
  });
  mount.querySelectorAll('[data-assign-rider]').forEach((sel) => {
    sel.addEventListener('change', () => {
      if (sel.value) handleAssignRider(sel.dataset.assignRider, sel.value);
    });
  });
  mount.querySelectorAll('[data-print-order]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ord = state.orders.find((x) => x.id === btn.dataset.printOrder);
      if (ord) openThermalPreviewModal({ order: ord, jobType: btn.dataset.ptype, restaurant: state.settings });
    });
  });
}

function renderPaymentsTab(mount) {
  const proofOrders = state.orders.filter((o) =>
    ['JazzCash', 'EasyPaisa', 'Bank'].some((m) => o.paymentMethod.toLowerCase().includes(m.toLowerCase())) ||
    o.paymentVerificationStatus !== 'not_required'
  );

  mount.innerHTML = `
    <div class="ops-page-header">
      <div>
        <div class="ops-breadcrumb">Admin / Payment Proof Verification</div>
        <h1>JazzCash &amp; Easypaisa Verification</h1>
        <p class="ops-muted">Orders remain unpaid until an authorized Admin/Manager manually approves the TRX ID and payment screenshot.</p>
      </div>
    </div>

    <section class="ops-panel">
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Order #</th>
              <th>Customer</th>
              <th>Method &amp; TRX ID</th>
              <th>Proof</th>
              <th>Verification</th>
              <th class="num">Amount</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${proofOrders.map((o) => `
              <tr>
                <td class="mono"><strong>${escapeHtml(o.orderNumber)}</strong></td>
                <td>${escapeHtml(o.customerName)}<div class="ops-muted mono">${escapeHtml(o.customerPhone)}</div></td>
                <td><strong>${escapeHtml(o.paymentMethod)}</strong><div class="mono ops-muted">${escapeHtml(o.transactionId || 'No TRX ID')}</div></td>
                <td>
                  ${o.paymentProofDataUrl
                    ? `<button type="button" class="ops-btn sm" data-view-proof="${o.id}">View Screenshot</button>`
                    : (o.paymentProofPath ? `<span class="ops-muted">Stored in Storage</span>` : `<span class="ops-muted">Manual TRX only</span>`)}
                </td>
                <td><span class="st-text ${o.paymentVerificationStatus === 'verified' ? 'ok' : (o.paymentVerificationStatus === 'rejected' ? 'err' : 'warn')}">${escapeHtml(o.paymentVerificationStatus.replace('_', ' ').toUpperCase())}</span></td>
                <td class="num"><strong>${escapeHtml(formatPkr(o.totalPkr))}</strong></td>
                <td>
                  ${o.paymentVerificationStatus === 'pending_review' ? `
                    <div class="ops-inline-actions">
                      <button type="button" class="ops-btn sm success" data-pay-approve="${o.id}">Approve Proof</button>
                      <button type="button" class="ops-btn sm danger" data-pay-reject="${o.id}">Reject</button>
                    </div>
                  ` : `<span class="ops-muted">Decided</span>`}
                </td>
              </tr>
            `).join('') || '<tr><td colspan="7" class="ops-muted">No digital payment proofs in queue.</td></tr>'}
          </tbody>
        </table>
      </div>
    </section>
  `;

  mount.querySelectorAll('[data-pay-approve]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ord = state.orders.find((x) => x.id === btn.dataset.payApprove);
      if (!ord) return;
      const dlg = await showConfirmDialog({
        title: `Approve ${ord.paymentMethod} Payment?`,
        message: `Confirm TRX ID "${ord.transactionId || 'N/A'}" for ${ord.orderNumber} (${formatPkr(ord.totalPkr)}). This marks the order PAID and writes an immutable audit log.`,
        confirmLabel: 'Approve & Mark Paid'
      });
      if (!dlg.confirmed) return;
      await handlePaymentDecision(ord, 'approve', '', btn);
    });
  });

  mount.querySelectorAll('[data-pay-reject]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ord = state.orders.find((x) => x.id === btn.dataset.payReject);
      if (!ord) return;
      const dlg = await showConfirmDialog({
        title: `Reject Payment Proof (${ord.orderNumber})`,
        message: 'Provide a reason for rejecting this payment proof (saved to audit log).',
        confirmLabel: 'Reject Proof',
        danger: true,
        requireReason: true
      });
      if (!dlg.confirmed) return;
      await handlePaymentDecision(ord, 'reject', dlg.reason, btn);
    });
  });

  mount.querySelectorAll('[data-view-proof]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ord = state.orders.find((x) => x.id === btn.dataset.viewProof);
      if (!ord?.paymentProofDataUrl) return;
      const m = document.createElement('div');
      m.className = 'ops-modal-backdrop';
      m.innerHTML = `<div class="ops-modal-card"><div class="ops-modal-head"><h3>Payment Proof · ${escapeHtml(ord.orderNumber)}</h3><button type="button" class="ops-btn sm" id="closeProofImg">Close</button></div><img src="${ord.paymentProofDataUrl}" alt="Payment Proof" style="width:100%;border-radius:8px;" /></div>`;
      document.body.appendChild(m);
      m.querySelector('#closeProofImg').addEventListener('click', () => m.remove());
      m.addEventListener('click', (e) => { if (e.target === m) m.remove(); });
    });
  });
}

function renderTablesTab(mount) {
  mount.innerHTML = `
    <div class="ops-page-header">
      <div>
        <div class="ops-breadcrumb">Admin / Floor Plan &amp; Tables</div>
        <h1>Tables Management (${state.tables.length})</h1>
      </div>
    </div>

    <section class="ops-panel">
      <div class="ops-panel-head"><h2>Add Floor Plan Table</h2></div>
      <div class="ops-panel-body">
        <form id="formAddTable" class="ops-form-grid">
          <div class="ops-field"><label for="tblCode">Table Code</label><input id="tblCode" class="ops-input" placeholder="T9" required /></div>
          <div class="ops-field"><label for="tblLabel">Display Label</label><input id="tblLabel" class="ops-input" placeholder="Table 9" required /></div>
          <div class="ops-field"><label for="tblZone">Floor / Zone</label><input id="tblZone" class="ops-input" value="Main Hall" required /></div>
          <div class="ops-field"><label for="tblCap">Seating Capacity</label><input id="tblCap" type="number" min="1" max="30" class="ops-input" value="4" required /></div>
          <div style="grid-column:1/-1;"><button type="submit" class="ops-btn primary">Add Table</button></div>
        </form>
      </div>
    </section>

    <div class="ops-floor-grid">
      ${state.tables.map((tb) => `
        <div class="ops-table-tile ${tb.status === 'occupied' ? 'occupied' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>${escapeHtml(tb.label)}</strong>
            <span class="mono ops-muted">${escapeHtml(tb.code)}</span>
          </div>
          <div class="ops-muted">${escapeHtml(tb.zone)} · ${tb.capacity} seats</div>
          <div class="st-text ${tb.status === 'occupied' ? 'warn' : 'ok'}">${escapeHtml(tb.status.toUpperCase())}</div>
          ${tb.status === 'occupied' ? `<button type="button" class="ops-btn sm" data-release-tbl="${tb.id}" style="margin-top:6px;">Release Table</button>` : ''}
        </div>
      `).join('')}
    </div>
  `;

  $('formAddTable').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = $('tblCode').value.trim().toUpperCase();
    const label = $('tblLabel').value.trim();
    const zone = $('tblZone').value.trim();
    const capacity = Math.max(1, parseInt($('tblCap').value, 10) || 4);
    const id = `table_${code.toLowerCase().replace(/[^a-z0-9]/g, '') || Date.now()}`;
    const docData = normalizeTable(id, { code, label, zone, capacity, status: 'available', isActive: true });
    if (state.liveMode && state.fb?.db) {
      await state.fb.fs.setDoc(state.fb.fs.doc(state.fb.db, 'tables', id), { ...docData, updatedAt: state.fb.fs.serverTimestamp() });
    } else {
      state.tables.push(docData);
      renderActiveTab();
    }
    updateNavCounts();
    showOpsToast(`Added ${label}.`);
    e.target.reset();
  });

  mount.querySelectorAll('[data-release-tbl]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tb = state.tables.find((x) => x.id === btn.dataset.releaseTbl);
      if (!tb) return;
      const dlg = await showConfirmDialog({
        title: `Release ${tb.label}?`,
        message: 'Confirm that guests have settled and left. This marks the table available across POS and Customer Website.',
        confirmLabel: 'Release Table'
      });
      if (!dlg.confirmed) return;
      if (state.liveMode && state.fb?.db) {
        await state.fb.fs.updateDoc(state.fb.fs.doc(state.fb.db, 'tables', tb.id), {
          status: 'available',
          activeOrderId: '',
          guestCount: 0,
          updatedAt: state.fb.fs.serverTimestamp(),
          version: tb.version + 1
        });
        await writeOpsAuditLog(state.fb, {
          actionType: 'TABLE_RELEASED',
          user: state.user,
          actorRole: state.role,
          targetCollection: 'tables',
          targetId: tb.id,
          summary: `Released ${tb.label} to available`
        });
      } else {
        tb.status = 'available';
        tb.activeOrderId = '';
        tb.guestCount = 0;
        renderActiveTab();
      }
      updateNavCounts();
      showOpsToast(`${tb.label} released.`);
    });
  });
}

function renderMenuTab(mount) {
  mount.innerHTML = `
    <div class="ops-page-header">
      <div>
        <div class="ops-breadcrumb">Admin / Menu &amp; Daily Deals</div>
        <h1>Menu Catalog (${state.menuItems.length} Dishes)</h1>
      </div>
    </div>

    <section class="ops-panel">
      <div class="ops-panel-head"><h2>Add Dish to Live Menu</h2></div>
      <div class="ops-panel-body">
        <form id="formAddMenu" class="ops-form-grid">
          <div class="ops-field"><label for="dishName">Dish Name</label><input id="dishName" class="ops-input" placeholder="e.g. Mutton Shinwari Karahi" required /></div>
          <div class="ops-field">
            <label for="dishCat">Category</label>
            <select id="dishCat" class="ops-select">
              <option value="Pakistani Food">Pakistani Food</option>
              <option value="Bar B Q">Bar B Q</option>
              <option value="Fast Food">Fast Food</option>
              <option value="Tandoor">Tandoor</option>
              <option value="Chicken Karahi">Chicken Karahi</option>
              <option value="Mutton Karahi">Mutton Karahi</option>
              <option value="Beverages">Beverages</option>
            </select>
          </div>
          <div class="ops-field"><label for="dishPrice">Price (PKR)</label><input id="dishPrice" type="number" min="1" class="ops-input" placeholder="1450" required /></div>
          <div class="ops-field">
            <label for="dishStation">Kitchen Station</label>
            <select id="dishStation" class="ops-select">
              <option value="karahi_pakistani">Karahi &amp; Pakistani</option>
              <option value="bbq_grill">Bar B Q &amp; Grill</option>
              <option value="fast_food">Fast Food</option>
              <option value="tandoor">Tandoor</option>
            </select>
          </div>
          <div style="grid-column:1/-1;"><button type="submit" class="ops-btn primary">Add Menu Item</button></div>
        </form>
      </div>
    </section>

    <section class="ops-panel">
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Dish Name</th>
              <th>Category</th>
              <th>Station</th>
              <th class="num">Price</th>
              <th>Availability (Syncs Everywhere)</th>
            </tr>
          </thead>
          <tbody>
            ${state.menuItems.map((m) => `
              <tr>
                <td><strong>${escapeHtml(m.name)}</strong>${m.hasMultipleVariants ? `<div class="ops-muted">${m.resolvedVariants.map((v) => `${escapeHtml(v.name)}: ${formatPkr(v.pricePkr)}`).join(' · ')}</div>` : ''}</td>
                <td>${escapeHtml(m.categoryName)}</td>
                <td class="ops-muted">${escapeHtml(m.kitchenStation)}</td>
                <td class="num"><strong>${escapeHtml(formatPkr(m.pricePkr))}</strong></td>
                <td>
                  <button type="button" class="ops-btn sm ${m.available ? 'success' : 'neutral'}" data-toggle-avail="${m.id}">
                    ${m.available ? 'Available' : 'Sold Out'}
                  </button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;

  $('formAddMenu').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('dishName').value.trim();
    const categoryName = $('dishCat').value;
    const pricePkr = toPkrInt($('dishPrice').value);
    const kitchenStation = $('dishStation').value;
    const id = `item_${Date.now()}`;
    const item = { id, name, categoryName, pricePkr, available: true, onlineVisible: true, kitchenStation, description: '' };
    if (state.liveMode && state.fb?.db) {
      await state.fb.fs.setDoc(state.fb.fs.doc(state.fb.db, 'menuItems', id), { ...item, updatedAt: state.fb.fs.serverTimestamp() });
    } else {
      state.menuItems.unshift(normalizeMenuItem(id, item));
      renderActiveTab();
    }
    showOpsToast(`Added "${name}" (${formatPkr(pricePkr)}).`);
    e.target.reset();
  });

  mount.querySelectorAll('[data-toggle-avail]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const m = state.menuItems.find((x) => x.id === btn.dataset.toggleAvail);
      if (!m) return;
      const next = !m.available;
      if (state.liveMode && state.fb?.db) {
        await state.fb.fs.updateDoc(state.fb.fs.doc(state.fb.db, 'menuItems', m.id), {
          available: next,
          updatedAt: state.fb.fs.serverTimestamp()
        });
      } else {
        m.available = next;
        renderActiveTab();
      }
      showOpsToast(`${m.name} marked ${next ? 'Available' : 'Sold Out'}.`);
    });
  });
}

function renderRidersTab(mount) {
  mount.innerHTML = `
    <div class="ops-page-header">
      <div>
        <div class="ops-breadcrumb">Admin / Riders &amp; COD Settlement</div>
        <h1>Delivery Riders &amp; COD Reconciliation</h1>
      </div>
    </div>

    <section class="ops-panel">
      <div class="ops-panel-head"><h2>COD Cash Handover Queue</h2></div>
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Order #</th>
              <th>Rider</th>
              <th>Delivery Status</th>
              <th>Handover Status</th>
              <th class="num">Due / Collected</th>
              <th>Settle Cash</th>
            </tr>
          </thead>
          <tbody>
            ${state.assignments.map((a) => `
              <tr>
                <td class="mono"><strong>${escapeHtml(a.orderNumber)}</strong></td>
                <td>${escapeHtml(a.riderName)}</td>
                <td>${escapeHtml(a.status.replace(/_/g, ' '))}</td>
                <td><span class="st-text ${a.cashHandoverStatus === 'received_by_counter' ? 'ok' : (a.cashHandoverStatus === 'discrepancy' ? 'err' : 'warn')}">${escapeHtml(a.cashHandoverStatus.replace(/_/g, ' '))}</span></td>
                <td class="num">${escapeHtml(formatPkr(a.cashDuePkr))} / ${escapeHtml(formatPkr(a.cashCollectedPkr))}</td>
                <td>
                  ${a.status === 'delivered' && a.cashHandoverStatus !== 'received_by_counter' ? `
                    <button type="button" class="ops-btn sm primary" data-settle-cod="${a.id}">Verify COD</button>
                  ` : `<span class="ops-muted">${a.cashHandoverStatus === 'received_by_counter' ? 'Settled' : 'In Progress'}</span>`}
                </td>
              </tr>
            `).join('') || '<tr><td colspan="6" class="ops-muted">No rider assignments yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </section>

    <section class="ops-panel">
      <div class="ops-panel-head"><h2>Registered Riders (${state.riders.length})</h2></div>
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead>
            <tr><th>Name</th><th>Phone</th><th>Bike</th><th>Duty</th><th>Approval</th></tr>
          </thead>
          <tbody>
            ${state.riders.map((r) => `
              <tr>
                <td><strong>${escapeHtml(r.name)}</strong></td>
                <td class="mono">${escapeHtml(r.phone)}</td>
                <td>${escapeHtml(r.bike || '—')}</td>
                <td><span class="st-text ${r.isOnline ? 'ok' : 'muted'}">${r.isOnline ? 'ONLINE' : 'OFFLINE'}</span></td>
                <td>
                  <button type="button" class="ops-btn sm ${r.approvalStatus === 'approved' ? 'success' : 'neutral'}" data-toggle-rider="${r.id}">
                    ${escapeHtml(r.approvalStatus.toUpperCase())}
                  </button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;

  mount.querySelectorAll('[data-settle-cod]').forEach((btn) => {
    btn.addEventListener('click', () => openCodSettleModal(btn.dataset.settleCod));
  });

  mount.querySelectorAll('[data-toggle-rider]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const r = state.riders.find((x) => x.id === btn.dataset.toggleRider);
      if (!r) return;
      const next = r.approvalStatus === 'approved' ? 'suspended' : 'approved';
      if (state.liveMode && state.fb?.db) {
        await state.fb.fs.updateDoc(state.fb.fs.doc(state.fb.db, 'riders', r.id), {
          approvalStatus: next,
          updatedAt: state.fb.fs.serverTimestamp()
        });
      } else {
        r.approvalStatus = next;
        renderActiveTab();
      }
      showOpsToast(`Rider ${r.name} set to ${next}.`);
    });
  });
}

function openCodSettleModal(assignmentId) {
  const a = state.assignments.find((x) => x.id === assignmentId);
  if (!a) return;
  const expected = a.cashCollectedPkr > 0 ? a.cashCollectedPkr : a.cashDuePkr;
  const overlay = document.createElement('div');
  overlay.className = 'ops-modal-backdrop';
  overlay.innerHTML = `
    <div class="ops-modal-card" style="max-width:440px;">
      <div class="ops-modal-head">
        <div>
          <h3>Verify Rider COD Handover</h3>
          <p class="ops-muted">${escapeHtml(a.orderNumber)} · Rider: ${escapeHtml(a.riderName)}</p>
        </div>
        <button type="button" class="ops-btn sm" id="codClose">Close</button>
      </div>
      <form id="codForm">
        <div class="ops-field" style="margin-bottom:12px;">
          <label for="codRecv">Cash Received at Counter (PKR) · Expected: ${escapeHtml(formatPkr(expected))}</label>
          <input id="codRecv" type="number" min="0" class="ops-input mono" value="${expected}" required />
        </div>
        <div class="ops-field">
          <label for="codNote">Reconciliation Note (Required if amount differs)</label>
          <input id="codNote" class="ops-input" placeholder="e.g. Exact match or shortage reason" />
        </div>
        <div class="ops-modal-actions">
          <button type="button" class="ops-btn" id="codCancel">Cancel</button>
          <button type="submit" class="ops-btn primary">Confirm Settlement</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelector('#codClose').addEventListener('click', close);
  overlay.querySelector('#codCancel').addEventListener('click', close);

  overlay.querySelector('#codForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const recv = toPkrInt(overlay.querySelector('#codRecv').value);
    const note = overlay.querySelector('#codNote').value.trim();
    const res = evaluateCodSettlement(a, recv, { actorUid: state.user?.uid || 'preview_admin', note });
    if (!res.ok) {
      showOpsToast(res.error, true);
      return;
    }
    if (state.liveMode && state.fb?.db) {
      await state.fb.fs.updateDoc(state.fb.fs.doc(state.fb.db, 'deliveryAssignments', a.id), {
        ...res.patch,
        receivedAt: state.fb.fs.serverTimestamp(),
        updatedAt: state.fb.fs.serverTimestamp()
      });
      if (a.orderId) {
        try {
          await state.fb.fs.updateDoc(state.fb.fs.doc(state.fb.db, 'orders', a.orderId), {
            ...res.orderPatch,
            updatedAt: state.fb.fs.serverTimestamp()
          });
        } catch (_) {}
      }
      await writeOpsAuditLog(state.fb, {
        actionType: res.auditAction,
        user: state.user,
        actorRole: state.role,
        targetCollection: 'deliveryAssignments',
        targetId: a.id,
        summary: res.summary,
        amountPkr: recv
      });
    } else {
      Object.assign(a, res.patch);
      renderActiveTab();
    }
    updateNavCounts();
    showOpsToast(res.summary);
    close();
  });
}

function renderInventoryTab(mount) {
  mount.innerHTML = `
    <div class="ops-page-header">
      <div>
        <div class="ops-breadcrumb">Admin / Inventory &amp; Wastage</div>
        <h1>Kitchen Inventory (${state.inventory.length} Ingredients)</h1>
      </div>
    </div>

    <section class="ops-panel">
      <div class="ops-panel-head"><h2>Add Ingredient</h2></div>
      <div class="ops-panel-body">
        <form id="formAddInv" class="ops-form-grid">
          <div class="ops-field"><label for="invName">Ingredient Name</label><input id="invName" class="ops-input" placeholder="e.g. Basmati Rice" required /></div>
          <div class="ops-field"><label for="invCat">Category</label><input id="invCat" class="ops-input" value="Kitchen Staples" required /></div>
          <div class="ops-field"><label for="invStock">Current Stock</label><input id="invStock" type="number" step="0.5" min="0" class="ops-input" value="20" required /></div>
          <div class="ops-field"><label for="invUnit">Unit (kg, L, pcs)</label><input id="invUnit" class="ops-input" value="kg" required /></div>
          <div class="ops-field"><label for="invMin">Min Alert Threshold</label><input id="invMin" type="number" step="0.5" min="0" class="ops-input" value="8" required /></div>
          <div class="ops-field"><label for="invCost">Unit Cost (PKR)</label><input id="invCost" type="number" min="0" class="ops-input" value="320" required /></div>
          <div style="grid-column:1/-1;"><button type="submit" class="ops-btn primary">Save Ingredient</button></div>
        </form>
      </div>
    </section>

    <section class="ops-panel">
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Ingredient</th>
              <th>Category</th>
              <th class="num">Stock</th>
              <th class="num">Wastage</th>
              <th>Status</th>
              <th>Adjust</th>
            </tr>
          </thead>
          <tbody>
            ${state.inventory.map((i) => {
              const isLow = Number(i.stockQty) <= Number(i.minThreshold);
              return `
                <tr>
                  <td><strong>${escapeHtml(i.name)}</strong></td>
                  <td>${escapeHtml(i.category || '')}</td>
                  <td class="num"><strong>${i.stockQty} ${escapeHtml(i.unit)}</strong></td>
                  <td class="num">${i.wastageQty || 0} ${escapeHtml(i.unit)}</td>
                  <td><span class="st-text ${isLow ? 'err' : 'ok'}">${isLow ? 'LOW STOCK' : 'IN STOCK'}</span></td>
                  <td>
                    <div class="ops-inline-actions">
                      <button type="button" class="ops-btn sm" data-inv-act="restock" data-inv-id="${i.id}">+5 Restock</button>
                      <button type="button" class="ops-btn sm danger" data-inv-act="wastage" data-inv-id="${i.id}">-1 Wastage</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;

  $('formAddInv').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = `inv_${Date.now()}`;
    const docData = {
      id,
      name: $('invName').value.trim(),
      category: $('invCat').value.trim(),
      unit: $('invUnit').value.trim(),
      stockQty: Number($('invStock').value) || 0,
      minThreshold: Number($('invMin').value) || 0,
      unitCostPkr: toPkrInt($('invCost').value),
      wastageQty: 0
    };
    if (state.liveMode && state.fb?.db) {
      await state.fb.fs.setDoc(state.fb.fs.doc(state.fb.db, 'inventory', id), { ...docData, updatedAt: state.fb.fs.serverTimestamp() });
    } else {
      state.inventory.push(docData);
      renderActiveTab();
    }
    updateNavCounts();
    showOpsToast(`Added ${docData.name} to inventory.`);
    e.target.reset();
  });

  mount.querySelectorAll('[data-inv-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const item = state.inventory.find((x) => x.id === btn.dataset.invId);
      if (!item) return;
      const type = btn.dataset.invAct;
      const qty = type === 'restock' ? 5 : 1;
      const res = applyInventoryAdjustment(item, { type, qty });
      if (!res.ok) { showOpsToast(res.error, true); return; }
      if (state.liveMode && state.fb?.db) {
        await state.fb.fs.updateDoc(state.fb.fs.doc(state.fb.db, 'inventory', item.id), {
          stockQty: res.nextStockQty,
          wastageQty: res.nextWastageQty,
          updatedAt: state.fb.fs.serverTimestamp()
        });
      } else {
        item.stockQty = res.nextStockQty;
        item.wastageQty = res.nextWastageQty;
        renderActiveTab();
      }
      updateNavCounts();
      showOpsToast(`${item.name}: stock updated to ${res.nextStockQty} ${item.unit}.`);
    });
  });
}

function renderStaffTab(mount) {
  const todayKey = new Date().toISOString().slice(0, 10);
  mount.innerHTML = `
    <div class="ops-page-header">
      <div>
        <div class="ops-breadcrumb">Admin / Staff, Roles &amp; Attendance</div>
        <h1>Staff Roster &amp; Payroll (${state.staff.length})</h1>
      </div>
    </div>

    <section class="ops-panel">
      <div class="ops-panel-head"><h2>Add Staff Member</h2></div>
      <div class="ops-panel-body">
        <form id="formAddStaff" class="ops-form-grid">
          <div class="ops-field"><label for="stfName">Full Name</label><input id="stfName" class="ops-input" required /></div>
          <div class="ops-field"><label for="stfRole">Role</label>
            <select id="stfRole" class="ops-select">
              <option value="counter">Counter / Cashier</option>
              <option value="waiter">Waiter</option>
              <option value="kitchen">Kitchen Staff</option>
              <option value="rider">Delivery Rider</option>
              <option value="admin">Admin / Manager</option>
            </select>
          </div>
          <div class="ops-field"><label for="stfPhone">Phone</label><input id="stfPhone" class="ops-input" placeholder="03XX-XXXXXXX" /></div>
          <div class="ops-field"><label for="stfSalary">Monthly Salary (PKR)</label><input id="stfSalary" type="number" min="0" class="ops-input" value="35000" /></div>
          <div class="ops-field"><label for="stfShift">Shift</label><input id="stfShift" class="ops-input" value="Evening (4PM-2AM)" /></div>
          <div class="ops-field"><label for="stfUid">Firebase UID (Optional, for RBAC login)</label><input id="stfUid" class="ops-input mono" placeholder="Auto-generated if empty" /></div>
          <div style="grid-column:1/-1;"><button type="submit" class="ops-btn primary">Save Staff Member</button></div>
        </form>
      </div>
    </section>

    <section class="ops-panel">
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead>
            <tr><th>Name</th><th>Role</th><th>Shift</th><th class="num">Salary (PKR)</th><th>Today (${todayKey})</th></tr>
          </thead>
          <tbody>
            ${state.staff.map((s) => {
              const att = state.attendance.find((a) => a.staffId === s.id && a.dateKey === todayKey);
              return `
                <tr>
                  <td><strong>${escapeHtml(s.name)}</strong><div class="ops-muted">${escapeHtml(s.phone || s.email || '')}</div></td>
                  <td>${escapeHtml(String(s.role || '').toUpperCase())}</td>
                  <td>${escapeHtml(s.shift || '—')}</td>
                  <td class="num">${escapeHtml(formatPkr(s.salaryPkr || 0))}</td>
                  <td>
                    <div class="ops-inline-actions">
                      <span class="st-text ${att?.status === 'present' ? 'ok' : 'muted'}">${escapeHtml((att?.status || 'unmarked').toUpperCase())}</span>
                      <button type="button" class="ops-btn sm" data-mark-att="${s.id}">Mark Present</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;

  $('formAddStaff').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('stfUid').value.trim() || `stf_${Date.now()}`;
    const docData = {
      id,
      uid: id,
      name: $('stfName').value.trim(),
      role: $('stfRole').value,
      phone: $('stfPhone').value.trim(),
      shift: $('stfShift').value.trim(),
      salaryPkr: toPkrInt($('stfSalary').value),
      approvalStatus: 'approved'
    };
    if (state.liveMode && state.fb?.db) {
      await state.fb.fs.setDoc(state.fb.fs.doc(state.fb.db, 'staff', id), { ...docData, updatedAt: state.fb.fs.serverTimestamp() });
      await writeOpsAuditLog(state.fb, {
        actionType: 'ROLE_GRANTED',
        user: state.user,
        actorRole: state.role,
        targetCollection: 'staff',
        targetId: id,
        summary: `Added staff member ${docData.name} as ${docData.role}`
      });
    } else {
      state.staff.push(docData);
      renderActiveTab();
    }
    showOpsToast(`Saved staff member ${docData.name}.`);
    e.target.reset();
  });

  mount.querySelectorAll('[data-mark-att]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const s = state.staff.find((x) => x.id === btn.dataset.markAtt);
      if (!s) return;
      const recId = `att_${s.id}_${todayKey}`;
      const rec = { id: recId, staffId: s.id, staffName: s.name, role: s.role, dateKey: todayKey, status: 'present' };
      if (state.liveMode && state.fb?.db) {
        await state.fb.fs.setDoc(state.fb.fs.doc(state.fb.db, 'attendance', recId), { ...rec, clockInAt: state.fb.fs.serverTimestamp() });
      } else {
        state.attendance = state.attendance.filter((a) => a.id !== recId);
        state.attendance.push(rec);
        renderActiveTab();
      }
      showOpsToast(`Marked ${s.name} Present for ${todayKey}.`);
    });
  });
}

function renderFinanceTab(mount) {
  const rep = reconcileFinancialReport({
    orders: state.orders,
    expenses: state.expenses,
    assignments: state.assignments,
    openingCashPkr: state.openingCashPkr
  });

  mount.innerHTML = `
    <div class="ops-page-header">
      <div>
        <div class="ops-breadcrumb">Admin / Expenses, Cash Register &amp; Financial Reports</div>
        <h1>Financial Reconciliation</h1>
      </div>
      <div class="ops-inline-actions">
        <button type="button" id="btnExportCsv" class="ops-btn">Export Orders CSV</button>
      </div>
    </div>

    <div class="ops-kpi-grid">
      <div class="ops-kpi">
        <div class="ops-kpi-label">Cash Paid</div>
        <div class="ops-kpi-value">${escapeHtml(formatPkr(rep.cashPaidPkr))}</div>
        <div class="ops-kpi-sub">Digital Paid: ${escapeHtml(formatPkr(rep.digitalPaidPkr))}</div>
      </div>
      <div class="ops-kpi">
        <div class="ops-kpi-label">Total Expenses</div>
        <div class="ops-kpi-value">${escapeHtml(formatPkr(rep.expensesPkr))}</div>
        <div class="ops-kpi-sub">${state.expenses.length} recorded entries</div>
      </div>
      <div class="ops-kpi">
        <div class="ops-kpi-label">Expected Cash Drawer</div>
        <div class="ops-kpi-value">${escapeHtml(formatPkr(rep.expectedCashDrawerPkr))}</div>
        <div class="ops-kpi-sub">Opening: ${escapeHtml(formatPkr(rep.openingCashPkr))}</div>
      </div>
      <div class="ops-kpi">
        <div class="ops-kpi-label">Net Operating Cash</div>
        <div class="ops-kpi-value">${escapeHtml(formatPkr(rep.netOperatingCashPkr))}</div>
        <div class="ops-kpi-sub">Unpaid Balance: ${escapeHtml(formatPkr(rep.unpaidBalancePkr))}</div>
      </div>
    </div>

    <section class="ops-panel">
      <div class="ops-panel-head"><h2>Record Daily Expense</h2></div>
      <div class="ops-panel-body">
        <form id="formAddExp" class="ops-form-grid">
          <div class="ops-field"><label for="expTitle">Expense Description</label><input id="expTitle" class="ops-input" placeholder="e.g. Fresh Mutton Purchase" required /></div>
          <div class="ops-field"><label for="expCat">Category</label><input id="expCat" class="ops-input" value="Kitchen Supplies" required /></div>
          <div class="ops-field"><label for="expAmt">Amount (PKR)</label><input id="expAmt" type="number" min="1" class="ops-input" required /></div>
          <div class="ops-field"><label for="expNote">Note</label><input id="expNote" class="ops-input" placeholder="Bill # or supplier name" /></div>
          <div style="grid-column:1/-1;"><button type="submit" class="ops-btn primary">Record Expense</button></div>
        </form>
      </div>
    </section>

    <section class="ops-panel">
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead><tr><th>Description</th><th>Category</th><th>Note</th><th class="num">Amount</th></tr></thead>
          <tbody>
            ${state.expenses.map((ex) => `
              <tr>
                <td><strong>${escapeHtml(ex.title)}</strong></td>
                <td>${escapeHtml(ex.category)}</td>
                <td class="ops-muted">${escapeHtml(ex.note || '—')}</td>
                <td class="num"><strong>${escapeHtml(formatPkr(ex.amountPkr))}</strong></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;

  $('formAddExp').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = `exp_${Date.now()}`;
    const docData = {
      id,
      title: $('expTitle').value.trim(),
      category: $('expCat').value.trim(),
      amountPkr: toPkrInt($('expAmt').value),
      note: $('expNote').value.trim(),
      recordedByUid: state.user?.uid || 'preview_admin'
    };
    if (state.liveMode && state.fb?.db) {
      await state.fb.fs.setDoc(state.fb.fs.doc(state.fb.db, 'expenses', id), { ...docData, createdAt: state.fb.fs.serverTimestamp() });
      await writeOpsAuditLog(state.fb, {
        actionType: 'EXPENSE_RECORDED',
        user: state.user,
        actorRole: state.role,
        targetCollection: 'expenses',
        targetId: id,
        summary: `Expense recorded: ${docData.title} (${formatPkr(docData.amountPkr)})`,
        amountPkr: docData.amountPkr
      });
    } else {
      state.expenses.unshift(docData);
      renderActiveTab();
    }
    showOpsToast(`Recorded expense: ${docData.title}.`);
    e.target.reset();
  });

  $('btnExportCsv').addEventListener('click', () => {
    const headers = ['OrderNumber', 'Channel', 'Type', 'Status', 'PaymentMethod', 'PaymentStatus', 'TotalPKR', 'PaidPKR'];
    const rows = state.orders.map((o) => [o.orderNumber, o.channel, o.orderType, o.status, o.paymentMethod, o.paymentStatus, o.totalPkr, o.paidPkr].join(','));
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `dera-shanwari-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    showOpsToast('Exported CSV report.');
  });
}

function renderSettingsTab(mount) {
  const profiles = loadPrinterProfiles();
  const printQueue = loadLocalPrintQueue();

  mount.innerHTML = `
    <div class="ops-page-header">
      <div>
        <div class="ops-breadcrumb">Admin / Printers, Settings &amp; Audit Logs</div>
        <h1>Printers, Settings &amp; Audit Trail</h1>
      </div>
    </div>

    <section class="ops-panel">
      <div class="ops-panel-head"><h2>Restaurant &amp; Payment Account Settings</h2></div>
      <div class="ops-panel-body">
        <form id="formSettings" class="ops-form-grid">
          <div class="ops-field"><label for="setName">Restaurant Name</label><input id="setName" class="ops-input" value="${escapeHtml(state.settings.name || '')}" required /></div>
          <div class="ops-field"><label for="setPhone">Phone</label><input id="setPhone" class="ops-input" value="${escapeHtml(state.settings.phone || '')}" /></div>
          <div class="ops-field"><label for="setDelFee">Default Delivery Fee (PKR)</label><input id="setDelFee" type="number" min="0" class="ops-input" value="${toPkrInt(state.settings.defaultDeliveryFeePkr)}" /></div>
          <div class="ops-field"><label for="setTax">Tax (%)</label><input id="setTax" type="number" step="0.5" min="0" max="50" class="ops-input" value="${Number(state.settings.taxPercent) || 0}" /></div>
          <div class="ops-field"><label for="setJazz">JazzCash Account Number</label><input id="setJazz" class="ops-input mono" value="${escapeHtml(state.settings.jazzcashNumber || '')}" /></div>
          <div class="ops-field"><label for="setEasy">Easypaisa Account Number</label><input id="setEasy" class="ops-input mono" value="${escapeHtml(state.settings.easypaisaNumber || '')}" /></div>
          <div style="grid-column:1/-1;"><button type="submit" class="ops-btn primary">Save Settings</button></div>
        </form>
      </div>
    </section>

    <section class="ops-panel">
      <div class="ops-panel-head"><h2>Thermal Printer Profiles (58mm / 80mm)</h2></div>
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead><tr><th>Profile</th><th>Width</th><th>Role</th><th>Target / Hardware Note</th></tr></thead>
          <tbody>
            ${profiles.map((p) => `
              <tr>
                <td><strong>${escapeHtml(p.name)}</strong></td>
                <td class="mono">${escapeHtml(p.width)}</td>
                <td>${escapeHtml(p.role.toUpperCase())}</td>
                <td class="ops-muted">${escapeHtml(p.target)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </section>

    <section class="ops-panel">
      <div class="ops-panel-head"><h2>Print Queue &amp; Failed Job Retry (${printQueue.length})</h2></div>
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead><tr><th>Order</th><th>Type / Width</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${printQueue.slice(0, 12).map((j) => `
              <tr>
                <td class="mono"><strong>${escapeHtml(j.orderNumber || j.id)}</strong></td>
                <td>${escapeHtml(j.jobType.toUpperCase())} · ${escapeHtml(j.profileWidth)}</td>
                <td><span class="st-text ${j.status === 'printed' ? 'ok' : (j.status === 'failed' ? 'err' : 'warn')}">${escapeHtml(j.status.toUpperCase())}</span></td>
                <td>
                  ${j.status !== 'printed' ? `<button type="button" class="ops-btn sm primary" data-retry-pj="${j.id}">Retry Print</button>` : '<span class="ops-muted">Done</span>'}
                </td>
              </tr>
            `).join('') || '<tr><td colspan="4" class="ops-muted">No print jobs queued yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </section>

    <section class="ops-panel">
      <div class="ops-panel-head"><h2>Immutable Audit Logs (${state.auditLogs.length})</h2></div>
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead><tr><th>Action</th><th>Actor</th><th>Summary</th></tr></thead>
          <tbody>
            ${state.auditLogs.slice(0, 20).map((al) => `
              <tr>
                <td class="mono">${escapeHtml(al.actionType)}</td>
                <td>${escapeHtml(al.actorName || al.actorUid)}</td>
                <td>${escapeHtml(al.summary)}</td>
              </tr>
            `).join('') || '<tr><td colspan="3" class="ops-muted">Audit logs will appear here when signed in as Owner/Admin.</td></tr>'}
          </tbody>
        </table>
      </div>
    </section>
  `;

  $('formSettings').addEventListener('submit', async (e) => {
    e.preventDefault();
    const patch = {
      name: $('setName').value.trim(),
      phone: $('setPhone').value.trim(),
      defaultDeliveryFeePkr: toPkrInt($('setDelFee').value),
      taxPercent: Number($('setTax').value) || 0,
      jazzcashNumber: $('setJazz').value.trim(),
      easypaisaNumber: $('setEasy').value.trim()
    };
    state.settings = { ...state.settings, ...patch };
    if (state.liveMode && state.fb?.db) {
      await state.fb.fs.setDoc(state.fb.fs.doc(state.fb.db, 'restaurantSettings', 'default'), {
        ...state.settings,
        updatedAt: state.fb.fs.serverTimestamp()
      }, { merge: true });
      await writeOpsAuditLog(state.fb, {
        actionType: 'SETTINGS_UPDATED',
        user: state.user,
        actorRole: state.role,
        targetCollection: 'restaurantSettings',
        targetId: 'default',
        summary: `Updated restaurant settings (Delivery: ${formatPkr(patch.defaultDeliveryFeePkr)}, Tax: ${patch.taxPercent}%)`
      });
    }
    showOpsToast('Restaurant settings saved.');
  });

  mount.querySelectorAll('[data-retry-pj]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = loadLocalPrintQueue();
      const job = q.find((x) => x.id === btn.dataset.retryPj);
      if (!job) return;
      job.status = 'printed';
      job.retryCount = (job.retryCount || 0) + 1;
      saveLocalPrintQueue(q);
      renderActiveTab();
      showOpsToast(`Retried print job for ${job.orderNumber}.`);
    });
  });
}

// =========================================================================
// MUTATION HANDLERS
// =========================================================================

async function handleOrderStatusChange(orderId, nextStatus, btnEl, reason = '') {
  const ord = state.orders.find((x) => x.id === orderId);
  if (!ord) return;
  const evalRes = evaluateOrderStatusTransition(ord, nextStatus, { actorUid: state.user?.uid || 'preview', reason });
  if (!evalRes.ok) {
    showOpsToast(evalRes.error, true);
    return;
  }

  await withActionLock(`ord_${orderId}`, btnEl, async () => {
    if (state.liveMode && state.fb?.db) {
      const { doc, updateDoc, serverTimestamp } = state.fb.fs;
      await updateDoc(doc(state.fb.db, 'orders', orderId), {
        ...evalRes.patch,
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
      if (nextStatus === 'cancelled') {
        await writeOpsAuditLog(state.fb, {
          actionType: 'ORDER_CANCELLED',
          user: state.user,
          actorRole: state.role,
          targetCollection: 'orders',
          targetId: orderId,
          summary: `Cancelled ${ord.orderNumber}: ${reason}`
        });
      }
    } else {
      Object.assign(ord, evalRes.patch);
      renderActiveTab();
    }
    updateNavCounts();
    showOpsToast(`Order ${ord.orderNumber} updated to ${nextStatus.toUpperCase()}.`);
  });
}

async function handlePaymentDecision(ord, decision, reason, btnEl) {
  const evalRes = evaluatePaymentProofDecision(ord, decision, { actorUid: state.user?.uid || 'preview', reason });
  if (!evalRes.ok) {
    showOpsToast(evalRes.error, true);
    return;
  }
  await withActionLock(`pay_${ord.id}`, btnEl, async () => {
    if (state.liveMode && state.fb?.db) {
      const { doc, updateDoc, serverTimestamp } = state.fb.fs;
      await updateDoc(doc(state.fb.db, 'orders', ord.id), {
        ...evalRes.patch,
        updatedAt: serverTimestamp()
      });
      if (ord.trackingToken) {
        try {
          await updateDoc(doc(state.fb.db, 'publicOrderTracking', ord.trackingToken), {
            paymentStatus: evalRes.patch.paymentStatus,
            updatedAt: serverTimestamp()
          });
        } catch (_) {}
      }
      await writeOpsAuditLog(state.fb, {
        actionType: evalRes.auditAction,
        user: state.user,
        actorRole: state.role,
        targetCollection: 'orders',
        targetId: ord.id,
        summary: evalRes.summary,
        amountPkr: ord.totalPkr
      });
    } else {
      Object.assign(ord, evalRes.patch);
      renderActiveTab();
    }
    updateNavCounts();
    showOpsToast(evalRes.summary);
  });
}

async function handleAssignRider(orderId, riderId) {
  const ord = state.orders.find((x) => x.id === orderId);
  const rider = state.riders.find((r) => r.id === riderId);
  if (!ord || !rider) return;

  const assignmentId = `asg_${ord.id}`;
  const isCod = ord.paymentStatus !== 'paid' && ord.paymentMethod.toLowerCase().includes('cash') && !ord.paymentMethod.toLowerCase().includes('jazz');
  const assignment = {
    id: assignmentId,
    assignmentId,
    orderId: ord.id,
    orderNumber: ord.orderNumber,
    riderId: rider.id,
    riderName: rider.name,
    riderPhone: rider.phone,
    customerName: ord.customerName,
    customerPhone: ord.customerPhone,
    deliveryAddress: ord.deliveryAddress,
    itemsSummary: ord.items.map((i) => `${i.quantity}x ${i.name}`).join(', '),
    paymentMethod: ord.paymentMethod,
    paymentStatus: ord.paymentStatus,
    totalPkr: ord.totalPkr,
    cashDuePkr: isCod ? ord.balancePkr : 0,
    cashCollectedPkr: 0,
    status: 'assigned',
    cashHandoverStatus: 'not_applicable',
    version: 1
  };

  if (state.liveMode && state.fb?.db) {
    const { doc, setDoc, updateDoc, serverTimestamp } = state.fb.fs;
    await Promise.all([
      setDoc(doc(state.fb.db, 'deliveryAssignments', assignmentId), {
        ...assignment,
        assignedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      }),
      updateDoc(doc(state.fb.db, 'orders', ord.id), {
        riderId: rider.id,
        riderName: rider.name,
        riderPhone: rider.phone,
        status: ord.status === 'ready' ? 'dispatched' : ord.status,
        updatedAt: serverTimestamp()
      })
    ]);
  } else {
    ord.riderId = rider.id;
    ord.riderName = rider.name;
    state.assignments = state.assignments.filter((a) => a.id !== assignmentId);
    state.assignments.unshift(normalizeAssignment(assignmentId, assignment));
    renderActiveTab();
  }
  updateNavCounts();
  showOpsToast(`Assigned ${rider.name} to ${ord.orderNumber}.`);
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('.ops-nav-btn[data-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  renderActiveTab();
}

// =========================================================================
// BOOTSTRAP
// =========================================================================

document.querySelectorAll('.ops-nav-btn[data-tab]').forEach((b) => {
  b.addEventListener('click', () => switchTab(b.dataset.tab));
});

$('btnLangToggle').addEventListener('click', () => {
  state.lang = setSavedLanguage(state.lang === 'en' ? 'ur' : 'en');
  $('btnLangToggle').textContent = t('languageLabel', state.lang);
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n, state.lang); });
  renderAuthBanner();
});

$('btnAdminAuth').addEventListener('click', async () => {
  if (state.user) await signOutOps(state.fb);
  else await signInOpsWithGoogle(state.fb);
});

updateNavCounts();
renderActiveTab();

bootOpsFirebase({
  onSessionChange: ({ fb, user, role, isAdmin }) => {
    state.fb = fb;
    state.user = user;
    state.role = role;
    state.isAdmin = isAdmin;
    state.liveMode = Boolean(user && (isAdmin || role === 'counter'));
    renderAuthBanner();
    if (state.liveMode) {
      attachAdminListeners();
    } else {
      clearListeners();
    }
  }
});
