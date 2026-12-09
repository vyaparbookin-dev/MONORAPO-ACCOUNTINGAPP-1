import { getBusinessMode } from '../constant/businessMode.js';

/**
 * Unified Business-Model Sidebar Menu Builder
 * Shared by Web (`apps/web`) and Desktop (`apps/desktop`) so that for any
 * active company / business model, both platforms render the exact same menu
 * items, routes, and order with zero duplicates and zero missing core pages.
 */

const BASE_ROLES_ALL = ['admin', 'manager', 'cashier'];
const BASE_ROLES_MGMT = ['admin', 'manager'];
const BASE_ROLES_ADMIN = ['admin'];

const pushUnique = (list, seenHrefs, item) => {
  if (!item || !item.href) return;
  const normalizedHref = String(item.href).trim().replace(/\/+$/, '') || '/';
  if (seenHrefs.has(normalizedHref)) return;
  seenHrefs.add(normalizedHref);
  list.push({ ...item, href: normalizedHref });
};

export const getBusinessSidebarMenu = (company) => {
  const mode = getBusinessMode(company);
  const items = [];
  const seen = new Set();
  const add = (item) => pushUnique(items, seen, item);

  // Genuine consistent core labels so no business vertical feels "stripped" or minus,
  // while specialized vertical operational hubs remain cleanly accessible where applicable.
  const billingLabel = mode.isBanquet
    ? '🎉 Event Bookings & Bills'
    : '🧾 Bills & Invoices';

  const posLabel = mode.isRestaurant
    ? '⚡ Table KOT & Fast POS'
    : mode.isGamezone
      ? '⚡ Recharge & Fast POS'
      : '⚡ Fast POS';

  const inventoryLabel = mode.isRestaurant
    ? '🥘 Recipe BOM & Stock'
    : mode.isGamezone
      ? '🎁 Prize & Token Inventory'
      : '📦 Inventory & Stock';

  const partyLabel = '👥 Parties & Khata';

  const quotationLabel = '📝 Quotations & Estimates';

  const expenseLabel = '💸 Expenses';

  const staffLabel = '👥 Staff Attendance & Pagar';

  // 1. Primary Overview & Fast Entry
  add({ iconKey: 'Home', label: '📊 डैशबोर्ड (Dashboard)', href: '/dashboard', color: 'text-blue-600', roles: BASE_ROLES_ALL });

  // Vertical-specific Operational Hubs near the top
  if (mode.isGamezone) {
    add({ iconKey: 'Bot', label: '🕹️ RFID & PS5 Arena Hub', href: '/gamezone-operations', color: 'text-cyan-400', roles: BASE_ROLES_ALL });
  }
  if (mode.isBanquet || mode.isRestaurant) {
    add({ iconKey: 'Building2', label: '🏰 बैंक्वेट हॉल व इवेंट्स (Hub)', href: '/banquet', color: 'text-amber-500', roles: BASE_ROLES_ALL });
  }

  add({ iconKey: 'ShoppingCart', label: posLabel, href: '/fast-pos', color: 'text-amber-500', roles: BASE_ROLES_ALL });
  add({ iconKey: 'Mic', label: '🎙️ AI वॉइस Hub (Bill / Quote / Khata)', href: '/voice-assistant', color: 'text-purple-400', roles: BASE_ROLES_ALL });

  // 2. Sales, B2B, Quotations & Returns
  add({ iconKey: 'FileText', label: billingLabel, href: '/billing', color: 'text-green-500', roles: BASE_ROLES_ALL });

  if (mode.isHardware || mode.isElectronics || mode.isGeneral || mode.isGarments || mode.isKirana || mode.isPharma || mode.isJewellery) {
    add({ iconKey: 'Briefcase', label: '🏢 B2B GST Invoices', href: '/billing/b2b', color: 'text-blue-500', roles: BASE_ROLES_MGMT });
  }

  if (!mode.isGamezone) {
    add({ iconKey: 'Receipt', label: quotationLabel, href: '/quotations', color: 'text-orange-500', roles: BASE_ROLES_MGMT });
  }

  // 3. Inventory, Purchases, Batch/Dimensions & Godown Transfers
  add({ iconKey: 'Package', label: inventoryLabel, href: '/inventory', color: 'text-purple-500', roles: BASE_ROLES_MGMT });
  add({ iconKey: 'Inbox', label: '📥 Purchase Entry (खरीद)', href: '/inventory/purchase', color: 'text-teal-400', roles: BASE_ROLES_MGMT });

  if (mode.isHardware) {
    add({ iconKey: 'PenTool', label: '📐 Dimensions & Cut-Loss Batch', href: '/inventory/batch', color: 'text-orange-600', roles: BASE_ROLES_MGMT });
    add({ iconKey: 'ArrowRightLeft', label: '🚚 गोदाम ट्रांसफर (Godown Transfer)', href: '/inventory/transfer', color: 'text-amber-500', roles: BASE_ROLES_MGMT });
  } else if (mode.isPharma) {
    add({ iconKey: 'ShieldCheck', label: '💊 Medicine Batch & Expiry', href: '/inventory/batch', color: 'text-rose-500', roles: BASE_ROLES_MGMT });
  } else if (mode.isElectronics) {
    add({ iconKey: 'Smartphone', label: '🔍 Serial / IMEI & Warranty', href: '/inventory/batch', color: 'text-cyan-400', roles: BASE_ROLES_MGMT });
  }

  if (mode.isGarments) {
    add({ iconKey: 'BarChart3', label: '📈 Best Seller Matrix', href: '/inventory/analytics', color: 'text-blue-500', roles: BASE_ROLES_MGMT });
  }

  // 4. Parties, Supplier Ledger & Sitewise Tracking
  add({ iconKey: 'Users', label: partyLabel, href: '/parties', color: 'text-blue-400', roles: BASE_ROLES_ALL });

  if (mode.isHardware) {
    add({ iconKey: 'Briefcase', label: '🏭 सप्लायर लेज़र (Supplier Khata)', href: '/reports/supplier-ledger', color: 'text-rose-400', roles: BASE_ROLES_MGMT });
    add({ iconKey: 'Building2', label: '🏗️ साइट-वाइज़ प्रोजेक्ट बिक्री (Sitewise)', href: '/reports/sitewise', color: 'text-amber-400', roles: BASE_ROLES_MGMT });
  }

  if (mode.isGamezone) {
    add({ iconKey: 'ShieldCheck', label: '🏆 VIP Players & Wallets', href: '/membership', color: 'text-teal-400', roles: BASE_ROLES_ALL });
  } else if (mode.isService) {
    add({ iconKey: 'ShieldCheck', label: '👑 VIP Club & Packages', href: '/membership', color: 'text-teal-400', roles: BASE_ROLES_ALL });
  }

  if ((mode.isRestaurant || mode.isKirana || mode.isGarments) && !mode.isHardware) {
    add({ iconKey: 'Gift', label: '🏷️ Offers & Coupons', href: '/coupons', color: 'text-pink-500', roles: BASE_ROLES_MGMT });
  }

  add({ iconKey: 'Gift', label: '📢 WhatsApp ऑफर्स हब', href: '/marketing', color: 'text-emerald-400', roles: BASE_ROLES_ALL });

  // 5. Banking, Expenses, E-Way Bill & Staff
  if (mode.isHardware || mode.isGeneral) {
    add({ iconKey: 'Warehouse', label: '🚚 E-Way Bill & Transport', href: '/reports/eway-bill', color: 'text-indigo-500', roles: BASE_ROLES_ADMIN });
  }

  add({ iconKey: 'Landmark', label: '🏦 Bank & Cash Balances', href: '/banking', color: 'text-cyan-500', roles: BASE_ROLES_MGMT });
  add({ iconKey: 'DollarSign', label: expenseLabel, href: '/expenses', color: 'text-orange-500', roles: BASE_ROLES_MGMT });
  add({ iconKey: 'UserCheck', label: staffLabel, href: '/salary/attendance', color: 'text-emerald-500', roles: BASE_ROLES_MGMT });

  // 6. Accounting Reports & AI Copilot (strictly 1 Balance Sheet + distinct Trial Balance)
  add({ iconKey: 'BarChart3', label: '📈 All Reports Hub', href: '/reports', color: 'text-sky-400', roles: BASE_ROLES_MGMT });
  add({ iconKey: 'DollarSign', label: '📊 Sales & Profit/Loss', href: '/reports/profitloss', color: 'text-emerald-400', roles: BASE_ROLES_ADMIN });
  add({ iconKey: 'Scale', label: '⚖️ तुलन पत्र (Balance Sheet)', href: '/reports/balancesheet', color: 'text-indigo-400', roles: BASE_ROLES_MGMT });
  add({ iconKey: 'Calculator', label: '🧮 तलपट / खाता मिलान (Trial Balance)', href: '/reports/trialbalance', color: 'text-teal-400', roles: BASE_ROLES_MGMT });
  add({ iconKey: 'BookOpen', label: '📖 Day Book Ledger', href: '/reports/daybook', color: 'text-rose-400', roles: BASE_ROLES_ADMIN });
  add({ iconKey: 'FileText', label: '📑 GST Tax Reports', href: '/reports/gst', color: 'text-blue-500', roles: BASE_ROLES_ADMIN });
  add({ iconKey: 'Bot', label: '🤖 AI मुनीम जी Advisor', href: '/ai-advisor', color: 'text-purple-400', roles: BASE_ROLES_ALL });

  return items;
};
