/**
 * Shared single-source-of-truth classifier & deduplication utilities for
 * Ghar Kharch (Personal / Drawings) vs Shop Kharch (Operating Expenses).
 *
 * Used identically across Web (ExpensesPage), Desktop, and Mobile PWA
 * (MobileVyaparApp) so counts and totals never diverge.
 */

const PERSONAL_CAT_REGEX =
  /घर खर्च|घरेलू|family|personal|राशन|किराना|दवाई|अस्पताल|स्कूल|कॉलेज|फीस|कपड़े|दूध|पेट्रोल|वाहन|गाड़ी|कार|सर्विसिंग|servicing|शॉपिंग/i;

const PERSONAL_TITLE_REGEX =
  /घर खर्च|घरेलू|राशन|किराना|दवाई|अस्पताल|स्कूल|कॉलेज|फीस|कपड़े|दूध|मम्मी|पापा|बच्चे|पेट्रोल|वाहन|गाड़ी|कार|सर्विसिंग|servicing|शॉपिंग/i;

/**
 * Returns true if an expense entry represents Personal / Family / Ghar Kharch (Drawings),
 * and false if it represents Shop / Operating / Business expense.
 */
export function isPersonalGharKharchExpense(e) {
  if (!e || typeof e !== "object") return false;

  const t = String(e.expenseType || e.type || "").trim().toLowerCase();
  const c = String(e.category || "").trim().toLowerCase();
  const tit = String(e.title || e.description || "").trim().toLowerCase();
  const desc = String(e.description || e.notes || "").trim().toLowerCase();
  const mem = String(e.familyMember || e.member || "").trim();
  const memLower = mem.toLowerCase();

  // 1. Staff salary / advance / bonus linked entries are ALWAYS shop operating expenses
  if (
    c === "salary" ||
    c === "स्टाफ सैलरी" ||
    Boolean(e.staffId) ||
    Boolean(e.staffTransactionId) ||
    tit.includes("वेतन भुगतान") ||
    tit.includes("स्टाफ वेतन") ||
    tit.includes("स्टाफ एडवांस") ||
    tit.includes("स्टाफ बोनस")
  ) {
    return false;
  }

  // 2. Vendor / wholesale stock purchases are ALWAYS shop operating expenses
  if (
    t === "vendor" ||
    t === "supplier" ||
    c.includes("खरीद") ||
    c.includes("सप्लायर") ||
    c.includes("वेंडर") ||
    c.includes("व्यापारी") ||
    c.includes("vendor") ||
    tit.includes("सामान खरीद") ||
    tit.includes("माल खरीद") ||
    tit.includes("vendor") ||
    tit.includes("vender") ||
    tit.includes("सप्लायर") ||
    tit.includes("वेंडर") ||
    tit.includes("व्यापारी") ||
    desc.includes("vendor") ||
    desc.includes("vender") ||
    desc.includes("सप्लायर") ||
    desc.includes("वेंडर") ||
    desc.includes("व्यापारी")
  ) {
    return false;
  }

  // 3. Explicit personal / drawings tags
  if (t === "drawings" || t === "ghar_kharch" || t === "personal" || t === "personal_investment") {
    return true;
  }

  // 4. Case-insensitive non-shop/non-admin family member assignment
  if (mem && memLower !== "admin" && memLower !== "shop") {
    return true;
  }

  // 5. Explicit operating / business / shop cues override ambiguous keyword heuristics
  if (
    t === "operating" ||
    t === "business" ||
    c.includes("बिजनेस") ||
    c.includes("मजदूरी") ||
    tit.includes("बिजनेस") ||
    /\b(dukan|shop|store)\b/i.test(tit) ||
    /\b(dukan|shop|store)\b/i.test(desc)
  ) {
    return false;
  }

  return PERSONAL_CAT_REGEX.test(c) || PERSONAL_TITLE_REGEX.test(tit);
}

/**
 * Formats any date value as YYYY-MM-DD in local (IST) calendar time
 * instead of UTC so midnight boundary comparisons match everywhere.
 */
export function toExpenseLocalDateKey(val) {
  if (!val) return "";
  if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
    return val.trim();
  }
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Computes consistent given/received expense totals excluding inflows from spend totals.
 */
export function summarizeExpenseBuckets(list = []) {
  const safe = Array.isArray(list) ? list : [];
  let totalAllGiven = 0;
  let totalShopGiven = 0;
  let totalFamilyGiven = 0;
  let totalFamilyReceived = 0;
  let givenCount = 0;
  let familyGivenCount = 0;
  let shopGivenCount = 0;

  for (const e of safe) {
    if (!e) continue;
    const amt = Number(e.amount) || 0;
    const isReceived = e.transactionFlow === "received";
    const isFamily = isPersonalGharKharchExpense(e);

    if (isReceived) {
      if (isFamily) totalFamilyReceived += amt;
      continue;
    }

    givenCount++;
    totalAllGiven += amt;
    if (isFamily) {
      familyGivenCount++;
      totalFamilyGiven += amt;
    } else {
      shopGivenCount++;
      totalShopGiven += amt;
    }
  }

  return {
    totalAllGiven,
    totalShopGiven,
    totalFamilyGiven,
    totalFamilyReceived,
    givenCount,
    familyGivenCount,
    shopGivenCount,
  };
}
