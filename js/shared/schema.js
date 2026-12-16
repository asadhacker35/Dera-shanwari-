/* =========================================================
   DERA SHANWARI — CANONICAL SHARED DATA CONTRACT & ADAPTERS
   Money Convention: Integer PKR (whole rupees, non-negative int).
   Backward-compatible adapters normalize legacy Firestore docs
   without destructively migrating production data.
   ========================================================= */

export const SCHEMA_VERSION = 2;

export const ORDER_CHANNELS = Object.freeze([
  'customer_web',
  'counter_pos',
  'waiter_app',
  'whatsapp'
]);

export const ORDER_TYPES = Object.freeze(['dine_in', 'takeaway', 'delivery']);

export const ORDER_STATUSES = Object.freeze([
  'new',
  'preparing',
  'ready',
  'dispatched',
  'delivered',
  'completed',
  'cancelled'
]);

export const PAYMENT_STATUSES = Object.freeze([
  'unpaid',
  'partial',
  'paid',
  'refunded'
]);

export const CASH_HANDOVER_STATUSES = Object.freeze([
  'not_applicable',
  'with_rider',
  'submitted_by_rider',
  'received_by_counter',
  'discrepancy'
]);

export const TABLE_STATUSES = Object.freeze([
  'available',
  'occupied',
  'reserved',
  'cleaning'
]);

export const ASSIGNMENT_STATUSES = Object.freeze([
  'assigned',
  'accepted',
  'arrived_at_pickup',
  'picked_up',
  'on_the_way',
  'delivered',
  'failed',
  'cancelled'
]);

export const SYNC_STATES = Object.freeze([
  'local_only',
  'pending_sync',
  'synced',
  'failed'
]);

export const ALLOWED_ORDER_TRANSITIONS = Object.freeze({
  new: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['dispatched', 'delivered', 'completed', 'cancelled'],
  dispatched: ['delivered', 'cancelled'],
  delivered: ['completed', 'cancelled'],
  completed: [],
  cancelled: []
});

export const ALLOWED_ASSIGNMENT_TRANSITIONS = Object.freeze({
  assigned: ['accepted', 'arrived_at_pickup', 'picked_up', 'cancelled'],
  accepted: ['arrived_at_pickup', 'picked_up', 'cancelled'],
  arrived_at_pickup: ['picked_up', 'cancelled'],
  picked_up: ['on_the_way', 'delivered', 'failed', 'cancelled'],
  on_the_way: ['delivered', 'failed', 'cancelled'],
  delivered: [],
  failed: [],
  cancelled: []
});

// ---------------- SECURITY & FORMATTING HELPERS ----------------

