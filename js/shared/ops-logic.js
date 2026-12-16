/* =========================================================
   DERA SHANWARI — PURE OPERATIONAL BUSINESS LOGIC MODULE
   Decoupled, deterministic functions unit-tested with node:test:
   - Payment proof verification & duplicate-approval prevention
   - Rider COD handover & duplicate-settlement prevention
   - Kitchen station routing & elapsed timer SLA states
   - Inventory stock deduction & wastage accounting
   - 58mm & 80mm thermal receipt/KOT formatting
   - Default ecosystem seed datasets (Fast Food, Tandoor, BBQ, Karahi, Pakistani)
   ========================================================= */

import {
  toPkrInt,
  toSignedPkrInt,
  formatPkr,
  normalizeOrder,
  normalizeAssignment,
  canTransitionOrder,
  canTransitionAssignment,
  orderTypeDisplayLabel
} from './schema.js';

export const KITCHEN_STATIONS = Object.freeze([
  { id: 'all', labelEn: 'All Stations', labelUr: 'تمام اسٹیشن' },
  { id: 'karahi_pakistani', labelEn: 'Karahi & Pakistani', labelUr: 'کڑاہی اور پاکستانی' },
  { id: 'bbq_grill', labelEn: 'Bar B Q & Grill', labelUr: 'باربی کیو' },
  { id: 'fast_food', labelEn: 'Fast Food', labelUr: 'فاسٹ فوڈ' },
  { id: 'tandoor', labelEn: 'Tandoor & Bread', labelUr: 'تندور' }
]);

/**
 * Maps a category name or item station to a canonical kitchen station ID.
 */
export function resolveKitchenStation(categoryOrStation = '') {
  const s = String(categoryOrStation || '').toLowerCase();
  if (s.includes('tandoor') || s.includes('naan') || s.includes('roti')) return 'tandoor';
  if (s.includes('bar b q') || s.includes('bbq') || s.includes('tikka') || s.includes('kabab') || s.includes('grill')) return 'bbq_grill';
  if (s.includes('fast food') || s.includes('pizza') || s.includes('burger') || s.includes('shawarma') || s.includes('fries') || s.includes('broast')) return 'fast_food';
  return 'karahi_pakistani';
}

/**
 * Evaluates a manual JazzCash / Easypaisa payment proof decision.
 * Prevents duplicate approvals/rejections on already-decided orders.
 */
export function evaluatePaymentProofDecision(orderRaw, decision, { actorUid = '', reason = '' } = {}) {
  const order = normalizeOrder(orderRaw?.id, orderRaw);
  const currentState = order.paymentVerificationStatus;

  if (currentState === 'verified') {
    return { ok: false, error: 'Payment proof has already been approved (duplicate approval prevented).' };
  }
  if (currentState === 'rejected' && decision === 'reject') {
    return { ok: false, error: 'Payment proof is already rejected.' };
  }
  if (order.status === 'cancelled') {
    return { ok: false, error: 'Cannot verify payment on a cancelled order.' };
  }
  if (decision !== 'approve' && decision !== 'reject') {
    return { ok: false, error: 'Invalid decision; expected approve or reject.' };
  }
  if (decision === 'reject' && String(reason || '').trim().length < 3) {
    return { ok: false, error: 'A rejection reason (min 3 characters) is required for audit logging.' };
  }

  if (decision === 'approve') {
    return {
      ok: true,
      patch: {
        paymentVerificationStatus: 'verified',
        paymentStatus: 'paid',
        paidPkr: order.totalPkr,
        balancePkr: 0,
        updatedByUid: actorUid,
        version: order.version + 1
      },
      auditAction: 'PAYMENT_VERIFIED',
      summary: `Verified ${order.paymentMethod} payment (TRX: ${order.transactionId || 'N/A'}) for ${order.orderNumber} (${formatPkr(order.totalPkr)})`
    };
  }

  return {
    ok: true,
    patch: {
      paymentVerificationStatus: 'rejected',
      paymentStatus: 'unpaid',
      paidPkr: 0,
      balancePkr: order.totalPkr,
      updatedByUid: actorUid,
      version: order.version + 1
    },
    auditAction: 'PAYMENT_REJECTED',
    summary: `Rejected ${order.paymentMethod} payment proof for ${order.orderNumber}: ${String(reason).trim()}`
  };
}

