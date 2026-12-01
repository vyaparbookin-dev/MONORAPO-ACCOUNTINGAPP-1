// ============================================================================
// VOICE PARTY & MULTI-DATE LEDGER PARSER (Hindi, Hinglish & English)
// Pure JavaScript utility — works in Web, Desktop (Electron), Mobile PWA, and Node tests
// ============================================================================

const DEVANAGARI_DIGITS = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
  "५": "5", "६": "6", "७": "7", "८": "8", "९": "9"
};

const HINDI_SMALL_NUMS = {
  "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5,
  "छह": 6, "छः": 6, "छे": 6, "सात": 7, "आठ": 8, "नौ": 9, "दस": 10,
  "ग्यारह": 11, "बारह": 12, "तेरह": 13, "चौदह": 14, "पंद्रह": 15, "पन्द्रह": 15,
  "सोलह": 16, "सत्रह": 17, "अठारह": 18, "उन्नीस": 19, "बीस": 20,
  "इक्कीस": 21, "बाईस": 22, "तेईस": 23, "चौबीस": 24, "पच्चीस": 25,
  "छब्बीस": 26, "सत्ताईस": 27, "सताईस": 27, "अट्ठाईस": 28, "उनतीस": 29,
  "तीस": 30, "इकतीस": 31, "पैंतीस": 35, "चालीस": 40, "पैंतालीस": 45,
  "पचास": 50, "साठ": 60, "सत्तर": 70, "अस्सी": 80, "नब्बे": 90,
  "first": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
  "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10
};

const MONTH_MAP = {
  // Hindi & variants
  "जनवरी": 1, "january": 1, "jan": 1,
  "फरवरी": 2, "फरबरी": 2, "फ़रवरी": 2, "february": 2, "feb": 2,
  "मार्च": 3, "march": 3, "mar": 3,
  "अप्रैल": 4, "अप्रिल": 4, "april": 4, "apr": 4,
  "मई": 5, "may": 5,
  "जून": 6, "june": 6, "jun": 6,
  "जुलाई": 7, "july": 7, "jul": 7,
  "अगस्त": 8, "august": 8, "aug": 8,
  "सितंबर": 9, "सितम्बर": 9, "september": 9, "sept": 9, "sep": 9,
  "अक्टूबर": 10, "अक्तूबर": 10, "october": 10, "oct": 10,
  "नवंबर": 11, "नवम्बर": 11, "november": 11, "nov": 11,
  "दिसंबर": 12, "दिसम्बर": 12, "december": 12, "dec": 12
};

const MONTH_NAMES_ALT = Object.keys(MONTH_MAP)
  .sort((a, b) => b.length - a.length)
  .map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  .join("|");

const SMALL_NUM_WORDS_ALT = Object.keys(HINDI_SMALL_NUMS)
  .sort((a, b) => b.length - a.length)
  .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  .join("|");

export function formatLocalIsoDate(date) {
  const d = date instanceof Date && !isNaN(date.getTime()) ? date : new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function normalizeDevanagariDigits(str = "") {
  return String(str).replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS[ch] ?? ch);
}

/**
 * Convert common spoken Hindi/Hinglish numbers (e.g. "डेढ़ हजार", "साढ़े चार हजार", "15 मार्च", "5k")
 * into clean ASCII numerals while preserving surrounding words.
 */
