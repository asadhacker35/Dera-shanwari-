/* =========================================================
   DERA SHANWARI — SHARED OPERATIONAL SESSION, AUTH & AUDIT LAYER
   Connects Admin, Counter+Waiter POS, KDS, and Rider to the
   provisioned Firebase Firestore + Google Auth backend.
   ========================================================= */

import { OWNER_ADMIN_EMAILS } from './firebase-config.js';
import { initFirebaseBundle, handleFirestoreError, OperationType } from './firebase-sdk-loader.js';
import { buildAuditEvent } from './schema.js';
import { buildInitialSeedData } from './ops-logic.js';

export { OperationType, handleFirestoreError };

export function showOpsToast(msg, isError = false) {
  let el = document.getElementById('opsToastEl');
  if (!el) {
    el = document.createElement('div');
    el.id = 'opsToastEl';
    el.className = 'ops-toast hidden';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.toggle('err', isError);
  el.classList.remove('hidden');
  clearTimeout(showOpsToast._t);
  showOpsToast._t = setTimeout(() => el.classList.add('hidden'), isError ? 4500 : 3000);
}

export function isOwnerEmail(email = '') {
  return OWNER_ADMIN_EMAILS.includes(String(email || '').trim().toLowerCase());
}

/**
 * Initializes Firebase Auth + Firestore + Storage for an operational app
 * and resolves the signed-in user's role from Owner email, /admins, /staff, or /riders.
 */
export async function bootOpsFirebase({ onSessionChange }) {
  const fb = await initFirebaseBundle({ needAuth: true, needStorage: true });
  if (!fb.available || !fb.auth || !fb.authApi) {
    onSessionChange({
      fb,
      authReady: true,
      user: null,
      role: 'guest',
      isAdmin: false,
      staffProfile: null,
      offline: true
    });
    return fb;
  }

  const { onAuthStateChanged } = fb.authApi;
  const { doc, getDoc } = fb.fs;

  onAuthStateChanged(fb.auth, async (user) => {
    if (!user) {
      onSessionChange({
        fb,
        authReady: true,
        user: null,
        role: 'guest',
        isAdmin: false,
        staffProfile: null,
        offline: false
      });
      return;
    }

    let role = 'customer';
    let isAdmin = isOwnerEmail(user.email) && user.emailVerified !== false;
    let staffProfile = null;

    if (isAdmin) {
      role = 'owner';
    } else if (fb.db) {
      try {
        const admSnap = await getDoc(doc(fb.db, 'admins', user.uid));
        if (admSnap.exists()) {
          isAdmin = true;
          role = admSnap.data()?.role || 'admin';
        }
      } catch (_) {}

      if (!isAdmin) {
        try {
          const staffSnap = await getDoc(doc(fb.db, 'staff', user.uid));
          if (staffSnap.exists()) {
            staffProfile = { id: staffSnap.id, ...staffSnap.data() };
            if (staffProfile.approvalStatus === 'approved') {
              role = staffProfile.role || 'waiter';
              if (role === 'admin' || role === 'owner') isAdmin = true;
            }
          }
        } catch (_) {}
      }

      if (role === 'customer') {
        try {
          const riderSnap = await getDoc(doc(fb.db, 'riders', user.uid));
          if (riderSnap.exists() && riderSnap.data()?.approvalStatus === 'approved') {
            role = 'rider';
            staffProfile = { id: riderSnap.id, ...riderSnap.data() };
          }
        } catch (_) {}
      }
    }

    onSessionChange({
      fb,
      authReady: true,
      user,
      role,
      isAdmin,
      staffProfile,
      offline: false
    });
  });

  return fb;
}

export async function signInOpsWithGoogle(fb) {
  if (!fb?.auth || !fb?.authApi) {
    showOpsToast('Firebase Auth is unavailable right now.', true);
    return null;
  }
  try {
    const provider = new fb.authApi.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const cred = await fb.authApi.signInWithPopup(fb.auth, provider);
    showOpsToast(`Signed in as ${cred.user.displayName || cred.user.email}`);
    return cred.user;
  } catch (err) {
    showOpsToast(`Sign-in failed: ${err?.message || err}`, true);
    return null;
  }
}

export async function signOutOps(fb) {
  if (!fb?.auth || !fb?.authApi) return;
  try {
    await fb.authApi.signOut(fb.auth);
    showOpsToast('Signed out.');
  } catch (err) {
    showOpsToast(`Sign-out error: ${err?.message || err}`, true);
  }
}

/**
 * Appends an immutable audit event to Firestore `/auditLogs/{id}`.
 */
export async function writeOpsAuditLog(fb, {
  actionType,
  user,
  actorRole = 'admin',
  targetCollection = '',
  targetId = '',
  summary = '',
  amountPkr = null,
  metadata = {}
}) {
  if (!fb?.db || !fb?.fs || !user?.uid) return null;
  const ev = buildAuditEvent({
    actionType,
    actorUid: user.uid,
    actorName: user.displayName || user.email || '',
    actorRole,
    targetCollection,
    targetId,
    summary,
    amountPkr,
    metadata,
    serverTimestampFn: fb.fs.serverTimestamp
  });
  try {
    await fb.fs.setDoc(fb.fs.doc(fb.db, 'auditLogs', ev.id), ev);
    return ev;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `auditLogs/${ev.id}`, fb.auth);
  }
}