/**
 * Evaluates Counter/Admin reconciliation of a Rider COD settlement.
 * Prevents duplicate settlement records and calculates exact integer PKR discrepancy.
 */
export function evaluateCodSettlement(assignmentRaw, receivedPkrInput, { actorUid = '', note = '' } = {}) {
  const a = normalizeAssignment(assignmentRaw?.id || assignmentRaw?.assignmentId, assignmentRaw);

  if (a.cashHandoverStatus === 'received_by_counter') {
    return { ok: false, error: 'COD cash has already been settled by counter (duplicate settlement prevented).' };
  }
  if (a.cashHandoverStatus === 'not_applicable' || a.cashDuePkr === 0) {
    return { ok: false, error: 'This delivery assignment has no COD cash due.' };
  }
  if (a.status !== 'delivered') {
    return { ok: false, error: 'Cannot settle COD cash before the delivery is marked delivered.' };
  }

  const receivedPkr = toPkrInt(receivedPkrInput);
  const expectedPkr = a.cashCollectedPkr > 0 ? a.cashCollectedPkr : a.cashDuePkr;
  const discrepancyPkr = toSignedPkrInt(receivedPkr - expectedPkr);
  const hasDiscrepancy = discrepancyPkr !== 0;

  if (hasDiscrepancy && String(note || '').trim().length < 3) {
    return { ok: false, error: 'Discrepancy detected — please enter a note (min 3 characters) explaining the cash difference.' };
  }

  const nextStatus = hasDiscrepancy ? 'discrepancy' : 'received_by_counter';
  return {
    ok: true,
    expectedPkr,
    receivedPkr,
    discrepancyPkr,
    patch: {
      cashHandoverStatus: nextStatus,
      counterReceivedPkr: receivedPkr,
      counterReceivedByUid: actorUid,
      discrepancyPkr,
      notes: note ? String(note).trim() : a.notes,
      version: a.version + 1
    },
    orderPatch: {
      cashHandoverStatus: nextStatus,
      paymentStatus: receivedPkr >= a.cashDuePkr ? 'paid' : (receivedPkr > 0 ? 'partial' : 'unpaid'),
      paidPkr: Math.min(a.cashDuePkr, receivedPkr),
      balancePkr: Math.max(0, a.cashDuePkr - receivedPkr)
    },
    auditAction: hasDiscrepancy ? 'COD_DISCREPANCY' : 'COD_VERIFIED',
    summary: hasDiscrepancy
      ? `COD discrepancy on ${a.orderNumber} (${a.riderName}): expected ${formatPkr(expectedPkr)}, received ${formatPkr(receivedPkr)} (diff ${discrepancyPkr} PKR) — ${String(note).trim()}`
      : `Settled COD ${formatPkr(receivedPkr)} from ${a.riderName} for ${a.orderNumber}`
  };
}

/**
 * Evaluates a KDS or POS order status transition with strict transition guards.
 */
export function evaluateOrderStatusTransition(orderRaw, nextStatus, { actorUid = '', reason = '' } = {}) {
  const order = normalizeOrder(orderRaw?.id, orderRaw);
  if (!canTransitionOrder(order.status, nextStatus)) {
    return { ok: false, error: `Invalid order transition from '${order.status}' to '${nextStatus}'.` };
  }
  if (nextStatus === 'cancelled' && String(reason || '').trim().length < 3) {
    return { ok: false, error: 'Cancellation reason (min 3 characters) is required for audit log.' };
  }

  const patch = {
    status: nextStatus,
    updatedByUid: actorUid,
    version: order.version + 1
  };
  if (nextStatus === 'cancelled' && reason) {
    patch.note = order.note ? `${order.note} | Cancelled: ${reason.trim()}` : `Cancelled: ${reason.trim()}`;
  }
  return { ok: true, patch };
}

