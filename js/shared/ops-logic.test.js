import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOrderTotals,
  reconcileFinancialReport,
  resolveMenuVariants,
  canTransitionOrder,
  canTransitionAssignment
} from './schema.js';
import { DurableOfflineQueue } from './offline-queue.js';
import {
  evaluatePaymentProofDecision,
  evaluateCodSettlement,
  evaluateOrderStatusTransition,
  evaluateAssignmentTransition,
  applyInventoryAdjustment,
  formatThermalTicket,
  resolveKitchenStation,
  computeKdsTimerState
} from './ops-logic.js';

test('menu variant pricing revalidates live Half vs Full exact PKR without 50% guessing', () => {
  const catalog = new Map([
    ['karahi_1', {
      id: 'karahi_1',
      name: 'Chicken Karahi',
      pricePkr: 2400,
      variants: [
        { variantId: 'var_full', name: 'Full', pricePkr: 2400, isDefault: true },
        { variantId: 'var_half', name: 'Half', pricePkr: 1300 }
      ]
    }]
  ]);

  const variants = resolveMenuVariants(catalog.get('karahi_1'));
  assert.equal(variants.length, 2);
  assert.equal(variants[1].pricePkr, 1300);

  // Client submits stale price 1000 for Half — revalidated to 1300
  const totals = computeOrderTotals({
    items: [{ itemId: 'karahi_1', name: 'Chicken Karahi', variantId: 'var_half', variantName: 'Half', unitPricePkr: 1000, quantity: 2 }],
    deliveryFeePkr: 150,
    catalogMap: catalog
  });

  assert.equal(totals.subtotalPkr, 2600);
  assert.equal(totals.totalPkr, 2750);
  assert.equal(totals.priceChanges.length, 1);
  assert.equal(totals.priceChanges[0].newPricePkr, 1300);
});

test('payment proof verification requires approval and prevents duplicate approval', () => {
  const pendingOrder = {
    id: 'ord_1',
    orderNumber: 'WEB-1024',
    status: 'new',
    paymentMethod: 'JazzCash',
    paymentStatus: 'unpaid',
    paymentVerificationStatus: 'pending_review',
    transactionId: 'TID-884122',
    totalPkr: 2800,
    paidPkr: 0,
    balancePkr: 2800,
    version: 1
  };

  // Reject without reason fails
  const badReject = evaluatePaymentProofDecision(pendingOrder, 'reject', { actorUid: 'admin_1', reason: '' });
  assert.equal(badReject.ok, false);

  // Valid approval succeeds
  const approve = evaluatePaymentProofDecision(pendingOrder, 'approve', { actorUid: 'admin_1' });
  assert.equal(approve.ok, true);
  assert.equal(approve.patch.paymentStatus, 'paid');
  assert.equal(approve.patch.paidPkr, 2800);
  assert.equal(approve.patch.balancePkr, 0);
  assert.equal(approve.auditAction, 'PAYMENT_VERIFIED');

  // Re-approving an already verified order is blocked
  const alreadyVerified = { ...pendingOrder, ...approve.patch };
  const dupApprove = evaluatePaymentProofDecision(alreadyVerified, 'approve', { actorUid: 'admin_1' });
  assert.equal(dupApprove.ok, false);
});

test('rider COD settlement reconciles exact match, detects discrepancy, and prevents duplicate settlement', () => {
  const assignment = {
    id: 'asg_1',
    orderId: 'ord_55',
    orderNumber: 'WEB-5501',
    riderId: 'rider_1',
    riderName: 'Bilal',
    status: 'delivered',
    cashDuePkr: 1850,
    cashCollectedPkr: 1850,
    cashHandoverStatus: 'submitted_by_rider',
    version: 3
  };

  // Exact settlement
  const exact = evaluateCodSettlement(assignment, 1850, { actorUid: 'counter_1' });
  assert.equal(exact.ok, true);
  assert.equal(exact.discrepancyPkr, 0);
  assert.equal(exact.patch.cashHandoverStatus, 'received_by_counter');
  assert.equal(exact.auditAction, 'COD_VERIFIED');

  // Duplicate settlement prevented
  const settled = { ...assignment, ...exact.patch };
  const dup = evaluateCodSettlement(settled, 1850, { actorUid: 'counter_1' });
  assert.equal(dup.ok, false);

  // Discrepancy requires note
  const discNoNote = evaluateCodSettlement(assignment, 1700, { actorUid: 'counter_1', note: '' });
  assert.equal(discNoNote.ok, false);

  const discWithNote = evaluateCodSettlement(assignment, 1700, { actorUid: 'counter_1', note: 'Rider short by 150 PKR' });
  assert.equal(discWithNote.ok, true);
  assert.equal(discWithNote.discrepancyPkr, -150);
  assert.equal(discWithNote.patch.cashHandoverStatus, 'discrepancy');
  assert.equal(discWithNote.auditAction, 'COD_DISCREPANCY');
});