export function normalizeSpokenHindiText(rawText = "") {
  let text = normalizeDevanagariDigits(String(rawText || "").trim());

  // Remove commas inside formatted numbers: 4,500 -> 4500
  text = text.replace(/(\d),(?=\d{3}\b)/g, "$1");

  // 1. Convert Hindi spoken number immediately preceding a month name -> "पंद्रह मार्च" -> "15 मार्च"
  const spokenDayBeforeMonth = new RegExp(`(^|\\s)(${SMALL_NUM_WORDS_ALT})(?=\\s+(?:${MONTH_NAMES_ALT})(?:\\s|$|,|।))`, "gi");
  text = text.replace(spokenDayBeforeMonth, (m, p1, word) => {
    const val = HINDI_SMALL_NUMS[word.toLowerCase()] ?? HINDI_SMALL_NUMS[word];
    return val ? `${p1}${val}` : m;
  });

  // 2. Spoken scale multipliers ("साढ़े चार हजार", "डेढ़ हजार", "दो हजार पांच सौ", "4 हजार 500", "5k")
  text = text.replace(/(\d+(?:\.\d+)?)\s*k\b/gi, (_, n) => String(Math.round(parseFloat(n) * 1000)));

  // Compound fractional Hindi amounts: डेढ़/ढाई/साढ़े + सौ/हजार/लाख
  const scaleMap = { "सौ": 100, "हजार": 1000, "हज़ार": 1000, "लाख": 100000 };

  text = text.replace(/(?:^|\s)(डेढ़|डेढ)\s+(सौ|हजार|हज़ार|लाख)(?=\s|$|[,।])/gi, (_, _w, sc) => {
    return ` ${Math.round(1.5 * scaleMap[sc])}`;
  });
  text = text.replace(/(?:^|\s)(ढाई|अढ़ाई)\s+(सौ|हजार|हज़ार|लाख)(?=\s|$|[,।])/gi, (_, _w, sc) => {
    return ` ${Math.round(2.5 * scaleMap[sc])}`;
  });
  text = text.replace(
    new RegExp(`(?:^|\\s)(?:साढ़े|साढे)\\s+(\\d+|${SMALL_NUM_WORDS_ALT})\\s+(सौ|हजार|हज़ार|लाख)(?=\\s|$|[,।])`, "gi"),
    (m, numPart, sc) => {
      const base = /^\d+$/.test(numPart)
        ? parseInt(numPart, 10)
        : (HINDI_SMALL_NUMS[numPart.toLowerCase()] ?? HINDI_SMALL_NUMS[numPart] ?? 0);
      if (!base) return m;
      return ` ${Math.round((base + 0.5) * scaleMap[sc])}`;
    }
  );

  // "<number|word> लाख <number|word> हजार <number|word> सौ" handled iteratively top-down
  const replaceScalePhrase = (str, wordRegex, multiplier) => {
    return str.replace(
      new RegExp(`(^|\\s)(\\d+(?:\\.\\d+)?|${SMALL_NUM_WORDS_ALT})\\s+${wordRegex}(?=\\s|$|[,।])`, "gi"),
      (m, lead, numPart) => {
        const base = /^\d/.test(numPart)
          ? parseFloat(numPart)
          : (HINDI_SMALL_NUMS[numPart.toLowerCase()] ?? HINDI_SMALL_NUMS[numPart] ?? 0);
        if (!base) return m;
        return `${lead}${Math.round(base * multiplier)}`;
      }
    );
  };

  text = replaceScalePhrase(text, "(?:लाख|lakh|lac)", 100000);
  text = replaceScalePhrase(text, "(?:हजार|हज़ार|thousand)", 1000);
  text = replaceScalePhrase(text, "(?:सौ|hundred)", 100);

  // Combine adjacent multi-part scale totals: "4000 500" -> "4500", "100000 20000" -> "120000"
  text = text.replace(/\b(\d{4,7})\s+(\d{2,3})\b/g, (m, bigStr, smallStr) => {
    const big = parseInt(bigStr, 10);
    const small = parseInt(smallStr, 10);
    if (big >= 1000 && small < 1000 && big % 1000 === 0) {
      return String(big + small);
    }
    return m;
  });

  // Standalone Hindi small words -> digits when followed by currency or bill keywords
  text = text.replace(
    new RegExp(`(^|\\s)(${SMALL_NUM_WORDS_ALT})(?=\\s+(?:रुपये|रुपए|रुपया|rs|inr|rupees|जमा|बिल|मिला|दिया|भुगतान))`, "gi"),
    (m, p1, word) => {
      const val = HINDI_SMALL_NUMS[word.toLowerCase()] ?? HINDI_SMALL_NUMS[word];
      return val ? `${p1}${val}` : m;
    }
  );

  return text.replace(/\s+/g, " ").trim();
}

/**
 * Infer realistic year if user spoke "15 मार्च" without year
 */