/**
 * Evaluates a Rider delivery assignment status transition.
 */
export function evaluateAssignmentTransition(assignmentRaw, nextStatus, { cashCollectedPkr = null, failureReason = '' } = {}) {
  const a = normalizeAssignment(assignmentRaw?.id || assignmentRaw?.assignmentId, assignmentRaw);
  if (!canTransitionAssignment(a.status, nextStatus)) {
    return { ok: false, error: `Invalid delivery transition from '${a.status}' to '${nextStatus}'.` };
  }
  if (nextStatus === 'failed' && String(failureReason || '').trim().length < 3) {
    return { ok: false, error: 'Please enter a delivery failure reason (min 3 characters).' };
  }

  const patch = {
    status: nextStatus,
    version: a.version + 1
  };

  if (nextStatus === 'delivered') {
    const collected = cashCollectedPkr !== null && cashCollectedPkr !== undefined
      ? toPkrInt(cashCollectedPkr)
      : a.cashDuePkr;
    patch.cashCollectedPkr = collected;
    patch.paymentCollected = collected > 0 || a.cashDuePkr === 0;
    if (a.cashDuePkr > 0 && collected > 0) {
      patch.cashHandoverStatus = 'with_rider';
    }
  } else if (nextStatus === 'failed') {
    patch.failureReason = String(failureReason).trim();
  }

  return { ok: true, patch };
}

/**
 * Applies inventory adjustment (restock, usage, or wastage) without negative stock.
 */
export function applyInventoryAdjustment(item, { type = 'restock', qty = 0 } = {}) {
  const delta = Math.max(0, Number(qty) || 0);
  const currentStock = Math.max(0, Number(item?.stockQty) || 0);
  const currentWastage = Math.max(0, Number(item?.wastageQty) || 0);

  if (delta <= 0) {
    return { ok: false, error: 'Quantity must be greater than zero.' };
  }

  if (type === 'restock') {
    return {
      ok: true,
      nextStockQty: Number((currentStock + delta).toFixed(2)),
      nextWastageQty: currentWastage
    };
  }

  if (type === 'wastage') {
    if (delta > currentStock) {
      return { ok: false, error: `Wastage (${delta}) cannot exceed current stock (${currentStock}).` };
    }
    return {
      ok: true,
      nextStockQty: Number((currentStock - delta).toFixed(2)),
      nextWastageQty: Number((currentWastage + delta).toFixed(2))
    };
  }

  if (type === 'usage') {
    return {
      ok: true,
      nextStockQty: Number(Math.max(0, currentStock - delta).toFixed(2)),
      nextWastageQty: currentWastage
    };
  }

  return { ok: false, error: 'Invalid adjustment type.' };
}

/**
 * Computes KDS ticket elapsed minutes and SLA urgency tier.
 */
export function computeKdsTimerState(createdAtIso, nowMs = Date.now()) {
  const parsed = Date.parse(createdAtIso || '');
  const elapsedMin = Number.isFinite(parsed)
    ? Math.max(0, Math.floor((nowMs - parsed) / 60000))
    : 0;

  if (elapsedMin >= 20) return { elapsedMin, tier: 'urgent', label: 'OVERDUE' };
  if (elapsedMin >= 10) return { elapsedMin, tier: 'warning', label: 'ATTENTION' };
  return { elapsedMin, tier: 'normal', label: 'ON TIME' };
}

/**
 * Formats a clean fixed-width thermal receipt or KOT string for 58mm (32 cols) or 80mm (48 cols).
 */
