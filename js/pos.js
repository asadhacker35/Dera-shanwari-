/* =========================================================
   DERA SHANWARI — COMBINED COUNTER + WAITER POS APPLICATION
   Single POS with strict role-based interface separation:
   - Counter Mode: Dine-In/Takeaway/Delivery/WhatsApp, billing,
     discounts, table release, cash settlement, KOT & Receipt.
   - Waiter Mode: Fast table ordering & KOT dispatch ONLY
     (table release, bill settlement, and discounts disabled).
   ========================================================= */

import {
  SCHEMA_VERSION,
  escapeHtml,
  toPkrInt,
  formatPkr,
  normalizeMenuItem,
  normalizeTable,
  normalizeOrder,
  computeOrderTotals,
  generateTrackingToken,
  generateIdempotencyKey,
  orderTypeDisplayLabel
} from './shared/schema.js';
import { DurableOfflineQueue } from './shared/offline-queue.js';
import {
  bootOpsFirebase,
  signInOpsWithGoogle,
  signOutOps,
  writeOpsAuditLog,
  buildLocalPreviewState,
  showOpsToast
} from './shared/ops-session.js';
import { openThermalPreviewModal } from './shared/printer.js';
import { showConfirmDialog, withActionLock } from './shared/ui-helpers.js';
import { getSavedLanguage, setSavedLanguage, t } from './shared/i18n.js';

const preview = buildLocalPreviewState();
const urlParams = new URLSearchParams(window.location.search);

const state = {
  fb: null,
  user: null,
  role: 'guest',
  isAdmin: false,
  liveMode: false,
  lang: setSavedLanguage(getSavedLanguage()),
  roleMode: urlParams.get('mode') === 'waiter' ? 'waiter' : 'counter',
  leftView: 'menu',
  searchQuery: '',
  selectedCategory: 'All',
  orderType: 'dine_in',
  selectedTableId: 'table_1',
  discountPkr: 0,
  cart: [],
  settings: preview.settings,
  menuItems: preview.menuItems.map((m) => normalizeMenuItem(m.id, m)),
  tables: preview.tables.map((tb) => normalizeTable(tb.id, tb)),
  orders: preview.orders.map((o) => normalizeOrder(o.id, o)),
  unsubs: []
};

const $ = (id) => document.getElementById(id);

const posOfflineQueue = new DurableOfflineQueue({
  appId: 'swiftpos_terminal',
  executor: async (rec) => {
    if (rec.type === 'CREATE_POS_ORDER' && state.fb?.db) {
      await persistOrderToFirestore(rec.payload.orderDoc, rec.payload.trackingDoc);
    }
  }
});