function inferYear(month1To12, day, refDate) {
  const refYear = refDate.getFullYear();
  const refMonth = refDate.getMonth() + 1;
  // If user mentions e.g. "15 दिसंबर" while today is January/February, they mean last year
  if (month1To12 > refMonth + 1) {
    return refYear - 1;
  }
  const candidate = new Date(refYear, month1To12 - 1, day);
  if (candidate.getTime() - refDate.getTime() > 45 * 86400000) {
    return refYear - 1;
  }
  return refYear;
}

/**
 * Extract first Indian/relative date from a text chunk.
 */
export function extractDateFromText(segment = "", referenceDate = new Date()) {
  const text = normalizeSpokenHindiText(segment);
  const ref = referenceDate instanceof Date && !isNaN(referenceDate.getTime()) ? referenceDate : new Date();

  // 1. Relative words
  const relTwo = text.match(/(?:^|\s)(परसों|day before yesterday)(?=\s|$|[,।])/i);
  if (relTwo) {
    const d = new Date(ref);
    d.setDate(d.getDate() - 2);
    return { dateIso: formatLocalIsoDate(d), matchedText: relTwo[1], hasExplicitDate: true };
  }
  const relYest = text.match(/(?:^|\s)(बीता\s*कल|कल|yesterday)(?=\s|$|[,।])/i);
  if (relYest) {
    const d = new Date(ref);
    d.setDate(d.getDate() - 1);
    return { dateIso: formatLocalIsoDate(d), matchedText: relYest[1], hasExplicitDate: true };
  }
  const relToday = text.match(/(?:^|\s)(आज|today)(?=\s|$|[,।])/i);
  if (relToday) {
    return { dateIso: formatLocalIsoDate(ref), matchedText: relToday[1], hasExplicitDate: true };
  }

  // 2. ISO YYYY-MM-DD
  const isoMatch = text.match(/\b(20\d{2})[-\/](\d{1,2})[-\/](\d{1,2})\b/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        dateIso: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
        matchedText: isoMatch[0],
        hasExplicitDate: true
      };
    }
  }

  // 3. DD/MM/YYYY or DD-MM-YYYY or DD.MM.YY
  const dmyFull = text.match(/\b(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})\b/);
  if (dmyFull) {
    const day = parseInt(dmyFull[1], 10);
    const month = parseInt(dmyFull[2], 10);
    let year = parseInt(dmyFull[3], 10);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        dateIso: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
        matchedText: dmyFull[0],
        hasExplicitDate: true
      };
    }
  }

  // 4. "15 मार्च [2025]" or "15th March [2025]"
  const dayMonthRe = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th|तारिख|तारीख)?\\s+(${MONTH_NAMES_ALT})(?:\\s+(20\\d{2}))?(?=\\s|$|[,।/\\-])`, "i");
  const dmMatch = text.match(dayMonthRe);
  if (dmMatch) {
    const day = parseInt(dmMatch[1], 10);
    const monthKey = dmMatch[2].toLowerCase();
    const month = MONTH_MAP[monthKey] || MONTH_MAP[dmMatch[2]];
    const year = dmMatch[3] ? parseInt(dmMatch[3], 10) : inferYear(month, day, ref);
    if (month && day >= 1 && day <= 31) {
      return {
        dateIso: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
        matchedText: dmMatch[0],
        hasExplicitDate: true
      };
    }
  }

  // 5. "March 15 [2025]" or "मार्च 15"
  const monthDayRe = new RegExp(`(?:^|\\s)(${MONTH_NAMES_ALT})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(20\\d{2}))?(?=\\s|$|[,।])`, "i");
  const mdMatch = text.match(monthDayRe);
  if (mdMatch) {
    const monthKey = mdMatch[1].toLowerCase();
    const month = MONTH_MAP[monthKey] || MONTH_MAP[mdMatch[1]];
    const day = parseInt(mdMatch[2], 10);
    const year = mdMatch[3] ? parseInt(mdMatch[3], 10) : inferYear(month, day, ref);
    if (month && day >= 1 && day <= 31) {
      return {
        dateIso: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
        matchedText: mdMatch[0].trim(),
        hasExplicitDate: true
      };
    }
  }

  // 6. Numeric DD/MM without year (must have / and reasonable day/month)
  const dmShort = text.match(/\b(\d{1,2})\/(\d{1,2})\b/);
  if (dmShort) {
    const day = parseInt(dmShort[1], 10);
    const month = parseInt(dmShort[2], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const year = inferYear(month, day, ref);
      return {
        dateIso: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
        matchedText: dmShort[0],
        hasExplicitDate: true
      };
    }
  }

  return { dateIso: formatLocalIsoDate(ref), matchedText: "", hasExplicitDate: false };
}

/**
 * Split full spoken monologue cleanly into logical segments — handles missing punctuation
 * by splitting right before date anchors as well as conjunctions/commas.
 */
function splitLedgerSegments(normalizedText) {
  // Insert explicit boundary markers before common date starts when multiple entries are spoken continuously
  const dateBoundaryRe = new RegExp(
    `(\\s+)(?=(?:\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH_NAMES_ALT})|(?:${MONTH_NAMES_ALT})\\s+\\d{1,2}|\\d{1,2}[\\/\\-\\.]\\d{1,2}(?:[\\/\\-\\.]\\d{2,4})?|आज|बीता\\s*कल|कल|परसों|today|yesterday)(?:\\s|$))`,
    "gi"
  );

  // Protect "आज का", "कल से" etc. — inserting pipe cleanly before date triggers
  const marked = normalizedText.replace(dateBoundaryRe, " | ");

  return marked
    .split(/(?:\s*[|,;।\n]+\s*|\s+(?:और|तथा|फिर|उसके\s+बाद|एवं|and|plus|next)\s+)/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Parse a single date-wise entry chunk into { date, entryType, amount, billNumber, details }.
 */
export function parseSingleLedgerEntrySegment(segment = "", referenceDate = new Date()) {
  const norm = normalizeSpokenHindiText(segment);
  if (!norm) return null;

  // Strip 10-digit phone numbers first so they don't look like amounts
  const withoutPhone = norm.replace(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g, " ").trim();

  // Extract date first
  const dateInfo = extractDateFromText(withoutPhone, referenceDate);
  let remaining = withoutPhone;
  if (dateInfo.matchedText) {
    remaining = remaining.replace(dateInfo.matchedText, " ").trim();
  }

  // Extract explicit Bill/Invoice/Challan/Parchi Number BEFORE extracting currency amount
  let billNumber = "";
  const billNoMatch = remaining.match(
    /(?:बिल\s*(?:नंबर|नं\.?|संख्या|no\.?|#)|bill\s*(?:no\.?|number|#)|invoice\s*(?:no\.?|#)|पर्ची\s*(?:नंबर|नं\.?|no\.?)|चालान\s*(?:नं\.?|no\.?))\s*[:\-]?\s*([A-Za-z0-9\/\-]{1,15})/i
  );
  if (billNoMatch) {
    billNumber = billNoMatch[1].trim();
    remaining = remaining.replace(billNoMatch[0], " ").trim();
  }

  // Determine entryType: 'payment' (credit/jama/paid/received) vs 'bill' (udhar/sale/purchase)
  const paymentCueRe = /(?:जमा|मिला|मिले|मिली|प्राप्त|भुगतान|पेमेंट|दिए|दिया|वसूली|रसीद|receipt|received|paid|payment|jama|vasooli|cash\s*दिया|upi|phonepe|gpay|चेक|cheque)/i;
  const billCueRe = /(?:बिल|उधार|उधारी|खरीद|बिक्री|माल|सामान|खाता|बकाया|bill|invoice|sale|purchase|udhar|dues)/i;

  const hasPaymentCue = paymentCueRe.test(withoutPhone);
  const hasBillCue = billCueRe.test(withoutPhone);

  // Extract monetary amount (prefer number near "रुपये"/"rs"/"राशि"/amount or trailing number)
  let amount = 0;
  const explicitCurrencyMatch =
    remaining.match(/(?:राशि|अमाउंट|amount|₹|rs\.?|inr)\s*[:\-]?\s*(\d+(?:\.\d+)?)/i) ||
    remaining.match(/(\d+(?:\.\d+)?)\s*(?:रुपये|रुपए|रुपया|रु\.?|rs\.?|inr|rupees?)/i);

  if (explicitCurrencyMatch) {
    amount = parseFloat(explicitCurrencyMatch[1]) || 0;
  } else {
    // Fallback: pick numeric token from remaining (usually trailing/standalone amount like "4500")
    const numMatches = [...remaining.matchAll(/\b(\d+(?:\.\d+)?)\b/g)]
      .map((m) => parseFloat(m[1]))
      .filter((n) => !isNaN(n) && n > 0 && n < 100000000);
    if (numMatches.length > 0) {
      amount = numMatches[numMatches.length - 1];
    }
  }

  // Require either a clear entry cue (date + amount, or bill/payment cue + amount)
  if (!amount || amount <= 0) return null;
  if (!dateInfo.hasExplicitDate && !hasPaymentCue && !hasBillCue && !billNumber) return null;

  // If "बिल का भुगतान / बिल जमा 2000" -> payment wins over generic "बिल"
  let entryType = "bill";
  if (hasPaymentCue && !/खरीद\s*बिल|बिक्री\s*बिल|का\s*बिल\s+\d/.test(withoutPhone)) {
    entryType = "payment";
  } else if (hasPaymentCue && !hasBillCue) {
    entryType = "payment";
  }

  // Clean remaining description for ledger `details`
  let cleanNote = remaining
    .replace(new RegExp(`(^|\\s)${amount}(?=\\s|$|[,।])`, "g"), " ")
    .replace(/(?:^|\s)(?:रुपये|रुपए|रुपया|रु\.?|rs\.?|inr|rupees?|राशि|अमाउंट|amount|₹)(?=\s|$|[,।.:])/gi, " ")
    .replace(/^(?:का|की|के|को|में|से|पर|ने|वाला)\s+/gi, "")
    .replace(/\s+(?:का|की|के|को|में|से|पर|ने|वाला)(?=\s|$)/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  let details = "";
  if (entryType === "bill") {
    details = billNumber ? `बिल #${billNumber}` : "बिल (बोलकर दर्ज)";
    if (cleanNote && !/^(?:बिल|bill|उधार|उधारी|राशि)$/i.test(cleanNote)) {
      const sanitized = cleanNote.replace(/^(?:बिल|bill)\s*/i, "").trim();
      if (sanitized) details = billNumber ? `बिल #${billNumber} - ${sanitized}` : sanitized;
    }
  } else {
    details = "जमा / भुगतान (बोलकर दर्ज)";
    if (cleanNote && !/^(?:जमा|भुगतान|पेमेंट|मिला|दिया|किया|भुगतान किया|payment|jama|paid|received)$/i.test(cleanNote)) {
      details = `${cleanNote} (जमा/भुगतान)`;
    }
  }

  return {
    id: `v_entry_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    date: dateInfo.dateIso,
    entryType, // 'bill' | 'payment'
    amount,
    billNumber,
    details,
    rawText: segment.trim()
  };
}

function normalizeNameForMatch(s = "") {
  return String(s || "")
    .toLowerCase()
    .replace(/\b(?:श्री|mr\.?|mrs\.?|shri|ji|जी|भाई|traders|enterprises|store|shop)\b/gi, "")
    .replace(/[^a-z0-9\u0900-\u097f]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function findMatchingExistingParty({ name = "", phone = "" }, existingParties = []) {
  if (!Array.isArray(existingParties) || existingParties.length === 0) return null;

  const cleanPhone = String(phone || "").replace(/\D/g, "").slice(-10);
  if (cleanPhone.length === 10) {
    const byPhone = existingParties.find((p) => {
      const pPhone = String(p.mobileNumber || p.phone || p.mobile || "").replace(/\D/g, "").slice(-10);
      return pPhone && pPhone === cleanPhone;
    });
    if (byPhone) return byPhone;
  }

  const targetName = normalizeNameForMatch(name);
  if (!targetName || targetName.length < 2) return null;

  // Exact normalized match
  const exact = existingParties.find((p) => normalizeNameForMatch(p.name) === targetName);
  if (exact) return exact;

  // StartsWith / high overlap match
  const partial = existingParties.find((p) => {
    const pn = normalizeNameForMatch(p.name);
    return pn.length >= 3 && (pn.includes(targetName) || targetName.includes(pn));
  });
  return partial || null;
}

/**
 * Clean up spoken party info from header segments (segments that aren't date-wise entries).
 */
function extractPartyDetailsFromPrefix(prefixSegments = []) {
  if (!prefixSegments.length) return { name: "", address: "", phone: "", partyType: null };

  const joined = prefixSegments.join(", ");
  let partyType = null;
  if (/(?:सप्लायर|supplier|vendor|विक्रेता|खरीद\s*पार्टी|थोक\s*विक्रेता)/i.test(joined)) {
    partyType = "supplier";
  } else if (/(?:ग्राहक|कस्टमर|customer|खरीदार)/i.test(joined)) {
    partyType = "customer";
  }

  // Extract 10-digit Indian phone number
  let phone = "";
  const phoneMatch = joined.match(/(?:\+?91[\s-]?)?([6-9]\d{4}[\s-]?\d{5})\b/);
  if (phoneMatch) {
    phone = phoneMatch[1].replace(/\D/g, "").slice(-10);
  }

  const cleanSegs = prefixSegments
    .map((seg) =>
      seg
        .replace(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g, " ")
        .replace(/(?:^|\s)(?:मोबाइल\s*(?:नंबर|नं\.?|no\.?)?|फोन\s*(?:नंबर|नं\.?|no\.?)?|mobile\s*(?:no\.?|number)?|phone\s*(?:no\.?|number)?|contact|नंबर)(?=\s|$|[,।.:])/gi, " ")
        .replace(/(?:^|\s)(?:नई\s*पार्टी|नया\s*सप्लायर|नया\s*ग्राहक|नया\s*खाता|पार्टी\s*का\s*नाम|ग्राहक\s*का\s*नाम|सप्लायर\s*का\s*नाम|पार्टी|सप्लायर|ग्राहक|कस्टमर|supplier|customer|new\s*party|party\s*name|नाम)(?=\s|$|[,।.:])/gi, " ")
        .replace(/[:\-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean);

  let name = "";
  let address = "";

  if (cleanSegs.length === 1) {
    const single = cleanSegs[0];
    const addrKeywordMatch = single.match(/^(.*?)\s+(?:पता|address|addr|ग्राम|शहर|city|गाँव|गांव|नगर|निवासी)\s+(.+)$/i);
    if (addrKeywordMatch) {
      name = addrKeywordMatch[1].trim();
      address = addrKeywordMatch[2].trim();
    } else {
      name = single;
    }
  } else if (cleanSegs.length >= 2) {
    name = cleanSegs[0].replace(/^(?:पता|address)\s+/i, "").trim();
    address = cleanSegs
      .slice(1)
      .map((s) => s.replace(/^(?:पता|address|ग्राम|शहर|city|गाँव|गांव)\s+/i, "").trim())
      .filter(Boolean)
      .join(", ");
  }

  return { name, address, phone, partyType };
}

/**
 * Main Entry Point:
 * Parse a spoken Hindi/Hinglish/English monologue into:
 * {
 *   party: { name, phone, address, partyType, matchedParty },
 *   entries: [{ id, date, entryType, amount, billNumber, details, rawText }]
 * }
 */
export function parseVoicePartyLedger(transcript = "", existingParties = [], referenceDate = new Date()) {
  const emptyResult = {
    party: { name: "", phone: "", address: "", partyType: null, matchedParty: null },
    entries: []
  };
  if (!transcript || !String(transcript).trim()) return emptyResult;

  const normalized = normalizeSpokenHindiText(transcript);
  const segments = splitLedgerSegments(normalized);

  const partySegments = [];
  const entries = [];

  for (const seg of segments) {
    const parsedEntry = parseSingleLedgerEntrySegment(seg, referenceDate);
    if (parsedEntry) {
      entries.push(parsedEntry);
    } else {
      partySegments.push(seg);
    }
  }

  const partyInfo = extractPartyDetailsFromPrefix(partySegments);
  const matchedParty = findMatchingExistingParty(partyInfo, existingParties);

  return {
    party: {
      name: partyInfo.name,
      phone: partyInfo.phone,
      address: partyInfo.address,
      partyType: partyInfo.partyType,
      matchedParty
    },
    entries
  };
}