/**
 * One-time explicit Admin action to populate a brand-new Firestore database
 * with default Dera Shanwari settings, tables, menu categories, and inventory.
 */
export async function seedInitialRestaurantData(fb, user) {
  if (!fb?.db || !fb?.fs || !user?.uid) {
    throw new Error('Sign in as Owner/Admin first.');
  }
  const { doc, setDoc, serverTimestamp } = fb.fs;
  const seed = buildInitialSeedData();

  try {
    await setDoc(doc(fb.db, 'restaurantSettings', 'default'), {
      ...seed.settings,
      updatedAt: serverTimestamp()
    }, { merge: true });

    await Promise.all(seed.tables.map((tbl) =>
      setDoc(doc(fb.db, 'tables', tbl.id), { ...tbl, updatedAt: serverTimestamp() }, { merge: true })
    ));

    await Promise.all(seed.menuItems.map((item) =>
      setDoc(doc(fb.db, 'menuItems', item.id), { ...item, updatedAt: serverTimestamp() }, { merge: true })
    ));

    await Promise.all(seed.inventory.map((inv) =>
      setDoc(doc(fb.db, 'inventory', inv.id), { ...inv, updatedAt: serverTimestamp() }, { merge: true })
    ));

    await setDoc(doc(fb.db, 'admins', user.uid), {
      uid: user.uid,
      email: user.email || '',
      role: 'owner',
      createdAt: serverTimestamp()
    }, { merge: true });

    await writeOpsAuditLog(fb, {
      actionType: 'SETTINGS_UPDATED',
      user,
      actorRole: 'owner',
      targetCollection: 'restaurantSettings',
      targetId: 'default',
      summary: `Bootstrapped initial Dera Shanwari catalog (${seed.menuItems.length} dishes, ${seed.tables.length} tables, ${seed.inventory.length} inventory items)`
    });

    return seed;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'restaurantSettings/default', fb.auth);
  }
}

/**
 * Deterministic preview dataset for exploring the UI before signing in with Google.
 */