async function persistOrderToFirestore(orderDoc, trackingDoc) {
  const { doc, setDoc, runTransaction, serverTimestamp } = state.fb.fs;
  const finalOrder = { ...orderDoc, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
  const finalTracking = { ...trackingDoc, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };

  if (orderDoc.orderType === 'dine_in' && orderDoc.tableId) {
    const tblRef = doc(state.fb.db, 'tables', orderDoc.tableId);
    await runTransaction(state.fb.db, async (tx) => {
      const tSnap = await tx.get(tblRef);
      tx.set(doc(state.fb.db, 'orders', orderDoc.id), finalOrder);
      tx.set(doc(state.fb.db, 'publicOrderTracking', trackingDoc.trackingToken), finalTracking);
      if (tSnap.exists()) {
        const cur = tSnap.data() || {};
        tx.update(tblRef, {
          status: 'occupied',
          activeOrderId: orderDoc.id,
          guestCount: orderDoc.guestCount || 2,
          occupiedAt: cur.occupiedAt || serverTimestamp(),
          updatedAt: serverTimestamp(),
          version: (Number(cur.version) || 1) + 1
        });
      }
    });
  } else {
    await Promise.all([
      setDoc(doc(state.fb.db, 'orders', orderDoc.id), finalOrder),
      setDoc(doc(state.fb.db, 'publicOrderTracking', trackingDoc.trackingToken), finalTracking)
    ]);
  }
}

function attachPosListeners() {
  state.unsubs.forEach((u) => { try { u(); } catch (_) {} });
  state.unsubs = [];
  if (!state.fb?.db || !state.fb?.fs) return;

  const { collection, doc, query, limit, onSnapshot } = state.fb.fs;

  state.unsubs.push(onSnapshot(doc(state.fb.db, 'restaurantSettings', 'default'), (snap) => {
    if (snap.exists()) state.settings = { ...state.settings, ...snap.data() };
  }, () => {}));

  state.unsubs.push(onSnapshot(query(collection(state.fb.db, 'menuItems'), limit(200)), (snap) => {
    if (snap.empty) return;
    const rows = [];
    snap.forEach((d) => rows.push(normalizeMenuItem(d.id, d.data() || {})));
    state.menuItems = rows;
    renderLeftPane();
  }, () => {}));

  state.unsubs.push(onSnapshot(query(collection(state.fb.db, 'tables'), limit(60)), (snap) => {
    if (snap.empty) return;
    const rows = [];
    snap.forEach((d) => rows.push(normalizeTable(d.id, d.data() || {})));
    rows.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
    state.tables = rows;
    renderTableSelect();
    if (state.leftView === 'tables') renderLeftPane();
  }, () => {}));

  if (state.liveMode) {
    state.unsubs.push(onSnapshot(query(collection(state.fb.db, 'orders'), limit(100)), (snap) => {
      const rows = [];
      snap.forEach((d) => rows.push(normalizeOrder(d.id, d.data() || {})));
      rows.sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));
      state.orders = rows;
      if (state.leftView === 'open_orders') renderLeftPane();
    }, () => {}));
  }
}

function isCounterAllowed() {
  if (!state.user) return true; // Preview mode allows testing both Counter & Waiter views
  return state.isAdmin || state.role === 'counter';
}

function updateRoleUI() {
  const canCounter = isCounterAllowed();
  if (!canCounter && state.roleMode === 'counter') {
    state.roleMode = 'waiter';
  }
  $('btnModeCounter').classList.toggle('active', state.roleMode === 'counter');
  $('btnModeCounter').disabled = !canCounter;
  $('btnModeWaiter').classList.toggle('active', state.roleMode === 'waiter');

  const isWaiterMode = state.roleMode === 'waiter';
  $('posCounterControls').classList.toggle('hidden', isWaiterMode);
  $('btnPreviewReceipt').classList.toggle('hidden', isWaiterMode);
  $('btnSubmitPosOrder').textContent = isWaiterMode ? 'Send Waiter Order & KOT' : 'Send Order & Print KOT';

  $('posRoleNotice').innerHTML = isWaiterMode
    ? `<strong>Waiter Interface Active</strong> · Floor ordering &amp; KOT dispatch only. Bill settlement and table release are restricted to Counter/Admin.`
    : `<strong>Counter Cashier Interface Active</strong> · Full Dine-In, Takeaway, Delivery, WhatsApp orders, billing, discounts, and table release.${state.liveMode ? ' · <span class="st-text ok">Live Firebase Sync</span>' : ' · <span class="st-text warn">Local Preview (Sign in for live sync)</span>'}`;

  if (isWaiterMode) {
    state.orderType = 'dine_in';
    state.discountPkr = 0;
  }
  updateOrderTypeUI();
  renderCart();
  renderLeftPane();
}

function updateOrderTypeUI() {
  const isWaiterMode = state.roleMode === 'waiter';
  document.querySelectorAll('#posOrderTypeSeg [data-otype]').forEach((b) => {
    b.classList.toggle('active', b.dataset.otype === state.orderType);
    if (isWaiterMode && b.dataset.otype !== 'dine_in') b.disabled = true;
    else b.disabled = false;
  });
  $('posTableRow').classList.toggle('hidden', state.orderType !== 'dine_in');
  $('posCustAddr').classList.toggle('hidden', state.orderType !== 'delivery');
}

function renderTableSelect() {
  const sel = $('posTableSelect');
  sel.innerHTML = state.tables.map((tb) =>
    `<option value="${tb.id}" ${tb.id === state.selectedTableId ? 'selected' : ''}>${escapeHtml(tb.label)} (${escapeHtml(tb.zone)} · ${tb.status.toUpperCase()})</option>`
  ).join('');
}

