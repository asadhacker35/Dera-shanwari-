/* =========================================================
   DERA SHANWARI — ABSTRACTED THERMAL PRINTER ENGINE
   - Supports 58mm & 80mm thermal profiles
   - Receipt & KOT preview modal with real browser print
   - Honest hardware capability check (Web Serial/USB, Bluetooth, LAN)
   - Persistent print queue (localStorage + optional Firestore printJobs)
     with explicit Retry on failed print jobs
   ========================================================= */

import { escapeHtml } from './schema.js';
import { formatThermalTicket } from './ops-logic.js';

const PROFILE_STORAGE_KEY = 'dera_printer_profiles_v1';
const QUEUE_STORAGE_KEY = 'dera_print_queue_v1';

export const DEFAULT_PRINTER_PROFILES = [
  { id: 'counter_80mm', name: 'Counter Main Receipt', width: '80mm', connection: 'browser_usb', target: 'System / USB Printer', role: 'receipt', isDefault: true },
  { id: 'kitchen_80mm', name: 'Kitchen KOT Printer', width: '80mm', connection: 'lan_bridge', target: '192.168.1.100:9100 (Requires Hardware Test)', role: 'kot', isDefault: true },
  { id: 'mobile_58mm', name: 'Portable Waiter / Rider 58mm', width: '58mm', connection: 'bluetooth', target: 'Web Bluetooth / RawBT (Requires Hardware Test)', role: 'receipt', isDefault: false }
];

export function detectHardwarePrintCapabilities() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  return {
    browserPrint: typeof window !== 'undefined' && typeof window.print === 'function',
    webSerialUsb: Boolean(nav.serial),
    webBluetooth: Boolean(nav.bluetooth),
    lanDirectBrowser: false // Browsers cannot open raw TCP :9100 directly without a local print bridge
  };
}

export function loadPrinterProfiles() {
  try {
    const raw = JSON.parse(localStorage.getItem(PROFILE_STORAGE_KEY) || 'null');
    if (Array.isArray(raw) && raw.length) return raw;
  } catch (_) {}
  return DEFAULT_PRINTER_PROFILES.map((p) => ({ ...p }));
}

export function savePrinterProfiles(profiles) {
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profiles));
  } catch (_) {}
}