test('order and delivery assignment state transitions enforce valid lifecycle', () => {
  assert.equal(canTransitionOrder('new', 'preparing'), true);
  assert.equal(canTransitionOrder('preparing', 'ready'), true);
  assert.equal(canTransitionOrder('completed', 'preparing'), false);
  assert.equal(canTransitionAssignment('assigned', 'picked_up'), true);
  assert.equal(canTransitionAssignment('delivered', 'on_the_way'), false);

  const cancelNoReason = evaluateOrderStatusTransition({ id: 'o1', status: 'new' }, 'cancelled', { actorUid: 'u1', reason: '' });
  assert.equal(cancelNoReason.ok, false);

  const delivered = evaluateAssignmentTransition({ id: 'a1', status: 'on_the_way', cashDuePkr: 1200 }, 'delivered', { cashCollectedPkr: 1200 });
  assert.equal(delivered.ok, true);
  assert.equal(delivered.patch.cashHandoverStatus, 'with_rider');
});

test('inventory adjustment tracks restock and wastage safely', () => {
  const item = { stockQty: 20, wastageQty: 1 };
  const restock = applyInventoryAdjustment(item, { type: 'restock', qty: 10 });
  assert.equal(restock.ok, true);
  assert.equal(restock.nextStockQty, 30);

  const badWaste = applyInventoryAdjustment(item, { type: 'wastage', qty: 25 });
  assert.equal(badWaste.ok, false);

  const waste = applyInventoryAdjustment(item, { type: 'wastage', qty: 2.5 });
  assert.equal(waste.ok, true);
  assert.equal(waste.nextStockQty, 17.5);
  assert.equal(waste.nextWastageQty, 3.5);
});

test('thermal 58mm and 80mm ticket formatter respects column widths and stations', () => {
  const order = {
    id: 'o_99',
    orderNumber: 'POS-9001',
    channel: 'counter_pos',
    orderType: 'dine_in',
    tableLabel: 'Table 3',
    guestCount: 4,
    customerName: 'Usman',
    paymentMethod: 'Cash',
    paymentStatus: 'paid',
    subtotalPkr: 2650,
    totalPkr: 2650,
    paidPkr: 2650,
    balancePkr: 0,
    items: [{ name: 'Shanwari Special Chicken Karahi', variantName: 'Full', quantity: 1, unitPricePkr: 2650, lineTotalPkr: 2650 }]
  };

  const receipt58 = formatThermalTicket(order, { type: 'receipt', width: '58mm' });
  const kot80 = formatThermalTicket(order, { type: 'kot', width: '80mm' });
  assert.ok(receipt58.split('\n').every((line) => line.length <= 32));
  assert.ok(kot80.includes('KITCHEN ORDER TICKET'));
  assert.ok(kot80.includes('Table 3'));
  assert.equal(resolveKitchenStation('Bar B Q'), 'bbq_grill');
  assert.equal(resolveKitchenStation('Tandoor'), 'tandoor');
  assert.equal(computeKdsTimerState(new Date(Date.now() - 25 * 60000).toISOString()).tier, 'urgent');
});

test('durable offline queue deduplicates identical idempotency keys without duplicate orders', async () => {
  let execCount = 0;
  const q = new DurableOfflineQueue({
    appId: 'test_pos',
    executor: async () => { execCount += 1; }
  });

  await q.enqueue({ idempotencyKey: 'pos_ord_123', type: 'CREATE_ORDER', entityId: 'ord_123', payload: { totalPkr: 500 } });
  await q.enqueue({ idempotencyKey: 'pos_ord_123', type: 'CREATE_ORDER', entityId: 'ord_123', payload: { totalPkr: 500 } });

  const all = await q.getAll();
  assert.equal(all.length, 1);
  const res = await q.flush({ force: true });
  assert.equal(res.synced, 1);
  assert.equal(execCount, 1);
});

test('financial report reconciles cash drawer, digital payments, expenses, and COD', () => {
  const report = reconcileFinancialReport({
    openingCashPkr: 5000,
    orders: [
      { id: '1', status: 'completed', paymentStatus: 'paid', paymentMethod: 'Cash', subtotalPkr: 2000, totalPkr: 2000, paidPkr: 2000 },
      { id: '2', status: 'completed', paymentStatus: 'paid', paymentMethod: 'JazzCash', subtotalPkr: 1500, totalPkr: 1500, paidPkr: 1500 },
      { id: '3', status: 'cancelled', paymentStatus: 'unpaid', paymentMethod: 'Cash', subtotalPkr: 900, totalPkr: 900, paidPkr: 0 }
    ],
    expenses: [{ amountPkr: 800 }],
    assignments: [{ id: 'a1', cashHandoverStatus: 'with_rider', cashDuePkr: 1200, cashCollectedPkr: 1200 }]
  });

  assert.equal(report.totalOrders, 2);
  assert.equal(report.cancelledOrders, 1);
  assert.equal(report.cashPaidPkr, 2000);
  assert.equal(report.digitalPaidPkr, 1500);
  assert.equal(report.expensesPkr, 800);
  assert.equal(report.expectedCashDrawerPkr, 6200);
  assert.equal(report.codWithRiderPkr, 1200);
});