function renderLeftPane() {
  const mount = $('posLeftMount');
  if (state.leftView === 'menu') {
    const categories = ['All', ...Array.from(new Set(state.menuItems.map((m) => m.categoryName)))];
    const q = state.searchQuery.toLowerCase();
    const visible = state.menuItems.filter((m) => {
      if (state.selectedCategory !== 'All' && m.categoryName !== state.selectedCategory) return false;
      if (q && !m.name.toLowerCase().includes(q) && !m.categoryName.toLowerCase().includes(q)) return false;
      return true;
    });

    mount.innerHTML = `
      <div class="ops-toolbar-row" style="margin-bottom:10px;">
        <input id="posMenuSearch" type="search" class="ops-input" style="max-width:340px;" placeholder="Search dishes (Karahi, Zinger, Naan, Tikka)..." value="${escapeHtml(state.searchQuery)}" />
      </div>
      <div class="ops-inline-actions" style="margin-bottom:10px;">
        ${categories.map((c) => `<button type="button" class="ops-btn sm ${state.selectedCategory === c ? 'primary' : ''}" data-pos-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join('')}
      </div>
      <div class="pos-menu-grid">
        ${visible.map((m) => `
          <div class="pos-dish-card ${m.available ? '' : 'unavailable'}">
            <div>
              <div class="pos-dish-title">${escapeHtml(m.name)}</div>
              <div class="pos-dish-meta">${escapeHtml(m.categoryName)} · ${m.available ? 'In Stock' : 'Sold Out'}</div>
            </div>
            <div class="pos-dish-variants">
              ${m.resolvedVariants.map((v) => `
                <button type="button" class="ops-btn sm" style="flex:1;" ${m.available ? '' : 'disabled'} data-add-item="${m.id}" data-add-var="${v.variantId}">
                  ${m.hasMultipleVariants ? `${escapeHtml(v.name)} · ` : ''}<span class="mono">${escapeHtml(formatPkr(v.pricePkr))}</span>
                </button>
              `).join('')}
            </div>
          </div>
        `).join('') || '<p class="ops-muted">No dishes match your search.</p>'}
      </div>
    `;

    const searchInput = $('posMenuSearch');
    searchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderLeftPane();
      const el = $('posMenuSearch');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
    mount.querySelectorAll('[data-pos-cat]').forEach((b) => {
      b.addEventListener('click', () => { state.selectedCategory = b.dataset.posCat; renderLeftPane(); });
    });
    mount.querySelectorAll('[data-add-item]').forEach((b) => {
      b.addEventListener('click', () => addToCart(b.dataset.addItem, b.dataset.addVar));
    });
    return;
  }

  if (state.leftView === 'tables') {
    const canRelease = state.roleMode === 'counter';
    mount.innerHTML = `
      <div class="ops-floor-grid">
        ${state.tables.map((tb) => `
          <div class="ops-table-tile ${tb.status === 'occupied' ? 'occupied' : ''} ${tb.id === state.selectedTableId ? 'selected' : ''}" data-pick-tbl="${tb.id}">
            <div style="display:flex;justify-content:space-between;">
              <strong>${escapeHtml(tb.label)}</strong>
              <span class="mono ops-muted">${escapeHtml(tb.code)}</span>
            </div>
            <div class="ops-muted">${escapeHtml(tb.zone)} · ${tb.capacity} seats</div>
            <div class="st-text ${tb.status === 'occupied' ? 'warn' : 'ok'}">${escapeHtml(tb.status.toUpperCase())}</div>
            <div class="ops-inline-actions" style="margin-top:6px;">
              <button type="button" class="ops-btn sm primary" data-select-tbl="${tb.id}">Order Here</button>
              ${tb.status === 'occupied' && canRelease ? `<button type="button" class="ops-btn sm" data-pos-release="${tb.id}">Release</button>` : ''}
            </div>
          </div>
        `).join('')}
      </div>
    `;

    mount.querySelectorAll('[data-select-tbl]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        state.selectedTableId = b.dataset.selectTbl;
        state.orderType = 'dine_in';
        renderTableSelect();
        updateOrderTypeUI();
        state.leftView = 'menu';
        document.querySelectorAll('[data-pos-view]').forEach((v) => v.classList.toggle('active', v.dataset.posView === 'menu'));
        renderLeftPane();
        showOpsToast(`Selected ${state.tables.find((x) => x.id === state.selectedTableId)?.label || 'Table'}.`);
      });
    });

    mount.querySelectorAll('[data-pos-release]').forEach((b) => {
      b.addEventListener('click', async (e) => {
        e.stopPropagation();
        const tb = state.tables.find((x) => x.id === b.dataset.posRelease);
        if (!tb) return;
        const dlg = await showConfirmDialog({
          title: `Release ${tb.label}?`,
          message: 'Confirm bill settlement before marking this table available.',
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
            summary: `Counter released ${tb.label}`
          });
        } else {
          tb.status = 'available';
          tb.activeOrderId = '';
          renderLeftPane();
          renderTableSelect();
        }
        showOpsToast(`${tb.label} is now available.`);
      });
    });
    return;
  }

  // Open Orders view
  const openOrders = state.orders.filter((o) => !['completed', 'cancelled'].includes(o.status));
  const isCounter = state.roleMode === 'counter';
  mount.innerHTML = `
    <div class="ops-panel">
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead><tr><th>Order #</th><th>Table / Customer</th><th>Status</th><th>Payment</th><th class="num">Total</th><th>Actions</th></tr></thead>
          <tbody>
            ${openOrders.map((o) => `
              <tr>
                <td class="mono"><strong>${escapeHtml(o.orderNumber)}</strong><div class="ops-muted">${escapeHtml(orderTypeDisplayLabel(o.orderType))}</div></td>
                <td>${escapeHtml(o.tableLabel || o.customerName || 'Walk-in')}</td>
                <td><span class="st-text info">${escapeHtml(o.status.toUpperCase())}</span></td>
                <td><span class="st-text ${o.paymentStatus === 'paid' ? 'ok' : 'warn'}">${escapeHtml(o.paymentStatus.toUpperCase())}</span></td>
                <td class="num"><strong>${escapeHtml(formatPkr(o.totalPkr))}</strong></td>
                <td>
                  <div class="ops-inline-actions">
                    <button type="button" class="ops-btn sm" data-open-print="${o.id}" data-ptype="kot">KOT</button>
                    ${isCounter ? `<button type="button" class="ops-btn sm" data-open-print="${o.id}" data-ptype="receipt">Receipt</button>` : ''}
                    ${isCounter && o.paymentStatus !== 'paid' ? `<button type="button" class="ops-btn sm success" data-settle-ord="${o.id}">Settle &amp; Complete</button>` : ''}
                  </div>
                </td>
              </tr>
            `).join('') || '<tr><td colspan="6" class="ops-muted">No open orders right now.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;

  mount.querySelectorAll('[data-open-print]').forEach((b) => {
    b.addEventListener('click', () => {
      const ord = state.orders.find((x) => x.id === b.dataset.openPrint);
      if (ord) openThermalPreviewModal({ order: ord, jobType: b.dataset.ptype, restaurant: state.settings });
    });
  });

  mount.querySelectorAll('[data-settle-ord]').forEach((b) => {
    b.addEventListener('click', async () => {
      const ord = state.orders.find((x) => x.id === b.dataset.settleOrd);
      if (!ord) return;
      const dlg = await showConfirmDialog({
        title: `Settle ${ord.orderNumber}?`,
        message: `Collect ${formatPkr(ord.balancePkr)} and mark order Completed.`,
        confirmLabel: 'Mark Paid & Complete'
      });
      if (!dlg.confirmed) return;
      if (state.liveMode && state.fb?.db) {
        await state.fb.fs.updateDoc(state.fb.fs.doc(state.fb.db, 'orders', ord.id), {
          status: 'completed',
          paymentStatus: 'paid',
          paidPkr: ord.totalPkr,
          balancePkr: 0,
          updatedAt: state.fb.fs.serverTimestamp(),
          version: ord.version + 1
        });
        await writeOpsAuditLog(state.fb, {
          actionType: 'PAYMENT_RECORDED',
          user: state.user,
          actorRole: state.role,
          targetCollection: 'orders',
          targetId: ord.id,
          summary: `Counter settled ${ord.orderNumber} (${formatPkr(ord.totalPkr)})`,
          amountPkr: ord.totalPkr
        });
      } else {
        ord.status = 'completed';
        ord.paymentStatus = 'paid';
        ord.paidPkr = ord.totalPkr;
        ord.balancePkr = 0;
        renderLeftPane();
      }
      showOpsToast(`Settled ${ord.orderNumber}.`);
    });
  });
}

function addToCart(itemId, variantId) {
  const item = state.menuItems.find((m) => m.id === itemId);
  if (!item || !item.available) return;
  const variant = item.resolvedVariants.find((v) => v.variantId === variantId) || item.resolvedVariants[0];
  const key = `${item.id}__${variant.variantId}`;
  const existing = state.cart.find((c) => c.key === key);
  if (existing) {
    existing.quantity += 1;
  } else {
    state.cart.push({
      key,
      itemId: item.id,
      name: item.name,
      variantId: variant.variantId,
      variantName: item.hasMultipleVariants ? variant.name : '',
      unitPricePkr: variant.pricePkr,
      quantity: 1,
      notes: ''
    });
  }
  renderCart();
}

function computeCurrentSummary() {
  const catalogMap = new Map(state.menuItems.map((m) => [m.id, m]));
  const deliveryFeePkr = state.orderType === 'delivery' ? toPkrInt(state.settings.defaultDeliveryFeePkr) : 0;
  return computeOrderTotals({
    items: state.cart,
    deliveryFeePkr,
    discountPkr: state.roleMode === 'counter' ? state.discountPkr : 0,
    taxPercent: Number(state.settings.taxPercent) || 0,
    catalogMap
  });
}

function renderCart() {
  const wrap = $('posCartItems');
  const totalsEl = $('posCartTotals');

  if (!state.cart.length) {
    wrap.innerHTML = `<p class="ops-muted" style="padding:20px 0;text-align:center;">Tap dishes from the menu to build an order.</p>`;
  } else {
    wrap.innerHTML = state.cart.map((c) => `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--ops-border);">
        <div style="min-width:0;">
          <div style="font-weight:700;font-size:13.5px;">${escapeHtml(c.name)} ${c.variantName ? `<span class="ops-muted">(${escapeHtml(c.variantName)})</span>` : ''}</div>
          <div class="ops-muted mono">${escapeHtml(formatPkr(c.unitPricePkr))} × ${c.quantity}</div>
        </div>
        <div class="ops-inline-actions" style="flex-shrink:0;">
          <button type="button" class="ops-btn sm" data-cart-dec="${escapeHtml(c.key)}" aria-label="Decrease ${escapeHtml(c.name)}">−</button>
          <span class="mono" style="min-width:20px;text-align:center;font-weight:700;">${c.quantity}</span>
          <button type="button" class="ops-btn sm" data-cart-inc="${escapeHtml(c.key)}" aria-label="Increase ${escapeHtml(c.name)}">+</button>
        </div>
      </div>
    `).join('');

    wrap.querySelectorAll('[data-cart-dec]').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = state.cart.findIndex((x) => x.key === b.dataset.cartDec);
        if (idx >= 0) {
          state.cart[idx].quantity -= 1;
          if (state.cart[idx].quantity <= 0) state.cart.splice(idx, 1);
          renderCart();
        }
      });
    });
    wrap.querySelectorAll('[data-cart-inc]').forEach((b) => {
      b.addEventListener('click', () => {
        const it = state.cart.find((x) => x.key === b.dataset.cartInc);
        if (it) { it.quantity += 1; renderCart(); }
      });
    });
  }

  const sum = computeCurrentSummary();
  totalsEl.innerHTML = `
    <div style="display:flex;justify-content:space-between;"><span class="ops-muted">Subtotal</span><span class="mono">${escapeHtml(formatPkr(sum.subtotalPkr))}</span></div>
    ${sum.deliveryFeePkr ? `<div style="display:flex;justify-content:space-between;"><span class="ops-muted">Delivery Fee</span><span class="mono">${escapeHtml(formatPkr(sum.deliveryFeePkr))}</span></div>` : ''}
    ${state.roleMode === 'counter' ? `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <label for="posDiscountInput" class="ops-muted">Discount (PKR)</label>
        <input id="posDiscountInput" type="number" min="0" class="ops-input mono" style="width:100px;min-height:32px;text-align:right;" value="${state.discountPkr}" />
      </div>
    ` : ''}
    <div style="display:flex;justify-content:space-between;font-size:17px;font-weight:800;padding-top:6px;border-top:1px solid var(--ops-border);">
      <span>Grand Total</span>
      <span class="mono">${escapeHtml(formatPkr(sum.totalPkr))}</span>
    </div>
  `;

  const discEl = $('posDiscountInput');
  if (discEl) {
    discEl.addEventListener('change', (e) => {
      state.discountPkr = toPkrInt(e.target.value);
      renderCart();
    });
  }
}