export function escapeHtml(val) {
  return String(val ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

/**
 * Canonical money helper: always returns integer PKR >= 0.
 * Never mixes floats or formatted strings into persisted fields.
 */
export function toPkrInt(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.round(value));
  }
  const cleaned = String(value ?? '').replace(/[^\d.-]/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

/**
 * Signed integer PKR (for cash discrepancy: received - due).
 */
export function toSignedPkrInt(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

export function formatPkr(amount) {
  return 'Rs ' + toPkrInt(amount).toLocaleString('en-PK');
}

export function normalizePhoneWa(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return '92' + digits.slice(1);
  return digits;
}

/**
 * Canonical phone identifier for repeat-customer recognition (e.g. '03001234567').
 */
export function normalizePhoneKey(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0092') && digits.length >= 14) return '0' + digits.slice(4);
  if (digits.startsWith('92') && digits.length === 12) return '0' + digits.slice(2);
  if (digits.startsWith('3') && digits.length === 10) return '0' + digits;
  return digits;
}

/**
 * Generates an unguessable 192-bit (32-char URL-safe) tracking token.
 */
export function generateTrackingToken() {
  const bytes = new Uint8Array(24);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Stable idempotency key for retry-safe order & mutation creation.
 */
export function generateIdempotencyKey(prefix = 'op') {
  const rand = generateTrackingToken().slice(0, 16);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function toIsoString(ts) {
  if (!ts) return '';
  if (typeof ts === 'string') return ts;
  if (typeof ts === 'number') return new Date(ts).toISOString();
  if (typeof ts.toDate === 'function') return ts.toDate().toISOString();
  if (typeof ts.seconds === 'number') return new Date(ts.seconds * 1000).toISOString();
  return '';
}

// ---------------- STATUS NORMALIZERS (LEGACY ADAPTERS) ----------------

export function normalizeChannel(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'customer_web' || s.includes('web') || s.includes('customer')) return 'customer_web';
  if (s === 'waiter_app' || s.includes('waiter')) return 'waiter_app';
  if (s === 'whatsapp' || s === 'wa') return 'whatsapp';
  return 'counter_pos';
}

export function normalizeOrderType(raw) {
  const s = String(raw || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (s === 'dine_in' || s === 'dinein') return 'dine_in';
  if (s === 'takeaway' || s === 'take_away' || s === 'pickup') return 'takeaway';
  if (s === 'delivery') return 'delivery';
  return 'dine_in';
}

export function orderTypeDisplayLabel(orderType) {
  const t = normalizeOrderType(orderType);
  if (t === 'dine_in') return 'Dine-In';
  if (t === 'takeaway') return 'Takeaway';
  return 'Delivery';
}

/**
 * Separates order status from legacy payment-as-status values (e.g. 'unpaid_cod').
 */
export function normalizeOrderStatus(raw) {
  const s = String(raw || 'new').toLowerCase().trim();
  if (s === 'new' || s === 'pending') return 'new';
  if (s === 'preparing' || s === 'accepted' || s === 'active' || s === 'cooking') return 'preparing';
  if (s === 'ready' || s === 'served') return 'ready';
  if (s === 'dispatched' || s === 'on_way' || s === 'on_the_way') return 'dispatched';
  if (s === 'delivered' || s === 'unpaid_cod') return 'delivered';
  if (s === 'completed') return 'completed';
  if (s === 'cancelled' || s === 'canceled' || s === 'rejected') return 'cancelled';
  return 'new';
}

export function normalizePaymentStatus(raw, legacyOrderStatus = '') {
  const s = String(raw || '').toLowerCase().trim();
  if (PAYMENT_STATUSES.includes(s)) return s;
  if (String(legacyOrderStatus || '').toLowerCase() === 'unpaid_cod') return 'unpaid';
  return 'unpaid';
}

export function normalizeCashHandoverStatus(raw, orderType = 'delivery', paymentStatus = 'unpaid', paymentMethod = 'Cash') {
  const s = String(raw || '').toLowerCase().trim();
  if (CASH_HANDOVER_STATUSES.includes(s)) return s;
  if (s === 'pending_collection') return 'not_applicable';
  if (s === 'received' || s === 'verified' || s === 'settled') return 'received_by_counter';
  const normType = normalizeOrderType(orderType);
  const isCash = String(paymentMethod || 'Cash').toLowerCase().includes('cash') &&
    !String(paymentMethod || '').toLowerCase().includes('jazz');
  if (normType !== 'delivery' || paymentStatus === 'paid' || !isCash) {
    return 'not_applicable';
  }
  return 'not_applicable';
}

export function normalizeTableId(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  if (!s) return '';
  if (/^table_[a-z0-9_]+$/i.test(s)) return s.toLowerCase();
  const m = s.match(/^t?(\d+)$/i);
  if (m) return 'table_' + m[1];
  return 'table_' + s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

export function normalizeTableStatus(raw) {
  const s = String(raw || 'available').toLowerCase().trim();
  if (s === 'free' || s === 'available') return 'available';
  if (s === 'occupied' || s === 'busy') return 'occupied';
  if (s === 'reserved') return 'reserved';
  if (s === 'cleaning') return 'cleaning';
  return 'available';
}

export function normalizeAssignmentStatus(raw) {
  const s = String(raw || 'assigned').toLowerCase().trim();
  if (ASSIGNMENT_STATUSES.includes(s)) return s;
  if (s === 'arrived_restaurant') return 'arrived_at_pickup';
  if (s === 'on_way' || s === 'ongoing') return 'on_the_way';
  if (s === 'delivery_failed' || s === 'customer_unavailable') return 'failed';
  return 'assigned';
}

// ---------------- STATE TRANSITION GUARDS ----------------

export function canTransitionOrder(fromStatus, toStatus) {
  const from = normalizeOrderStatus(fromStatus);
  const to = normalizeOrderStatus(toStatus);
  if (from === to) return true;
  return (ALLOWED_ORDER_TRANSITIONS[from] || []).includes(to);
}

export function canTransitionAssignment(fromStatus, toStatus) {
  const from = normalizeAssignmentStatus(fromStatus);
  const to = normalizeAssignmentStatus(toStatus);
  if (from === to) return true;
  return (ALLOWED_ASSIGNMENT_TRANSITIONS[from] || []).includes(to);
}

// ---------------- CANONICAL MENU & PORTION VARIANT RESOLVER ----------------

/**
 * Resolves ALL independently selectable portion/size variants for a menu item.
 * - Never calculates Half as 50% of Full automatically; uses each variant's exact configured integer PKR price.
 * - Ensures the base/default price is ALSO selectable when Firestore stores only secondary variants (e.g. pricePkr: 2400 + variants: [{ name: 'Half', pricePkr: 1300 }]).
 * - If an item has only a single price, returns that price as a selectable default option.
 */
export function resolveMenuVariants(item = {}) {
  const basePrice = toPkrInt(item.pricePkr ?? item.price ?? 0);
  const rawVars = Array.isArray(item.variants) ? item.variants : [];
  const itemAvailable = item.available !== false;

  if (rawVars.length === 0) {
    const defaultName = String(item.defaultVariantName || 'Standard').trim();
    return [{
      variantId: 'default',
      id: 'default',
      name: defaultName,
      pricePkr: basePrice,
      available: itemAvailable,
      isDefault: true
    }];
  }

  const resolved = [];
  const seenKey = new Set();

  rawVars.forEach((v, idx) => {
    if (!v) return;
    const name = String(v.name || v.label || `Option ${idx + 1}`).trim();
    const explicitPrice = v.pricePkr !== undefined && v.pricePkr !== null && v.pricePkr !== ''
      ? toPkrInt(v.pricePkr)
      : (v.price !== undefined && v.price !== null && v.price !== ''
        ? toPkrInt(v.price)
        : (v.priceDeltaPkr !== undefined ? toPkrInt(basePrice + (Number(v.priceDeltaPkr) || 0)) : basePrice));
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `opt_${idx}`;
    const variantId = String(v.variantId || v.id || `var_${slug}`).trim();
    const dedup = `${name.toLowerCase()}__${explicitPrice}`;
    if (seenKey.has(dedup)) return;
    seenKey.add(dedup);
    resolved.push({
      variantId,
      id: variantId,
      name,
      pricePkr: explicitPrice,
      available: itemAvailable && v.available !== false,
      isDefault: Boolean(v.isDefault)
    });
  });

  // Check if the item's base/default price is already represented in resolved variants.
  // Never drop the base price just because a sibling is named 'Large' when basePrice is Small!
  const hasBaseRepresentation = resolved.some((opt) => opt.isDefault || opt.pricePkr === basePrice);
  if (basePrice > 0 && !hasBaseRepresentation) {
    const namesLower = resolved.map((r) => r.name.toLowerCase());
    const minVarPrice = Math.min(...resolved.map((r) => r.pricePkr));
    const maxVarPrice = Math.max(...resolved.map((r) => r.pricePkr));
    let baseLabel = String(item.defaultVariantName || '').trim();
    if (!baseLabel) {
      if (namesLower.some((n) => n.includes('half') || n.includes('quarter'))) {
        baseLabel = 'Full';
      } else if (namesLower.some((n) => n.includes('medium') || n.includes('large')) && basePrice < minVarPrice) {
        baseLabel = 'Small';
      } else if (namesLower.some((n) => n.includes('small') || n.includes('medium')) && basePrice > maxVarPrice) {
        baseLabel = 'Large';
      } else if (namesLower.some((n) => n.includes('full')) && basePrice < minVarPrice) {
        baseLabel = 'Half';
      } else {
        baseLabel = 'Full / Standard';
      }
    }
    const baseSlug = baseLabel.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'default';
    resolved.unshift({
      variantId: `var_${baseSlug}_default`,
      id: `var_${baseSlug}_default`,
      name: baseLabel,
      pricePkr: basePrice,
      available: itemAvailable,
      isDefault: true
    });
  } else if (resolved.length > 0 && !resolved.some((r) => r.isDefault)) {
    resolved[0].isDefault = true;
  }

  return resolved;
}

export function normalizeMenuItem(id, raw = {}, imgBase = '') {
  const basePrice = toPkrInt(raw.pricePkr ?? raw.price ?? 0);
  const imageUrl = raw.imageUrl || (raw.imageFile && imgBase ? imgBase + raw.imageFile : '');
  const item = {
    id: String(id || raw.id || ''),
    itemId: String(id || raw.id || ''),
    name: String(raw.name || 'Item').trim(),
    categoryName: String(raw.categoryName || raw.category || 'Specials').trim(),
    category: String(raw.categoryName || raw.category || 'Specials').trim(),
    description: String(raw.description || '').trim(),
    imageUrl,
    pricePkr: basePrice,
    defaultVariantName: String(raw.defaultVariantName || '').trim(),
    available: raw.available !== false,
    onlineVisible: raw.onlineVisible !== false,
    kitchenStation: String(raw.kitchenStation || 'main_kitchen').trim(),
    variants: Array.isArray(raw.variants) ? raw.variants : null
  };
  item.resolvedVariants = resolveMenuVariants(item);
  item.hasMultipleVariants = item.resolvedVariants.length > 1;
  item.minPricePkr = item.resolvedVariants.length
    ? Math.min(...item.resolvedVariants.map((v) => v.pricePkr))
    : basePrice;
  item.maxPricePkr = item.resolvedVariants.length
    ? Math.max(...item.resolvedVariants.map((v) => v.pricePkr))
    : basePrice;
  return item;
}

// ---------------- MONEY CALCULATIONS ----------------

export function normalizeOrderItem(raw) {
  const quantity = Math.max(1, Math.round(Number(raw?.quantity ?? raw?.qty ?? 1) || 1));
  const unitPricePkr = toPkrInt(raw?.unitPricePkr ?? raw?.unitPrice ?? raw?.pricePkr ?? 0);
  const itemId = String(raw?.itemId ?? raw?.id ?? raw?.key ?? raw?.name ?? '').trim();
  const variantId = String(raw?.variantId || '').trim();
  const variantName = String(raw?.variantName || '').trim();
  const name = String(raw?.name || 'Item').trim();
  const notes = String(raw?.notes ?? raw?.note ?? '').trim();
  const lineTotalPkr = unitPricePkr * quantity;

  return {
    key: String(raw?.key || (variantId ? `${itemId}__${variantId}` : (variantName ? `${itemId}__${variantName}` : itemId))),
    itemId,
    name,
    variantId,
    variantName,
    unitPricePkr,
    quantity,
    lineTotalPkr,
    notes,
    isDeal: Boolean(raw?.isDeal),
    dealId: String(raw?.dealId || ''),
    // Backward-compat aliases for readers expecting legacy fields
    qty: quantity,
    unitPrice: unitPricePkr,
    pricePkr: unitPricePkr
  };
}

/**
 * Authoritative integer PKR calculation for an order.
 * Revalidates prices against catalogMap (and optional dealsMap) using exact configured variant prices.
 */
export function computeOrderTotals({
  items = [],
  deliveryFeePkr = 0,
  discountPkr = 0,
  taxPercent = 0,
  taxPkr = null,
  paidPkr = 0,
  catalogMap = null,
  dealsMap = null,
  strictVariants = false
}) {
  const priceChanges = [];
  const invalidVariants = [];
  const normalizedItems = items.map((raw) => {
    const it = normalizeOrderItem(raw);

    if (it.isDeal && it.dealId && dealsMap && dealsMap.has(it.dealId)) {
      const liveDeal = dealsMap.get(it.dealId);
      const liveDealPrice = toPkrInt(liveDeal.dealPricePkr);
      if (liveDealPrice > 0 && liveDealPrice !== it.unitPricePkr) {
        priceChanges.push({
          itemId: it.itemId,
          name: it.name,
          variantId: it.variantId,
          variantName: it.variantName,
          oldPricePkr: it.unitPricePkr,
          newPricePkr: liveDealPrice
        });
        it.unitPricePkr = liveDealPrice;
        it.unitPrice = liveDealPrice;
        it.pricePkr = liveDealPrice;
        it.lineTotalPkr = liveDealPrice * it.quantity;
      }
      return it;
    }

    if (catalogMap && catalogMap.has(it.itemId)) {
      const liveItem = catalogMap.get(it.itemId);
      const options = resolveMenuVariants(liveItem);
      let matched = null;
      if (it.variantId) {
        matched = options.find((o) => o.variantId === it.variantId || o.id === it.variantId);
      }
      if (!matched && it.variantName) {
        matched = options.find((o) => o.name.toLowerCase() === it.variantName.toLowerCase());
      }
      if (!matched && !it.variantId && !it.variantName && options.length === 1) {
        matched = options[0];
      }

      if (!matched && (it.variantId || it.variantName) && strictVariants) {
        invalidVariants.push({ itemId: it.itemId, variantId: it.variantId, variantName: it.variantName });
      }

      const livePrice = matched ? toPkrInt(matched.pricePkr) : toPkrInt(liveItem.pricePkr);
      if (matched) {
        it.variantId = matched.variantId;
        it.variantName = matched.name;
      }
      if (livePrice > 0 && livePrice !== it.unitPricePkr) {
        priceChanges.push({
          itemId: it.itemId,
          name: it.name,
          variantId: it.variantId,
          variantName: it.variantName,
          oldPricePkr: it.unitPricePkr,
          newPricePkr: livePrice
        });
        it.unitPricePkr = livePrice;
        it.unitPrice = livePrice;
        it.pricePkr = livePrice;
        it.lineTotalPkr = livePrice * it.quantity;
      }
    }
    return it;
  });

  const subtotalPkr = normalizedItems.reduce((sum, it) => sum + it.lineTotalPkr, 0);
  const safeDelivery = toPkrInt(deliveryFeePkr);
  const safeDiscount = Math.min(subtotalPkr, toPkrInt(discountPkr));
  const taxableBase = Math.max(0, subtotalPkr - safeDiscount);
  const safeTax =
    taxPkr !== null && taxPkr !== undefined
      ? toPkrInt(taxPkr)
      : Math.round((taxableBase * Math.max(0, Number(taxPercent) || 0)) / 100);
  const totalPkr = Math.max(0, taxableBase + safeDelivery + safeTax);
  const safePaid = Math.min(totalPkr, toPkrInt(paidPkr));
  const balancePkr = Math.max(0, totalPkr - safePaid);

  return {
    items: normalizedItems,
    subtotalPkr,
    deliveryFeePkr: safeDelivery,
    discountPkr: safeDiscount,
    taxPkr: safeTax,
    totalPkr,
    paidPkr: safePaid,
    balancePkr,
    priceChanges,
    invalidVariants
  };
}

export function derivePaymentStatusFromAmounts(totalPkr, paidPkr, isRefunded = false) {
  if (isRefunded) return 'refunded';
  const total = toPkrInt(totalPkr);
  const paid = toPkrInt(paidPkr);
  if (total === 0 && paid === 0) return 'unpaid';
  if (paid <= 0) return 'unpaid';
  if (paid >= total) return 'paid';
  return 'partial';
}

// ---------------- CANONICAL DOCUMENT ADAPTERS ----------------

export function normalizeOrder(id, raw = {}) {
  const items = Array.isArray(raw.items) ? raw.items.map(normalizeOrderItem) : [];
  const orderType = normalizeOrderType(raw.orderType);
  const status = normalizeOrderStatus(raw.status);
  const paymentStatus = normalizePaymentStatus(raw.paymentStatus, raw.status);
  const subtotalPkr = raw.subtotalPkr !== undefined
    ? toPkrInt(raw.subtotalPkr)
    : items.reduce((s, it) => s + it.lineTotalPkr, 0);
  const deliveryFeePkr = toPkrInt(raw.deliveryFeePkr || 0);
  const discountPkr = toPkrInt(raw.discountPkr || 0);
  const taxPkr = toPkrInt(raw.taxPkr || 0);
  const totalPkr = raw.totalPkr !== undefined || raw.totalAmount !== undefined
    ? toPkrInt(raw.totalPkr ?? raw.totalAmount)
    : Math.max(0, subtotalPkr - discountPkr + deliveryFeePkr + taxPkr);
  const paidPkr = raw.paidPkr !== undefined
    ? toPkrInt(raw.paidPkr)
    : (paymentStatus === 'paid' ? totalPkr : 0);
  const balancePkr = raw.balancePkr !== undefined
    ? toPkrInt(raw.balancePkr)
    : Math.max(0, totalPkr - paidPkr);
  const deliveryAddress = String(raw.deliveryAddress || raw.customerAddress || '').trim();
  const tableId = normalizeTableId(raw.tableId);
  const createdAt = toIsoString(raw.createdAt || raw.timestamps?.createdAt);
  const updatedAt = toIsoString(raw.updatedAt || createdAt);

  return {
    id: String(id || raw.id || ''),
    orderNumber: String(raw.orderNumber || String(id || '').slice(-4)),
    channel: normalizeChannel(raw.channel),
    orderType,
    status,
    paymentStatus,
    paymentMethod: String(raw.paymentMethod || 'Cash'),
    paymentVerificationStatus: String(raw.paymentVerificationStatus || (raw.transactionId || raw.paymentProofPath || raw.paymentProofDataUrl ? 'pending_review' : 'not_required')),
    transactionId: String(raw.transactionId || ''),
    paymentProofPath: String(raw.paymentProofPath || ''),
    paymentProofDataUrl: String(raw.paymentProofDataUrl || ''),
    cashHandoverStatus: normalizeCashHandoverStatus(raw.cashHandoverStatus, orderType, paymentStatus, raw.paymentMethod),
    tableId,
    tableLabel: String(raw.tableLabel || (tableId ? `Table ${tableId.replace('table_', '')}` : '')),
    guestCount: Math.max(1, Math.round(Number(raw.guestCount ?? raw.guests ?? 1) || 1)),
    customerName: String(raw.customerName || '').trim(),
    customerPhone: String(raw.customerPhone || '').trim(),
    deliveryAddress,
    deliveryLat: typeof raw.deliveryLat === 'number' ? raw.deliveryLat : null,
    deliveryLng: typeof raw.deliveryLng === 'number' ? raw.deliveryLng : null,
    items,
    subtotalPkr,
    deliveryFeePkr,
    discountPkr,
    taxPkr,
    totalPkr,
    paidPkr,
    balancePkr,
    riderId: String(raw.riderId || ''),
    riderName: String(raw.riderName || ''),
    riderPhone: String(raw.riderPhone || ''),
    riderLat: typeof raw.riderLat === 'number' ? raw.riderLat : null,
    riderLng: typeof raw.riderLng === 'number' ? raw.riderLng : null,
    note: String(raw.note || '').trim(),
    trackingToken: String(raw.trackingToken || ''),
    idempotencyKey: String(raw.idempotencyKey || ''),
    version: Math.max(1, Math.round(Number(raw.version) || 1)),
    createdAt,
    updatedAt,
    acceptedAt: toIsoString(raw.acceptedAt || raw.timestamps?.acceptedAt),
    readyAt: toIsoString(raw.readyAt || raw.timestamps?.readyAt),
    dispatchedAt: toIsoString(raw.dispatchedAt || raw.timestamps?.dispatchedAt || raw.timestamps?.pickedUpAt),
    deliveredAt: toIsoString(raw.deliveredAt || raw.timestamps?.deliveredAt),
    completedAt: toIsoString(raw.completedAt || raw.timestamps?.completedAt),
    cancelledAt: toIsoString(raw.cancelledAt || raw.timestamps?.cancelledAt),
    createdByUid: String(raw.createdByUid || ''),
    createdByRole: String(raw.createdByRole || ''),
    updatedByUid: String(raw.updatedByUid || ''),
    serverName: String(raw.serverName || raw.waiterName || ''),
    schemaVersion: Number(raw.schemaVersion || 1),
    // UI convenience
    timeStr: raw.timeStr || (createdAt ? new Date(createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')
  };
}

export function normalizeRider(id, raw = {}) {
  const approvalStatus = String(
    raw.approvalStatus ||
    (['approved', 'pending', 'rejected', 'suspended'].includes(String(raw.status || '').toLowerCase())
      ? String(raw.status).toLowerCase()
      : 'pending')
  ).toLowerCase();

  // Canonical field is isOnline; legacy Counter read `online` or `status === 'online'`
  const isOnline =
    typeof raw.isOnline === 'boolean'
      ? raw.isOnline
      : Boolean(raw.online || String(raw.status || '').toLowerCase() === 'online');

  const lastLat = typeof raw.lastLat === 'number' ? raw.lastLat : (typeof raw.lat === 'number' ? raw.lat : null);
  const lastLng = typeof raw.lastLng === 'number' ? raw.lastLng : (typeof raw.lng === 'number' ? raw.lng : null);

  return {
    uid: String(raw.uid || id || ''),
    id: String(id || raw.uid || ''),
    name: String(raw.name || 'Rider').trim(),
    phone: String(raw.phone || '').trim(),
    email: String(raw.email || '').trim(),
    bike: String(raw.bike || '').trim(),
    approvalStatus,
    status: approvalStatus,
    isOnline,
    dutyStatus: String(raw.dutyStatus || (isOnline ? 'available' : 'offline')),
    lastLat,
    lastLng,
    lastLocationAt: toIsoString(raw.lastLocationAt || raw.riderLocationUpdatedAt || raw.lastSeenAt),
    lastSeenAt: toIsoString(raw.lastSeenAt || raw.updatedAt),
    activeAssignmentId: String(raw.activeAssignmentId || ''),
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt)
  };
}

export function normalizeTable(id, raw = {}) {
  const tableId = normalizeTableId(id || raw.tableId || raw.id);
  const numPart = tableId.replace(/^table_/, '');
  const code = String(raw.code || (/^\d+$/.test(numPart) ? `T${numPart}` : numPart.toUpperCase()));
  const label = String(raw.label || raw.name || (/^\d+$/.test(numPart) ? `Table ${numPart}` : code));
  const zone = String(raw.zone || raw.floorName || 'Hall');
  const capacity = Math.max(1, Math.round(Number(raw.capacity ?? raw.seats ?? 4) || 4));
  const isActive = raw.isActive !== false;
  const status = normalizeTableStatus(raw.status);

  return {
    tableId,
    id: tableId,
    code,
    label,
    name: label,
    zone,
    capacity,
    seats: capacity,
    isActive,
    status,
    activeOrderId: String(raw.activeOrderId || ''),
    guestCount: Math.max(0, Math.round(Number(raw.guestCount || 0) || 0)),
    occupiedAt: toIsoString(raw.occupiedAt),
    updatedAt: toIsoString(raw.updatedAt),
    version: Math.max(1, Math.round(Number(raw.version) || 1))
  };
}

export function normalizeAssignment(id, raw = {}) {
  const status = normalizeAssignmentStatus(raw.status);
  const paymentStatus = normalizePaymentStatus(raw.paymentStatus);
  const cashDuePkr = toPkrInt(
    raw.cashDuePkr !== undefined
      ? raw.cashDuePkr
      : (paymentStatus === 'paid' ? 0 : (raw.totalPkr ?? 0))
  );
  const cashCollectedPkr = toPkrInt(raw.cashCollectedPkr ?? raw.collectedCashPkr ?? 0);
  const cashHandoverStatus = normalizeCashHandoverStatus(
    raw.cashHandoverStatus,
    'delivery',
    paymentStatus,
    raw.paymentMethod || 'Cash'
  );
  const discrepancyPkr = raw.discrepancyPkr !== undefined
    ? toSignedPkrInt(raw.discrepancyPkr)
    : (raw.counterReceivedPkr !== undefined ? toSignedPkrInt(raw.counterReceivedPkr) - cashDuePkr : 0);

  return {
    assignmentId: String(id || raw.assignmentId || raw.id || ''),
    id: String(id || raw.assignmentId || raw.id || ''),
    orderId: String(raw.orderId || ''),
    orderNumber: String(raw.orderNumber || ''),
    riderId: String(raw.riderId || ''),
    riderName: String(raw.riderName || ''),
    riderPhone: String(raw.riderPhone || ''),
    customerName: String(raw.customerName || ''),
    customerPhone: String(raw.customerPhone || ''),
    deliveryAddress: String(raw.deliveryAddress || raw.customerAddress || ''),
    deliveryLat: typeof raw.deliveryLat === 'number' ? raw.deliveryLat : null,
    deliveryLng: typeof raw.deliveryLng === 'number' ? raw.deliveryLng : null,
    itemsSummary: String(raw.itemsSummary || ''),
    items: Array.isArray(raw.items) ? raw.items.map(normalizeOrderItem) : [],
    paymentMethod: String(raw.paymentMethod || 'Cash'),
    paymentStatus,
    totalPkr: toPkrInt(raw.totalPkr ?? cashDuePkr),
    status,
    cashDuePkr,
    cashCollectedPkr,
    paymentCollected: typeof raw.paymentCollected === 'boolean'
      ? raw.paymentCollected
      : (paymentStatus === 'paid' || cashCollectedPkr > 0),
    paymentNotCollectedReason: String(raw.paymentNotCollectedReason || ''),
    failureReason: String(raw.failureReason || ''),
    deliveryProofUrl: String(raw.deliveryProofUrl || ''),
    cashHandoverStatus,
    riderLat: typeof raw.riderLat === 'number' ? raw.riderLat : null,
    riderLng: typeof raw.riderLng === 'number' ? raw.riderLng : null,
    lastLocationAt: toIsoString(raw.lastLocationAt || raw.riderLocationUpdatedAt),
    assignedAt: toIsoString(raw.assignedAt),
    acceptedAt: toIsoString(raw.acceptedAt),
    arrivedAtPickupAt: toIsoString(raw.arrivedAtPickupAt),
    pickedUpAt: toIsoString(raw.pickedUpAt),
    onTheWayAt: toIsoString(raw.onTheWayAt),
    deliveredAt: toIsoString(raw.deliveredAt),
    failedAt: toIsoString(raw.failedAt),
    submittedAt: toIsoString(raw.submittedAt || raw.cashSubmittedAt),
    receivedAt: toIsoString(raw.receivedAt),
    counterReceivedByUid: String(raw.counterReceivedByUid || ''),
    counterReceivedPkr: raw.counterReceivedPkr !== undefined ? toPkrInt(raw.counterReceivedPkr) : null,
    discrepancyPkr,
    notes: String(raw.notes || ''),
    version: Math.max(1, Math.round(Number(raw.version) || 1)),
    updatedAt: toIsoString(raw.updatedAt)
  };
}

// ---------------- DAILY DEALS CANONICAL ADAPTER ----------------

export function normalizeDailyDeal(id, raw = {}) {
  const originalPricePkr = toPkrInt(raw.originalPricePkr ?? raw.originalPrice ?? 0);
  const dealPricePkr = toPkrInt(raw.dealPricePkr ?? raw.pricePkr ?? raw.specialPricePkr ?? 0);
  const stockRaw = raw.availableStock;
  const availableStock = (stockRaw === null || stockRaw === undefined || stockRaw === '')
    ? null
    : Math.max(0, Math.round(Number(stockRaw) || 0));
  const includedItems = Array.isArray(raw.includedItems)
    ? raw.includedItems.map((it) => ({
        itemId: String(it.itemId || it.id || '').trim(),
        name: String(it.name || 'Item').trim(),
        variantId: String(it.variantId || '').trim(),
        variantName: String(it.variantName || '').trim(),
        quantity: Math.max(1, Math.round(Number(it.quantity ?? it.qty ?? 1) || 1))
      }))
    : [];

  return {
    id: String(id || raw.id || ''),
    title: String(raw.title || raw.name || 'Special Deal').trim(),
    description: String(raw.description || '').trim(),
    imageUrl: String(raw.imageUrl || '').trim(),
    includedItems,
    portionDetails: String(raw.portionDetails || '').trim(),
    originalPricePkr: originalPricePkr >= dealPricePkr ? originalPricePkr : dealPricePkr,
    dealPricePkr,
    savingsPkr: Math.max(0, originalPricePkr - dealPricePkr),
    startDate: toIsoString(raw.startDate),
    expiryDate: toIsoString(raw.expiryDate),
    isActive: raw.isActive === true || raw.active === true,
    displayOrder: Math.round(Number(raw.displayOrder ?? 100) || 100),
    availableStock,
    onlineAvailable: raw.onlineAvailable !== false,
    createdByUid: String(raw.createdByUid || ''),
    createdByName: String(raw.createdByName || ''),
    updatedByUid: String(raw.updatedByUid || ''),
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt)
  };
}

export function isDealActiveNow(deal, nowInput = Date.now()) {
  const nowMs = nowInput instanceof Date ? nowInput.getTime() : Number(nowInput);
  if (!deal || deal.isActive !== true || deal.onlineAvailable === false) return false;
  if (deal.availableStock !== null && deal.availableStock !== undefined && deal.availableStock <= 0) return false;
  if (deal.startDate) {
    const startMs = Date.parse(deal.startDate);
    if (Number.isFinite(startMs) && nowMs < startMs) return false;
  }
  if (deal.expiryDate) {
    const endMs = Date.parse(deal.expiryDate);
    if (Number.isFinite(endMs) && nowMs > endMs) return false;
  }
  return true;
}

// ---------------- CUSTOMER PROFILE, ADDRESSES & REPEAT RECOGNITION ----------------

export function normalizeCustomerAddress(id, raw = {}) {
  return {
    id: String(id || raw.id || `addr_${Date.now()}`),
    label: String(raw.label || 'Home').trim(),
    addressLine: String(raw.addressLine || raw.address || '').trim(),
    landmark: String(raw.landmark || '').trim(),
    lat: typeof raw.lat === 'number' ? raw.lat : null,
    lng: typeof raw.lng === 'number' ? raw.lng : null,
    isDefault: Boolean(raw.isDefault),
    updatedAt: toIsoString(raw.updatedAt)
  };
}

export function normalizeCustomerProfile(id, raw = {}) {
  const phone = String(raw.phone || raw.customerPhone || '').trim();
  const phoneKey = normalizePhoneKey(raw.phoneKey || phone);
  return {
    id: String(id || raw.uid || raw.customerKey || ''),
    uid: String(raw.uid || ''),
    customerKey: String(raw.customerKey || (phoneKey ? `cust_${phoneKey}` : id || '')),
    displayName: String(raw.displayName || raw.name || 'Guest Customer').trim(),
    email: String(raw.email || '').trim(),
    phone,
    phoneKey,
    photoUrl: String(raw.photoUrl || raw.photoURL || '').trim(),
    defaultAddressId: String(raw.defaultAddressId || ''),
    defaultAddress: String(raw.defaultAddress || raw.deliveryAddress || '').trim(),
    lastLat: typeof raw.lastLat === 'number' ? raw.lastLat : null,
    lastLng: typeof raw.lastLng === 'number' ? raw.lastLng : null,
    lastLocationAt: toIsoString(raw.lastLocationAt),
    liveLocationEnabled: Boolean(raw.liveLocationEnabled),
    liveLocationSessionId: String(raw.liveLocationSessionId || ''),
    completedOrderCount: Math.max(0, Math.round(Number(raw.completedOrderCount || 0) || 0)),
    firstOrderAt: toIsoString(raw.firstOrderAt),
    lastOrderAt: toIsoString(raw.lastOrderAt),
    accountStatus: String(raw.accountStatus || raw.status || 'active').toLowerCase(),
    role: 'customer',
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
    lastActivityAt: toIsoString(raw.lastActivityAt || raw.updatedAt)
  };
}

/**
 * Trusted repeat-customer recognition for Counter & Admin.
 * Never counts cancelled or failed orders as completed orders.
 * Combines trusted `customers` record with live completed order records.
 */
export function computeCustomerRecognition({
  customerPhone = '',
  customerUid = '',
  customerName = '',
  customersMap = null,
  orders = []
}) {
  const phoneKey = normalizePhoneKey(customerPhone);
  let profile = null;
  if (customersMap) {
    if (customerUid && customersMap.has(customerUid)) {
      profile = customersMap.get(customerUid);
    } else if (phoneKey) {
      if (customersMap.has(`cust_${phoneKey}`)) {
        profile = customersMap.get(`cust_${phoneKey}`);
      } else {
        for (const c of customersMap.values()) {
          if (normalizePhoneKey(c.phone || c.phoneKey) === phoneKey) {
            profile = c;
            break;
          }
        }
      }
    }
  }

  // Filter strictly COMPLETED orders (never cancelled, never failed, never in-progress)
  const completedOrders = (Array.isArray(orders) ? orders : [])
    .map((o) => (o && o.schemaVersion ? o : normalizeOrder(o?.id, o)))
    .filter((o) => {
      if (o.status !== 'completed') return false;
      if (customerUid && o.createdByUid && o.createdByUid === customerUid) return true;
      if (phoneKey && normalizePhoneKey(o.customerPhone) === phoneKey) return true;
      return false;
    })
    .sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0));

  const trustedServerCount = profile ? Math.max(0, Math.round(Number(profile.completedOrderCount || 0))) : 0;
  const completedOrderCount = Math.max(trustedServerCount, completedOrders.length);
  const isReturning = completedOrderCount > 0;
  const firstOrderAt = completedOrders[0]?.createdAt || profile?.firstOrderAt || '';
  const lastCompleted = completedOrders[completedOrders.length - 1] || null;
  const lastOrderAt = lastCompleted?.createdAt || profile?.lastOrderAt || '';

  return {
    isReturning,
    badgeLabel: isReturning ? 'RETURNING CUSTOMER' : 'NEW CUSTOMER',
    completedOrderCount,
    firstOrderAt,
    lastOrderAt,
    lastOrderNumber: lastCompleted?.orderNumber || '',
    lastOrderTotalPkr: lastCompleted?.totalPkr || 0,
    lastDeliveryAddress: lastCompleted?.deliveryAddress || profile?.defaultAddress || '',
    customerKey: profile?.customerKey || (phoneKey ? `cust_${phoneKey}` : customerUid || ''),
    customerName: customerName || profile?.displayName || lastCompleted?.customerName || 'Guest',
    customerPhone: customerPhone || profile?.phone || ''
  };
}

export function normalizeLocationSession(id, raw = {}) {
  return {
    sessionId: String(id || raw.sessionId || ''),
    uid: String(raw.uid || ''),
    role: String(raw.role || 'customer'),
    displayName: String(raw.displayName || '').trim(),
    phone: String(raw.phone || '').trim(),
    orderId: String(raw.orderId || ''),
    riderId: String(raw.riderId || ''),
    active: Boolean(raw.active),
    lat: typeof raw.lat === 'number' ? raw.lat : null,
    lng: typeof raw.lng === 'number' ? raw.lng : null,
    accuracyMeters: typeof raw.accuracyMeters === 'number' ? Math.round(raw.accuracyMeters) : null,
    startedAt: toIsoString(raw.startedAt),
    updatedAt: toIsoString(raw.updatedAt),
    stoppedAt: toIsoString(raw.stoppedAt)
  };
}

// ---------------- RBAC PERMISSIONS ----------------

export function resolveStaffPermissions(profile, isAdmin = false) {
  const accountStatus = String(profile?.accountStatus || profile?.approvalStatus || profile?.status || 'pending').toLowerCase();
  const isBlocked = Boolean(profile?.blocked) || ['blocked', 'suspended', 'rejected', 'deleted'].includes(accountStatus);

  if (isAdmin && !isBlocked) {
    return {
      role: 'admin',
      isApproved: true,
      isBlocked: false,
      canManageOrders: true,
      canManageDeals: true,
      canSettleTable: true,
      canReleaseTable: true,
      canVerifyPayments: true,
      canVerifyCod: true,
      canRefundOrVoid: true,
      canEditMenu: true,
      canEditSettings: true,
      canManageRoles: true,
      canManageAccounts: true
    };
  }

  const role = String(profile?.role || 'waiter').toLowerCase();
  const isApproved = !isBlocked && (accountStatus === 'approved' || accountStatus === 'active');
  const perms = profile?.permissions || {};

  if (role === 'counter' || role === 'cashier') {
    return {
      role: 'counter',
      isApproved,
      isBlocked,
      canManageOrders: isApproved,
      canManageDeals: isApproved,
      canSettleTable: isApproved,
      canReleaseTable: isApproved,
      canVerifyPayments: isApproved,
      canVerifyCod: isApproved,
      canRefundOrVoid: Boolean(isApproved && perms.canRefundOrVoid),
      canEditMenu: false,
      canEditSettings: false,
      canManageRoles: false,
      canManageAccounts: false
    };
  }

  if (role === 'rider') {
    return {
      role: 'rider',
      isApproved,
      isBlocked,
      canManageOrders: false,
      canManageDeals: false,
      canSettleTable: false,
      canReleaseTable: false,
      canVerifyPayments: false,
      canVerifyCod: false,
      canRefundOrVoid: false,
      canEditMenu: false,
      canEditSettings: false,
      canManageRoles: false,
      canManageAccounts: false
    };
  }

  // Waiter least-privilege defaults: Waiter CANNOT release tables (Counter-only per spec).
  return {
    role: 'waiter',
    isApproved,
    isBlocked,
    canManageOrders: isApproved,
    canManageDeals: false,
    canSettleTable: false,
    canReleaseTable: false,
    canVerifyPayments: false,
    canVerifyCod: false,
    canRefundOrVoid: false,
    canEditMenu: false,
    canEditSettings: false,
    canManageRoles: false,
    canManageAccounts: false
  };
}

// ---------------- AUDIT EVENT BUILDER ----------------

export const AUDIT_ACTION_TYPES = Object.freeze([
  'PAYMENT_RECORDED',
  'PAYMENT_VERIFIED',
  'PAYMENT_REJECTED',
  'REFUND_ISSUED',
  'ORDER_VOIDED',
  'ORDER_CANCELLED',
  'ROLE_GRANTED',
  'ROLE_UPDATED',
  'ROLE_REVOKED',
  'TABLE_RELEASED',
  'TABLE_SHIFTED',
  'COD_SUBMITTED',
  'COD_VERIFIED',
  'COD_DISCREPANCY',
  'SETTINGS_UPDATED',
  'AI_ACTION_PROPOSED',
  'AI_ACTION_CONFIRMED',
  'AI_ACTION_REJECTED',
  'EXPENSE_RECORDED',
  'ACCOUNT_CREATED',
  'ACCOUNT_BLOCKED',
  'ACCOUNT_UNBLOCKED',
  'ACCOUNT_SUSPENDED',
  'ACCOUNT_REACTIVATED',
  'ACCOUNT_DELETED',
  'PROFILE_UPDATED',
  'LOCATION_ACCESS_VIEWED',
  'LIVE_LOCATION_STARTED',
  'LIVE_LOCATION_STOPPED',
  'DEAL_PUBLISHED',
  'DEAL_UPDATED',
  'DEAL_DEACTIVATED',
  'DELIVERY_FAILED',
  'PAYMENT_NOT_COLLECTED'
]);

export function buildAuditEvent({
  actionType,
  actorUid,
  actorName = '',
  actorRole = '',
  targetCollection = '',
  targetId = '',
  summary = '',
  before = null,
  after = null,
  amountPkr = null,
  metadata = {},
  serverTimestampFn = null
}) {
  const id = `aud_${Date.now()}_${generateTrackingToken().slice(0, 10)}`;
  const nowIso = new Date().toISOString();
  return {
    id,
    actionType: String(actionType || 'UNKNOWN'),
    actorUid: String(actorUid || 'anonymous'),
    actorName: String(actorName || ''),
    actorRole: String(actorRole || ''),
    targetCollection: String(targetCollection || ''),
    targetId: String(targetId || ''),
    summary: String(summary || ''),
    before,
    after,
    amountPkr: amountPkr !== null && amountPkr !== undefined ? toSignedPkrInt(amountPkr) : null,
    metadata,
    clientTimestamp: nowIso,
    createdAt: typeof serverTimestampFn === 'function' ? serverTimestampFn() : nowIso,
    immutable: true
  };
}

// ---------------- DAILY / MONTHLY REPORT RECONCILIATION ----------------

export function reconcileFinancialReport({
  orders = [],
  expenses = [],
  assignments = [],
  openingCashPkr = 0
}) {
  const summary = {
    totalOrders: 0,
    cancelledOrders: 0,
    completedOrders: 0,
    grossSalesPkr: 0,
    discountsPkr: 0,
    deliveryFeesPkr: 0,
    taxPkr: 0,
    netBilledPkr: 0,
    paidTotalPkr: 0,
    unpaidBalancePkr: 0,
    refundedPkr: 0,
    cashPaidPkr: 0,
    digitalPaidPkr: 0,
    codWithRiderPkr: 0,
    codSubmittedPkr: 0,
    codReceivedByCounterPkr: 0,
    codDiscrepancyPkr: 0,
    expensesPkr: 0,
    openingCashPkr: toPkrInt(openingCashPkr),
    expectedCashDrawerPkr: 0,
    netOperatingCashPkr: 0
  };

  for (const raw of orders) {
    const o = normalizeOrder(raw.id, raw);
    if (o.status === 'cancelled') {
      summary.cancelledOrders += 1;
      if (o.paymentStatus === 'refunded') {
        summary.refundedPkr += o.totalPkr;
      }
      continue;
    }
    summary.totalOrders += 1;
    if (o.status === 'completed') summary.completedOrders += 1;
    summary.grossSalesPkr += o.subtotalPkr;
    summary.discountsPkr += o.discountPkr;
    summary.deliveryFeesPkr += o.deliveryFeePkr;
    summary.taxPkr += o.taxPkr;
    summary.netBilledPkr += o.totalPkr;

    if (o.paymentStatus === 'refunded') {
      summary.refundedPkr += o.paidPkr || o.totalPkr;
    } else {
      summary.paidTotalPkr += o.paidPkr;
      summary.unpaidBalancePkr += o.balancePkr;
      const pm = o.paymentMethod.toLowerCase();
      const isCash = pm.includes('cash') && !pm.includes('jazz');
      if (isCash) summary.cashPaidPkr += o.paidPkr;
      else summary.digitalPaidPkr += o.paidPkr;
    }
  }

  for (const rawA of assignments) {
    const a = normalizeAssignment(rawA.id || rawA.assignmentId, rawA);
    if (a.cashHandoverStatus === 'with_rider') summary.codWithRiderPkr += a.cashCollectedPkr || a.cashDuePkr;
    else if (a.cashHandoverStatus === 'submitted_by_rider') summary.codSubmittedPkr += a.cashCollectedPkr || a.cashDuePkr;
    else if (a.cashHandoverStatus === 'received_by_counter') {
      summary.codReceivedByCounterPkr += a.counterReceivedPkr ?? a.cashCollectedPkr ?? a.cashDuePkr;
    } else if (a.cashHandoverStatus === 'discrepancy') {
      summary.codReceivedByCounterPkr += a.counterReceivedPkr ?? 0;
      summary.codDiscrepancyPkr += a.discrepancyPkr;
    }
  }

  for (const exp of expenses) {
    summary.expensesPkr += toPkrInt(exp.amountPkr ?? exp.amount ?? 0);
  }

  summary.expectedCashDrawerPkr =
    summary.openingCashPkr + summary.cashPaidPkr - summary.refundedPkr - summary.expensesPkr;
  summary.netOperatingCashPkr =
    summary.paidTotalPkr - summary.refundedPkr - summary.expensesPkr;

  return summary;
}
