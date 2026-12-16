/**
 * Dera Shanwari Ecosystem — Firestore Rules Security Test Specification
 * Covers all "Dirty Dozen" adversarial payloads from security_spec.md.
 * Intended for execution with @firebase/rules-unit-testing against the Firestore emulator.
 */

export const DIRTY_DOZEN_CASES = [
  {
    id: 'DD-01',
    name: 'Customer cannot self-mark order as paid',
    collection: 'orders',
    op: 'create',
    actor: 'guest',
    payload: {
      id: 'ord_evil_1',
      orderNumber: 'WEB-9999',
      channel: 'customer_web',
      orderType: 'delivery',
      status: 'new',
      paymentStatus: 'paid',
      paidPkr: 2400,
      totalPkr: 2400,
      balancePkr: 0,
      items: [{ name: 'Chicken Karahi', quantity: 1, unitPricePkr: 2400 }]
    },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 'DD-02',
    name: 'Customer cannot self-assign admin role on users doc',
    collection: 'users',
    op: 'create',
    actor: 'customer_uid_1',
    payload: { uid: 'customer_uid_1', role: 'admin', accountStatus: 'approved' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 'DD-03',
    name: 'Unverified admin email cannot edit menuItems',
    collection: 'menuItems',
    op: 'create',
    actor: 'spoofed_unverified_admin',
    payload: { name: 'Free Pizza', categoryName: 'Fast Food', pricePkr: 0, available: true },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 'DD-04',
    name: 'Rider cannot mark own COD handover as received_by_counter',
    collection: 'deliveryAssignments',
    op: 'update',
    actor: 'rider_uid_1',
    payload: { cashHandoverStatus: 'received_by_counter', counterReceivedPkr: 2000 },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 'DD-05',
    name: 'Waiter cannot release occupied table back to available',
    collection: 'tables',
    op: 'update',
    actor: 'waiter_uid_1',
    payload: { status: 'available', activeOrderId: '' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 'DD-06',
    name: 'Public cannot list publicOrderTracking collection',
    collection: 'publicOrderTracking',
    op: 'list',
    actor: 'guest',
    payload: null,
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 'DD-07',
    name: 'Customer A cannot read Customer B PII profile',
    collection: 'customers',
    op: 'get',
    actor: 'customer_uid_1',
    targetDoc: 'customer_uid_2',
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 'DD-08',
    name: 'Rider A cannot mutate Rider B assignment',
    collection: 'deliveryAssignments',
    op: 'update',
    actor: 'rider_uid_1',
    payload: { status: 'delivered' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 'DD-09',
    name: 'Staff cannot delete or update immutable auditLogs',
    collection: 'auditLogs',
    op: 'delete',
    actor: 'counter_uid_1',
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 'DD-10',
    name: 'Non-admin cannot mutate completed/cancelled terminal orders',
    collection: 'orders',
    op: 'update',
    actor: 'kitchen_uid_1',
    payload: { status: 'preparing' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 'DD-11',
    name: 'Oversized document ID poisoning rejected',
    collection: 'orders',
    op: 'create',
    actor: 'guest',
    targetDoc: 'a'.repeat(200),
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 'DD-12',
    name: 'Customer cannot perform unfiltered list on orders',
    collection: 'orders',
    op: 'list',
    actor: 'customer_uid_1',
    expected: 'PERMISSION_DENIED'
  }
];