export function formatThermalTicket(orderRaw, { type = 'receipt', width = '80mm', restaurant = {} } = {}) {
  const order = normalizeOrder(orderRaw?.id, orderRaw);
  const cols = width === '58mm' ? 32 : 48;
  const line = '-'.repeat(cols);
  const eq = '='.repeat(cols);

  const center = (txt) => {
    const s = String(txt || '').slice(0, cols);
    const pad = Math.max(0, Math.floor((cols - s.length) / 2));
    return ' '.repeat(pad) + s;
  };

  const row = (left, right) => {
    const r = String(right || '');
    const maxL = Math.max(1, cols - r.length - 1);
    const l = String(left || '').slice(0, maxL);
    const spaces = Math.max(1, cols - l.length - r.length);
    return l + ' '.repeat(spaces) + r;
  };

  const out = [];
  const name = restaurant.name || 'DERA SHANWARI RESTAURANT';
  const phone = restaurant.phone || '0343-0100786';

  if (type === 'kot') {
    out.push(eq);
    out.push(center('*** KITCHEN ORDER TICKET ***'));
    out.push(center(name.toUpperCase()));
    out.push(eq);
    out.push(row(`Order: ${order.orderNumber}`, orderTypeDisplayLabel(order.orderType).toUpperCase()));
    if (order.tableLabel) out.push(row('Table:', `${order.tableLabel} (${order.guestCount}G)`));
    out.push(row('Source:', order.channel.replace('_', ' ').toUpperCase()));
    out.push(row('Time:', order.timeStr || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })));
    out.push(line);
    out.push(row('QTY  ITEM', 'STATION'));
    out.push(line);
    for (const it of order.items) {
      const label = `${it.quantity}x ${it.name}${it.variantName ? ` (${it.variantName})` : ''}`;
      out.push(row(label, 'PREP'));
      if (it.notes) out.push(`   * Note: ${it.notes}`.slice(0, cols));
    }
    if (order.note) {
      out.push(line);
      out.push(`ORDER NOTE: ${order.note}`.slice(0, cols));
    }
    out.push(eq);
    return out.join('\n');
  }

  out.push(eq);
  out.push(center(name.toUpperCase()));
  out.push(center('Seeray, Mandi Bahauddin, Pakistan'));
  out.push(center(`Tel: ${phone}`));
  out.push(eq);
  out.push(row(`Bill #: ${order.orderNumber}`, orderTypeDisplayLabel(order.orderType)));
  if (order.tableLabel) out.push(row('Table:', order.tableLabel));
  out.push(row('Customer:', order.customerName || 'Walk-in'));
  if (order.customerPhone) out.push(row('Phone:', order.customerPhone));
  if (order.deliveryAddress) out.push(`Addr: ${order.deliveryAddress}`.slice(0, cols));
  out.push(row('Date:', new Date(order.createdAt || Date.now()).toLocaleString('en-PK')));
  out.push(line);
  out.push(row('ITEM (QTY)', 'PKR'));
  out.push(line);
  for (const it of order.items) {
    const title = `${it.name}${it.variantName ? ` (${it.variantName})` : ''} x${it.quantity}`;
    out.push(row(title, toPkrInt(it.lineTotalPkr).toLocaleString('en-PK')));
  }
  out.push(line);
  out.push(row('Subtotal:', formatPkr(order.subtotalPkr)));
  if (order.discountPkr > 0) out.push(row('Discount:', `-${formatPkr(order.discountPkr)}`));
  if (order.deliveryFeePkr > 0) out.push(row('Delivery:', formatPkr(order.deliveryFeePkr)));
  if (order.taxPkr > 0) out.push(row('Tax:', formatPkr(order.taxPkr)));
  out.push(eq);
  out.push(row('GRAND TOTAL:', formatPkr(order.totalPkr)));
  out.push(row('Payment:', `${order.paymentMethod} (${order.paymentStatus.toUpperCase()})`));
  if (order.paidPkr > 0) out.push(row('Paid:', formatPkr(order.paidPkr)));
  if (order.balancePkr > 0) out.push(row('Balance Due:', formatPkr(order.balancePkr)));
  out.push(line);
  out.push(center('Thank you for dining with Dera Shanwari!'));
  out.push(eq);
  return out.join('\n');
}