function buildDraftOrder() {
  const sum = computeCurrentSummary();
  const isWaiter = state.roleMode === 'waiter';
  const tbl = state.orderType === 'dine_in' ? state.tables.find((x) => x.id === state.selectedTableId) : null;
  const trackingToken = generateTrackingToken();
  const orderId = `ord_pos_${Date.now()}_${trackingToken.slice(0, 6)}`;
  const prefix = isWaiter ? 'WTR' : 'POS';
  const orderNumber = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
  const paymentMethod = isWaiter ? 'Cash' : ($('posPayMethod').value || 'Cash');
  const channel = isWaiter ? 'waiter_app' : ($('posSourceSelect').value || 'counter_pos');
  const isDigital = paymentMethod === 'JazzCash' || paymentMethod === 'EasyPaisa';

  return {
    orderDoc: {
      id: orderId,
      orderNumber,
      channel,
      orderType: state.orderType,
      status: 'new',
      paymentStatus: 'unpaid',
      paymentMethod,
      paymentVerificationStatus: isDigital ? 'pending_review' : 'not_required',
      cashHandoverStatus: 'not_applicable',
      tableId: tbl ? tbl.id : '',
      tableLabel: tbl ? tbl.label : '',
      guestCount: 2,
      customerName: $('posCustName').value.trim() || (tbl ? `Guest (${tbl.code})` : 'Walk-in'),
      customerPhone: $('posCustPhone').value.trim(),
      deliveryAddress: state.orderType === 'delivery' ? $('posCustAddr').value.trim() : '',
      items: sum.items,
      subtotalPkr: sum.subtotalPkr,
      deliveryFeePkr: sum.deliveryFeePkr,
      discountPkr: sum.discountPkr,
      taxPkr: sum.taxPkr,
      totalPkr: sum.totalPkr,
      paidPkr: 0,
      balancePkr: sum.totalPkr,
      note: $('posOrderNote').value.trim(),
      trackingToken,
      idempotencyKey: generateIdempotencyKey('pos_ord'),
      createdByUid: state.user?.uid || 'local_staff',
      createdByRole: state.roleMode,
      version: 1,
      schemaVersion: SCHEMA_VERSION,
      createdAt: new Date().toISOString()
    },
    trackingDoc: {
      trackingToken,
      orderId,
      orderNumber,
      orderType: state.orderType,
      status: 'new',
      paymentStatus: 'unpaid',
      totalPkr: sum.totalPkr,
      items: sum.items.map((i) => ({ name: i.name, variantName: i.variantName, quantity: i.quantity }))
    }
  };
}

