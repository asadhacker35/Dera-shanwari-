/* =========================================================
   DERA SHANWARI — ENGLISH / URDU (RTL) BILINGUAL DICTIONARY
   ========================================================= */

import { applyDocumentLanguage } from './ui-helpers.js';

export const TRANSLATIONS = {
  en: {
    brandName: 'Dera Shanwari',
    portalTitle: 'Operational Ecosystem',
    customerStore: 'Customer Website',
    adminConsole: 'Admin Console',
    posTerminal: 'Counter + Waiter POS',
    kitchenDisplay: 'Kitchen Display (KDS)',
    riderApp: 'Rider Delivery App',
    signInGoogle: 'Sign in with Google',
    signOut: 'Sign Out',
    languageLabel: 'اردو',
    overview: 'Overview',
    orders: 'Orders',
    payments: 'Payment Proofs',
    tables: 'Tables',
    menu: 'Menu & Deals',
    riders: 'Riders & COD',
    inventory: 'Inventory',
    staff: 'Staff & Shifts',
    finance: 'Expenses & Reports',
    settings: 'Printers & Settings',
    counterMode: 'Counter Mode',
    waiterMode: 'Waiter Mode',
    dineIn: 'Dine-In',
    takeaway: 'Takeaway',
    delivery: 'Delivery',
    whatsappOrder: 'WhatsApp',
    placeOrder: 'Send Order & KOT',
    settleBill: 'Settle Bill',
    releaseTable: 'Release Table',
    printReceipt: 'Print Receipt',
    printKot: 'Print KOT',
    startCooking: 'Start Cooking',
    markReady: 'Mark Ready',
    approvePayment: 'Approve Proof',
    rejectPayment: 'Reject Proof',
    settleCod: 'Verify COD Handover',
    deliveries: 'Deliveries',
    codWallet: 'COD Wallet',
    history: 'History',
    profile: 'Profile',
    goOnline: 'Go Online',
    goOffline: 'Go Offline',
    daylightMode: 'Daylight',
    nightMode: 'Night Mode'
  },
  ur: {
    brandName: 'ڈیرہ شنواری',
    portalTitle: 'ریسٹورنٹ مینجمنٹ سسٹم',
    customerStore: 'کسٹمر ویب سائٹ',
    adminConsole: 'ایڈمن پینل',
    posTerminal: 'کاؤنٹر اور ویٹر پی او ایس',
    kitchenDisplay: 'کچن ڈسپلے (KDS)',
    riderApp: 'رائیڈر ڈیلیوری ایپ',
    signInGoogle: 'گوگل سے سائن ان کریں',
    signOut: 'سائن آؤٹ',
    languageLabel: 'EN',
    overview: 'جائزہ',
    orders: 'آرڈرز',
    payments: 'ادائیگی کی تصدیق',
    tables: 'ٹیبلز',
    menu: 'مینو اور ڈیلز',
    riders: 'رائیڈرز اور کیش',
    inventory: 'اسٹاک اور انوینٹری',
    staff: 'اسٹاف اور حاضری',
    finance: 'اخراجات اور رپورٹس',
    settings: 'پرنٹر اور سیٹنگز',
    counterMode: 'کاؤنٹر موڈ',
    waiterMode: 'ویٹر موڈ',
    dineIn: 'ڈائن ان',
    takeaway: 'ٹیک اوے',
    delivery: 'ہوم ڈیلیوری',
    whatsappOrder: 'واٹس ایپ',
    placeOrder: 'آرڈر اور KOT بھیجیں',
    settleBill: 'بل وصول کریں',
    releaseTable: 'ٹیبل خالی کریں',
    printReceipt: 'رسید پرنٹ کریں',
    printKot: 'KOT پرنٹ کریں',
    startCooking: 'پکانا شروع کریں',
    markReady: 'تیار ہے',
    approvePayment: 'ادائیگی منظور کریں',
    rejectPayment: 'مسترد کریں',
    settleCod: 'کیش وصولی کی تصدیق',
    deliveries: 'ڈیلیوریز',
    codWallet: 'کیش والیٹ',
    history: 'ریکارڈ',
    profile: 'پروفائل',
    goOnline: 'آن لائن ہوں',
    goOffline: 'آف لائن ہوں',
    daylightMode: 'دن کا موڈ',
    nightMode: 'رات کا موڈ'
  }
};

const LANG_KEY = 'dera_ops_lang_v1';

export function getSavedLanguage() {
  try {
    const v = localStorage.getItem(LANG_KEY);
    return v === 'ur' ? 'ur' : 'en';
  } catch (_) {
    return 'en';
  }
}

export function setSavedLanguage(lang) {
  const safe = lang === 'ur' ? 'ur' : 'en';
  try {
    localStorage.setItem(LANG_KEY, safe);
  } catch (_) {}
  applyDocumentLanguage(safe);
  return safe;
}

export function t(key, lang = getSavedLanguage()) {
  return TRANSLATIONS[lang]?.[key] || TRANSLATIONS.en[key] || key;
}