/**
 * Initial restaurant seed dataset for first-run Admin bootstrap.
 */
export function buildInitialSeedData() {
  const settings = {
    name: 'Dera Shanwari Restaurant',
    phone: '0343-0100786',
    phoneDial: '03430100786',
    whatsappIntl: '923430100786',
    defaultDeliveryFeePkr: 150,
    taxPercent: 0,
    easypaisaNumber: '0343-0100786',
    easypaisaTitle: 'Dera Shanwari Restaurant',
    jazzcashNumber: '0343-0100786',
    jazzcashTitle: 'Dera Shanwari Restaurant'
  };

  const tables = [
    { id: 'table_1', code: 'T1', label: 'Table 1', zone: 'Main Hall', capacity: 4, status: 'available', isActive: true, guestCount: 0, activeOrderId: '', version: 1 },
    { id: 'table_2', code: 'T2', label: 'Table 2', zone: 'Main Hall', capacity: 4, status: 'available', isActive: true, guestCount: 0, activeOrderId: '', version: 1 },
    { id: 'table_3', code: 'T3', label: 'Table 3', zone: 'Main Hall', capacity: 6, status: 'available', isActive: true, guestCount: 0, activeOrderId: '', version: 1 },
    { id: 'table_4', code: 'T4', label: 'Table 4', zone: 'Main Hall', capacity: 6, status: 'available', isActive: true, guestCount: 0, activeOrderId: '', version: 1 },
    { id: 'table_5', code: 'T5', label: 'Table 5', zone: 'Family Hall', capacity: 8, status: 'available', isActive: true, guestCount: 0, activeOrderId: '', version: 1 },
    { id: 'table_6', code: 'T6', label: 'Table 6', zone: 'Family Hall', capacity: 8, status: 'available', isActive: true, guestCount: 0, activeOrderId: '', version: 1 },
    { id: 'table_7', code: 'T7', label: 'Table 7', zone: '2nd Floor', capacity: 4, status: 'available', isActive: true, guestCount: 0, activeOrderId: '', version: 1 },
    { id: 'table_8', code: 'T8', label: 'Table 8', zone: '2nd Floor', capacity: 4, status: 'available', isActive: true, guestCount: 0, activeOrderId: '', version: 1 }
  ];

  const menuItems = [
    { id: 'item_chk_karahi', name: 'Shanwari Special Chicken Karahi', categoryName: 'Pakistani Food', pricePkr: 2650, available: true, onlineVisible: true, kitchenStation: 'karahi_pakistani', description: 'Fresh tomato, black pepper & green chili Peshawari wok karahi.', variants: [{ variantId: 'var_full', name: 'Full (1kg)', pricePkr: 2650, isDefault: true }, { variantId: 'var_half', name: 'Half (0.5kg)', pricePkr: 1450 }] },
    { id: 'item_mutton_karahi', name: 'Mutton Peshawari Karahi', categoryName: 'Pakistani Food', pricePkr: 4300, available: true, onlineVisible: true, kitchenStation: 'karahi_pakistani', description: 'Tender mutton slow-cooked in pure ghee & fresh tomatoes.', variants: [{ variantId: 'var_full', name: 'Full (1kg)', pricePkr: 4300, isDefault: true }, { variantId: 'var_half', name: 'Half (0.5kg)', pricePkr: 2250 }] },
    { id: 'item_chicken_handi', name: 'Chicken Makhni Handi', categoryName: 'Pakistani Food', pricePkr: 2100, available: true, onlineVisible: true, kitchenStation: 'karahi_pakistani', description: 'Boneless creamy butter handi.', variants: [{ variantId: 'var_full', name: 'Full', pricePkr: 2100, isDefault: true }, { variantId: 'var_half', name: 'Half', pricePkr: 1150 }] },
    { id: 'item_bbq_tikka', name: 'Chicken Tikka Chest Piece', categoryName: 'Bar B Q', pricePkr: 450, available: true, onlineVisible: true, kitchenStation: 'bbq_grill', description: 'Charcoal-grilled smoky tikka chest piece.' },
    { id: 'item_bbq_malai', name: 'Chicken Malai Boti (Seekh)', categoryName: 'Bar B Q', pricePkr: 240, available: true, onlineVisible: true, kitchenStation: 'bbq_grill', description: 'Cream-marinated boneless malai boti.' },
    { id: 'item_bbq_kabab', name: 'Beef Seekh Kabab (Plate)', categoryName: 'Bar B Q', pricePkr: 900, available: true, onlineVisible: true, kitchenStation: 'bbq_grill', description: 'Spiced minced beef seekh kabab grilled over coal.' },
    { id: 'item_ff_zinger', name: 'Crispy Zinger Burger', categoryName: 'Fast Food', pricePkr: 480, available: true, onlineVisible: true, kitchenStation: 'fast_food', description: 'Golden crispy thigh fillet with house garlic mayo & fries.' },
    { id: 'item_ff_pizza', name: 'Dera Special Fajita Pizza', categoryName: 'Fast Food', pricePkr: 1450, available: true, onlineVisible: true, kitchenStation: 'fast_food', description: 'Loaded smoked chicken, olives, jalapenos & mozzarella.', variants: [{ variantId: 'var_sm', name: 'Small', pricePkr: 650 }, { variantId: 'var_md', name: 'Medium', pricePkr: 1050 }, { variantId: 'var_lg', name: 'Large', pricePkr: 1450, isDefault: true }] },
    { id: 'item_ff_shawarma', name: 'Special Chicken Cheese Shawarma', categoryName: 'Fast Food', pricePkr: 350, available: true, onlineVisible: true, kitchenStation: 'fast_food', description: 'Toasted pita with garlic sauce & melted cheddar.' },
    { id: 'item_tandoor_roghni', name: 'Roghni Naan', categoryName: 'Tandoor', pricePkr: 70, available: true, onlineVisible: true, kitchenStation: 'tandoor', description: 'Fresh clay-oven buttered sesame naan.' },
    { id: 'item_tandoor_garlic', name: 'Garlic Butter Naan', categoryName: 'Tandoor', pricePkr: 90, available: true, onlineVisible: true, kitchenStation: 'tandoor', description: 'Hot tandoori naan brushed with roasted garlic butter.' },
    { id: 'item_tandoor_roti', name: 'Sada Tandoori Roti', categoryName: 'Tandoor', pricePkr: 30, available: true, onlineVisible: true, kitchenStation: 'tandoor', description: 'Whole wheat fresh tandoori roti.' }
  ];

  const inventory = [
    { id: 'inv_chicken', name: 'Fresh Chicken (Karahi Cut)', category: 'Meat & Poultry', unit: 'kg', stockQty: 45, minThreshold: 15, unitCostPkr: 680, wastageQty: 0 },
    { id: 'inv_mutton', name: 'Fresh Mutton', category: 'Meat & Poultry', unit: 'kg', stockQty: 22, minThreshold: 10, unitCostPkr: 1950, wastageQty: 0 },
    { id: 'inv_flour', name: 'Fine Tandoor Flour (Maida)', category: 'Tandoor', unit: 'kg', stockQty: 60, minThreshold: 20, unitCostPkr: 140, wastageQty: 0 },
    { id: 'inv_oil', name: 'Cooking Oil / Ghee', category: 'Kitchen Staples', unit: 'L', stockQty: 32, minThreshold: 12, unitCostPkr: 540, wastageQty: 0 },
    { id: 'inv_tomato', name: 'Fresh Tomatoes', category: 'Vegetables', unit: 'kg', stockQty: 18, minThreshold: 10, unitCostPkr: 180, wastageQty: 0 },
    { id: 'inv_cheese', name: 'Mozzarella Pizza Cheese', category: 'Fast Food', unit: 'kg', stockQty: 8, minThreshold: 5, unitCostPkr: 1650, wastageQty: 0 }
  ];

  return { settings, tables, menuItems, inventory };
}