async function handleSubmitOrder(btnEl) {
  if (!state.cart.length) {
    showOpsToast('Add at least one dish before sending an order.', true);
    return;
  }
  if (state.orderType === 'delivery' && !$('posCustAddr').value.trim()) {
    showOpsToast('Please enter a delivery address.', true);
    $('posCustAddr').focus();
    return;
  }

  await withActionLock('submit_pos_order', btnEl, async () => {
    const { orderDoc, trackingDoc } = buildDraftOrder();
    if (state.liveMode && state.fb?.db) {
      try {
        await persistOrderToFirestore(orderDoc, trackingDoc);
        showOpsToast(`Order ${orderDoc.orderNumber} sent live to Kitchen & Admin.`);
      } catch (err) {
        await posOfflineQueue.enqueue({
          idempotencyKey: orderDoc.idempotencyKey,
          type: 'CREATE_POS_ORDER',
          entityId: orderDoc.id,
          payload: { orderDoc, trackingDoc }
        });
        showOpsToast(`Offline/sync queued safely (${orderDoc.orderNumber}) — will sync automatically.`);
      }
    } else {
      state.orders.unshift(normalizeOrder(orderDoc.id, orderDoc));
      if (orderDoc.tableId) {
        const tb = state.tables.find((x) => x.id === orderDoc.tableId);
        if (tb) { tb.status = 'occupied'; tb.activeOrderId = orderDoc.id; }
        renderTableSelect();
      }
      showOpsToast(`Order ${orderDoc.orderNumber} created in local preview.`);
    }

    openThermalPreviewModal({ order: orderDoc, jobType: 'kot', initialWidth: '80mm', restaurant: state.settings });
    state.cart = [];
    state.discountPkr = 0;
    $('posCustName').value = '';
    $('posCustPhone').value = '';
    $('posCustAddr').value = '';
    $('posOrderNote').value = '';
    renderCart();
  });
}