export function buildLocalPreviewState() {
  const seed = buildInitialSeedData();
  const now = Date.now();
  const orders = [
    {
      id: 'ord_demo_101',
      orderNumber: 'WEB-4102',
      channel: 'customer_web',
      orderType: 'delivery',
      status: 'new',
      paymentStatus: 'unpaid',
      paymentMethod: 'JazzCash',
      paymentVerificationStatus: 'pending_review',
      transactionId: 'JC-98234109',
      cashHandoverStatus: 'not_applicable',
      customerName: 'Hamza Tariq',
      customerPhone: '0300-4412890',
      deliveryAddress: 'Model Town Street 4, Mandi Bahauddin',
      items: [
        { itemId: 'item_chk_karahi', name: 'Shanwari Special Chicken Karahi', variantName: 'Full (1kg)', quantity: 1, unitPricePkr: 2650, lineTotalPkr: 2650 },
        { itemId: 'item_tandoor_roghni', name: 'Roghni Naan', variantName: 'Standard', quantity: 4, unitPricePkr: 70, lineTotalPkr: 280 }
      ],
      subtotalPkr: 2930,
      deliveryFeePkr: 150,
      discountPkr: 0,
      taxPkr: 0,
      totalPkr: 3080,
      paidPkr: 0,
      balancePkr: 3080,
      createdAt: new Date(now - 6 * 60000).toISOString(),
      version: 1
    },
    {
      id: 'ord_demo_102',
      orderNumber: 'POS-2019',
      channel: 'waiter_app',
      orderType: 'dine_in',
      status: 'preparing',
      paymentStatus: 'unpaid',
      paymentMethod: 'Cash',
      paymentVerificationStatus: 'not_required',
      cashHandoverStatus: 'not_applicable',
      tableId: 'table_3',
      tableLabel: 'Table 3',
      guestCount: 5,
      customerName: 'Family Guest (T3)',
      customerPhone: '',
      items: [
        { itemId: 'item_mutton_karahi', name: 'Mutton Peshawari Karahi', variantName: 'Full (1kg)', quantity: 1, unitPricePkr: 4300, lineTotalPkr: 4300 },
        { itemId: 'item_bbq_malai', name: 'Chicken Malai Boti (Seekh)', variantName: 'Standard', quantity: 3, unitPricePkr: 240, lineTotalPkr: 720 }
      ],
      subtotalPkr: 5020,
      deliveryFeePkr: 0,
      discountPkr: 0,
      taxPkr: 0,
      totalPkr: 5020,
      paidPkr: 0,
      balancePkr: 5020,
      createdAt: new Date(now - 14 * 60000).toISOString(),
      version: 2
    },
    {
      id: 'ord_demo_103',
      orderNumber: 'POS-2014',
      channel: 'counter_pos',
      orderType: 'delivery',
      status: 'dispatched',
      paymentStatus: 'unpaid',
      paymentMethod: 'Cash',
      paymentVerificationStatus: 'not_required',
      cashHandoverStatus: 'with_rider',
      customerName: 'Sanaullah Khan',
      customerPhone: '0345-7721094',
      deliveryAddress: 'Sufi City Block B, House 19',
      riderId: 'rider_bilal',
      riderName: 'Bilal Ahmed',
      riderPhone: '0343-5512001',
      items: [
        { itemId: 'item_ff_pizza', name: 'Dera Special Fajita Pizza', variantName: 'Large', quantity: 1, unitPricePkr: 1450, lineTotalPkr: 1450 },
        { itemId: 'item_ff_zinger', name: 'Crispy Zinger Burger', variantName: 'Standard', quantity: 2, unitPricePkr: 480, lineTotalPkr: 960 }
      ],
      subtotalPkr: 2410,
      deliveryFeePkr: 150,
      discountPkr: 0,
      taxPkr: 0,
      totalPkr: 2560,
      paidPkr: 0,
      balancePkr: 2560,
      createdAt: new Date(now - 24 * 60000).toISOString(),
      version: 3
    }
  ];

  const tables = seed.tables.map((t) =>
    t.id === 'table_3' ? { ...t, status: 'occupied', activeOrderId: 'ord_demo_102', guestCount: 5 } : t
  );

  const riders = [
    { id: 'rider_bilal', uid: 'rider_bilal', name: 'Bilal Ahmed', phone: '0343-5512001', bike: 'Honda CD-70 (MBD-4412)', approvalStatus: 'approved', isOnline: true, dutyStatus: 'on_delivery' },
    { id: 'rider_kamran', uid: 'rider_kamran', name: 'Kamran Ali', phone: '0301-8891234', bike: 'Honda CG-125 (MBD-9021)', approvalStatus: 'approved', isOnline: true, dutyStatus: 'available' }
  ];

  const assignments = [
    {
      id: 'asg_demo_1',
      assignmentId: 'asg_demo_1',
      orderId: 'ord_demo_103',
      orderNumber: 'POS-2014',
      riderId: 'rider_bilal',
      riderName: 'Bilal Ahmed',
      riderPhone: '0343-5512001',
      customerName: 'Sanaullah Khan',
      customerPhone: '0345-7721094',
      deliveryAddress: 'Sufi City Block B, House 19',
      itemsSummary: '1x Dera Special Fajita Pizza (Large), 2x Crispy Zinger Burger',
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
      totalPkr: 2560,
      cashDuePkr: 2560,
      cashCollectedPkr: 0,
      status: 'on_the_way',
      cashHandoverStatus: 'not_applicable',
      version: 2
    },
    {
      id: 'asg_demo_2',
      assignmentId: 'asg_demo_2',
      orderId: 'ord_demo_100',
      orderNumber: 'WEB-4095',
      riderId: 'rider_bilal',
      riderName: 'Bilal Ahmed',
      riderPhone: '0343-5512001',
      customerName: 'Adeel Raza',
      customerPhone: '0312-9011223',
      deliveryAddress: 'Jail Road Near Girls College',
      itemsSummary: '1x Chicken Karahi (Half), 4x Roghni Naan',
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
      totalPkr: 1880,
      cashDuePkr: 1880,
      cashCollectedPkr: 1880,
      status: 'delivered',
      cashHandoverStatus: 'submitted_by_rider',
      version: 4
    }
  ];

  const staff = [
    { id: 'stf_owner', name: 'Owner / Management', email: 'derashanwariresturantfastfood@gmail.com', phone: '0343-0100786', role: 'owner', approvalStatus: 'approved', shift: 'Full Day', salaryPkr: 0 },
    { id: 'stf_counter_1', name: 'Imran Cashier', email: 'counter@derashanwari.local', phone: '0300-1122334', role: 'counter', approvalStatus: 'approved', shift: 'Evening (4PM-2AM)', salaryPkr: 45000 },
    { id: 'stf_waiter_1', name: 'Zeeshan Captain', email: 'waiter@derashanwari.local', phone: '0301-4455667', role: 'waiter', approvalStatus: 'approved', shift: 'Evening (4PM-2AM)', salaryPkr: 32000 },
    { id: 'stf_kitchen_1', name: 'Ustad Tariq Chef', email: 'kitchen@derashanwari.local', phone: '0345-7788990', role: 'kitchen', approvalStatus: 'approved', shift: 'Evening (4PM-2AM)', salaryPkr: 65000 }
  ];

  const expenses = [
    { id: 'exp_1', title: 'Fresh Chicken Supply (25kg)', category: 'Raw Meat', amountPkr: 17000, note: 'Morning wholesale delivery', createdAt: new Date(now - 4 * 3600000).toISOString() },
    { id: 'exp_2', title: 'Charcoal & Gas Refill', category: 'Utilities & Fuel', amountPkr: 4500, note: 'BBQ pit & tandoor', createdAt: new Date(now - 2 * 3600000).toISOString() }
  ];

  return {
    settings: seed.settings,
    tables,
    menuItems: seed.menuItems,
    inventory: seed.inventory,
    orders,
    riders,
    assignments,
    staff,
    expenses,
    dailyDeals: [],
    attendance: [],
    auditLogs: []
  };
}