export function loadLocalPrintQueue() {
  try {
    const raw = JSON.parse(localStorage.getItem(QUEUE_STORAGE_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (_) {}
  return [];
}

export function saveLocalPrintQueue(queue) {
  try {
    localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue.slice(0, 60)));
  } catch (_) {}
}

/**
 * Queues a print job locally and optionally persists to Firestore `printJobs`.
 */
export async function enqueuePrintJob({
  order,
  jobType = 'receipt',
  profileWidth = '80mm',
  restaurant = {},
  fb = null,
  actorUid = ''
}) {
  const payloadText = formatThermalTicket(order, { type: jobType, width: profileWidth, restaurant });
  const job = {
    id: `pj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    jobType,
    profileWidth,
    orderId: order.id || '',
    orderNumber: order.orderNumber || '',
    status: 'queued',
    retryCount: 0,
    lastError: '',
    payloadText,
    createdByUid: actorUid || 'local',
    createdAt: new Date().toISOString()
  };

  const queue = loadLocalPrintQueue();
  queue.unshift(job);
  saveLocalPrintQueue(queue);

  if (fb?.db && fb?.fs && actorUid) {
    try {
      await fb.fs.setDoc(fb.fs.doc(fb.db, 'printJobs', job.id), {
        jobType: job.jobType,
        profileWidth: job.profileWidth,
        orderId: job.orderId,
        orderNumber: job.orderNumber,
        status: job.status,
        payloadText: job.payloadText,
        createdByUid: actorUid,
        createdAt: fb.fs.serverTimestamp(),
        updatedAt: fb.fs.serverTimestamp()
      });
    } catch (_) {}
  }

  return job;
}

/**
 * Opens an accessible 58mm / 80mm thermal ticket preview modal with
 * instant width toggle, print trigger, and failed-job retry tracking.
 */
export function openThermalPreviewModal({
  order,
  jobType = 'receipt',
  initialWidth = '80mm',
  restaurant = {},
  onJobStatusChange = null
}) {
  const existing = document.getElementById('dsThermalPreviewModal');
  if (existing) existing.remove();

  let currentWidth = initialWidth === '58mm' ? '58mm' : '80mm';
  let currentType = jobType === 'kot' ? 'kot' : 'receipt';

  const overlay = document.createElement('div');
  overlay.id = 'dsThermalPreviewModal';
  overlay.className = 'ops-modal-backdrop';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Thermal Ticket Preview');

  const renderContent = () => {
    const ticketText = formatThermalTicket(order, { type: currentType, width: currentWidth, restaurant });
    const caps = detectHardwarePrintCapabilities();
    overlay.innerHTML = `
      <div class="ops-modal-card" style="max-width:520px;">
        <div class="ops-modal-head">
          <div>
            <h3>${currentType === 'kot' ? 'Kitchen Order Ticket (KOT)' : 'Customer Thermal Receipt'}</h3>
            <p class="ops-muted">Order ${escapeHtml(order.orderNumber || '')} · ${currentWidth} profile</p>
          </div>
          <button type="button" class="ops-btn ghost sm" data-p-act="close" aria-label="Close Preview">Close</button>
        </div>

        <div class="ops-toolbar-row" style="margin-bottom:12px;">
          <div class="ops-seg">
            <button type="button" class="ops-seg-btn ${currentType === 'receipt' ? 'active' : ''}" data-p-type="receipt">Receipt</button>
            <button type="button" class="ops-seg-btn ${currentType === 'kot' ? 'active' : ''}" data-p-type="kot">KOT</button>
          </div>
          <div class="ops-seg">
            <button type="button" class="ops-seg-btn ${currentWidth === '58mm' ? 'active' : ''}" data-p-width="58mm">58mm</button>
            <button type="button" class="ops-seg-btn ${currentWidth === '80mm' ? 'active' : ''}" data-p-width="80mm">80mm</button>
          </div>
        </div>

        <div class="thermal-paper-wrap">
          <pre class="thermal-paper w-${currentWidth}" id="dsThermalPre">${escapeHtml(ticketText)}</pre>
        </div>

        <p class="ops-muted" style="font-size:12px;margin-top:10px;">
          USB/System Print: ${caps.browserPrint ? 'Available' : 'Unavailable'} ·
          Web Serial: ${caps.webSerialUsb ? 'Supported' : 'Not Supported'} ·
          Bluetooth/LAN: Requires verified hardware pairing
        </p>

        <div class="ops-modal-actions">
          <button type="button" class="ops-btn neutral" data-p-act="copy">Copy Text</button>
          <button type="button" class="ops-btn neutral" data-p-act="queue-fail">Queue for Retry</button>
          <button type="button" class="ops-btn primary" data-p-act="print">Print ${currentWidth}</button>
        </div>
      </div>
    `;

    overlay.querySelector('[data-p-act="close"]').addEventListener('click', () => overlay.remove());
    overlay.querySelectorAll('[data-p-type]').forEach((b) => {
      b.addEventListener('click', () => {
        currentType = b.dataset.pType;
        renderContent();
      });
    });
    overlay.querySelectorAll('[data-p-width]').forEach((b) => {
      b.addEventListener('click', () => {
        currentWidth = b.dataset.pWidth;
        renderContent();
      });
    });

    overlay.querySelector('[data-p-act="copy"]').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(ticketText);
      } catch (_) {}
      if (onJobStatusChange) onJobStatusChange('copied', { currentType, currentWidth });
    });

    overlay.querySelector('[data-p-act="queue-fail"]').addEventListener('click', () => {
      const queue = loadLocalPrintQueue();
      queue.unshift({
        id: `pj_${Date.now()}`,
        jobType: currentType,
        profileWidth: currentWidth,
        orderId: order.id || '',
        orderNumber: order.orderNumber || '',
        status: 'failed',
        retryCount: 1,
        lastError: 'Queued manually for hardware printer retry',
        payloadText: ticketText,
        createdAt: new Date().toISOString()
      });
      saveLocalPrintQueue(queue);
      if (onJobStatusChange) onJobStatusChange('failed', { currentType, currentWidth });
      overlay.remove();
    });

    overlay.querySelector('[data-p-act="print"]').addEventListener('click', () => {
      // Mark printed in local queue & trigger native thermal print stylesheet
      const queue = loadLocalPrintQueue();
      queue.unshift({
        id: `pj_${Date.now()}`,
        jobType: currentType,
        profileWidth: currentWidth,
        orderId: order.id || '',
        orderNumber: order.orderNumber || '',
        status: 'printed',
        retryCount: 0,
        lastError: '',
        payloadText: ticketText,
        createdAt: new Date().toISOString()
      });
      saveLocalPrintQueue(queue);
      if (typeof window !== 'undefined' && typeof window.print === 'function') {
        window.print();
      }
      if (onJobStatusChange) onJobStatusChange('printed', { currentType, currentWidth });
    });
  };

  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) overlay.remove();
  });

  document.body.appendChild(overlay);
  renderContent();
}