// =========================================================================
// EVENTS & BOOTSTRAP
// =========================================================================

document.querySelectorAll('[data-role-mode]').forEach((b) => {
  b.addEventListener('click', () => { state.roleMode = b.dataset.roleMode; updateRoleUI(); });
});
document.querySelectorAll('[data-pos-view]').forEach((b) => {
  b.addEventListener('click', () => {
    state.leftView = b.dataset.posView;
    document.querySelectorAll('[data-pos-view]').forEach((x) => x.classList.toggle('active', x.dataset.posView === state.leftView));
    renderLeftPane();
  });
});
document.querySelectorAll('#posOrderTypeSeg [data-otype]').forEach((b) => {
  b.addEventListener('click', () => {
    state.orderType = b.dataset.otype;
    updateOrderTypeUI();
    renderCart();
  });
});
$('posTableSelect').addEventListener('change', (e) => { state.selectedTableId = e.target.value; });
$('btnClearCart').addEventListener('click', () => { state.cart = []; state.discountPkr = 0; renderCart(); });
$('btnSubmitPosOrder').addEventListener('click', () => handleSubmitOrder($('btnSubmitPosOrder')));
$('btnPreviewKot').addEventListener('click', () => {
  if (!state.cart.length) { showOpsToast('Add dishes to preview KOT.', true); return; }
  openThermalPreviewModal({ order: buildDraftOrder().orderDoc, jobType: 'kot', initialWidth: '80mm', restaurant: state.settings });
});
$('btnPreviewReceipt').addEventListener('click', () => {
  if (!state.cart.length) { showOpsToast('Add dishes to preview Receipt.', true); return; }
  openThermalPreviewModal({ order: buildDraftOrder().orderDoc, jobType: 'receipt', initialWidth: '80mm', restaurant: state.settings });
});
$('btnPosLang').addEventListener('click', () => {
  state.lang = setSavedLanguage(state.lang === 'en' ? 'ur' : 'en');
  $('btnPosLang').textContent = t('languageLabel', state.lang);
});
$('btnPosAuth').addEventListener('click', async () => {
  if (state.user) await signOutOps(state.fb);
  else await signInOpsWithGoogle(state.fb);
});

window.addEventListener('online', () => posOfflineQueue.flush().catch(() => {}));

renderTableSelect();
updateRoleUI();

bootOpsFirebase({
  onSessionChange: ({ fb, user, role, isAdmin }) => {
    state.fb = fb;
    state.user = user;
    state.role = role;
    state.isAdmin = isAdmin;
    state.liveMode = Boolean(user && (isAdmin || role === 'counter' || role === 'waiter'));
    $('btnPosAuth').textContent = user ? t('signOut', state.lang) : t('signInGoogle', state.lang);
    $('btnPosAuth').classList.toggle('primary', !user);
    updateRoleUI();
    attachPosListeners();
  }
});
