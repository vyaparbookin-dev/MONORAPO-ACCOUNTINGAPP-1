// Smart Voice Order & Inventory Parser
// Layer 1: Hindi/Hinglish numbers + units + Size-aware Hardware Matcher (e.g. 4" tee <-> single tee 110mm) + Saved Aliases
// Layer 2: Returns top matching catalog candidates so user can 1-tap confirm instead of guessing wrong items

import {
  findSmartHardwareMatch,
  findHardwareCandidates,
  normalizeHardwareName,
  getProductBrand,
} from "@repo/shared";

const HINDI_NUMBERS = {
  "आधा": 0.5,
  "पौना": 0.75,
  "एक": 1,
  "वन": 1,
  "one": 1,
  "डेढ़": 1.5,
  "दो": 2,
  "टू": 2,
  "two": 2,
  "ढाई": 2.5,
  "तीन": 3,
  "थ्री": 3,
  "three": 3,
  "चार": 4,
  "फोर": 4,
  "four": 4,
  "पांच": 5,
  "पाँच": 5,
  "फाइव": 5,
  "five": 5,
  "छह": 6,
  "छः": 6,
  "सिक्स": 6,
  "six": 6,
  "सात": 7,
  "सेवन": 7,
  "seven": 7,
  "आठ": 8,
  "एट": 8,
  "eight": 8,
  "नौ": 9,
  "नाइन": 9,
  "nine": 9,
  "दस": 10,
  "टेन": 10,
  "ten": 10,
  "ग्यारह": 11,
  "बारह": 12,
  "तेरह": 13,
  "चौदह": 14,
  "पंद्रह": 15,
  "सोलह": 16,
  "सत्रह": 17,
  "अठारह": 18,
  "उन्नीस": 19,
  "बीस": 20,
  "पच्चीस": 25,
  "तीस": 30,
  "चालीस": 40,
  "पचास": 50,
  "साठ": 60,
  "सत्तर": 70,
  "अस्सी": 80,
  "नब्बे": 90,
  "सौ": 100,
  "डेढ़ सौ": 150,
  "दो सौ": 200,
  "ढाई सौ": 250,
  "तीन सौ": 300,
  "चार सौ": 400,
  "पांच सौ": 500,
  "हजार": 1000
};

const UNIT_MAP = {
  "किलो": "kg",
  "केलो": "kg",
  "किलोग्राम": "kg",
  "kg": "kg",
  "kilo": "kg",
  "ग्राम": "gm",
  "gm": "gm",
  "gram": "gm",
  "लीटर": "ltr",
  "लिटर": "ltr",
  "ltr": "ltr",
  "liter": "ltr",
  "litre": "ltr",
  "प्लेट": "plate",
  "plate": "plate",
  "plt": "plate",
  "पैकेट": "packet",
  "पाकेट": "packet",
  "पॉकेट": "packet",
  "packet": "packet",
  "pkt": "packet",
  "pack": "packet",
  "पीस": "pcs",
  "नग": "pcs",
  "दाना": "pcs",
  "pcs": "pcs",
  "pc": "pcs",
  "nag": "pcs",
  "piece": "pcs",
  "pieces": "pcs",
  "बोतल": "bottle",
  "bottle": "bottle",
  "btl": "bottle",
  "डिब्बा": "box",
  "बॉक्स": "box",
  "box": "box",
  "दर्जन": "dozen",
  "dozen": "dozen",
  "मीटर": "meter",
  "meter": "meter",
  "mtr": "meter",
  "बोरी": "bag",
  "बैग": "bag",
  "कट्टा": "bag",
  "bag": "bag",
  "लेंथ": "pcs",
  "length": "pcs",
  "पाइप": "pcs"
};

const QTY_UNIT_WORDS = Object.keys(UNIT_MAP)
  .filter((u) => !["पाइप"].includes(u))
  .sort((a, b) => b.length - a.length)
  .map((u) => u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  .join("|");

export function levenshteinDistance(s1, s2) {
  const a = String(s1 || "").toLowerCase().trim();
  const b = String(s2 || "").toLowerCase().trim();
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const matrix = [];
  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;

  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1
        );
      }
    }
  }
  return matrix[b.length][a.length];
}

export function calculateSimilarity(query, target) {
  const q = String(query || "").toLowerCase().trim();
  const t = String(target || "").toLowerCase().trim();
  if (!q || !t) return 0;
  if (q === t) return 1;
  if (t.includes(q)) return 0.85 + (q.length / t.length) * 0.15;
  if (q.includes(t)) return 0.80 + (t.length / q.length) * 0.15;

  const qWords = q.split(/\s+/);
  const tWords = t.split(/\s+/);
  let matchedTokens = 0;
  for (const qw of qWords) {
    if (qw.length > 1 && tWords.some((tw) => tw.includes(qw) || qw.includes(tw))) {
      matchedTokens++;
    }
  }
  const tokenScore = matchedTokens / Math.max(qWords.length, tWords.length);
  if (tokenScore > 0.6) return 0.75 + tokenScore * 0.2;

  const dist = levenshteinDistance(q, t);
  const maxLen = Math.max(q.length, t.length);
  return Math.max(1 - dist / maxLen, tokenScore * 0.8);
}

/**
 * Layer 1+2 Product Matcher:
 * 1) Saved Product Aliases (exact or normalized)
 * 2) Hardware Size-Aware Matcher (4" <-> 110mm, typos like singale <-> single, Hindi terms)
 * 3) Fuzzy Levenshtein fallback ONLY when query has no conflicting pipe dimensions
 * Plus returns Top 5 Inventory Candidates so user can 1-tap confirm!
 */
export function findBestProductMatch(rawName, inventoryList = [], options = {}) {
  if (!rawName || !Array.isArray(inventoryList) || inventoryList.length === 0) {
    return { matchedProduct: null, score: 0, isMatch: false, matchSource: "none", candidates: [] };
  }

  const preferredBrand = options?.preferredBrand || "";
  const cleanRaw = String(rawName).toLowerCase().trim();
  const normRaw = normalizeHardwareName(rawName);

  // Check if explicit Alias exists
  const aliasHit = inventoryList.find((p) =>
    Array.isArray(p.aliases) &&
    p.aliases.some((al) => {
      const s = String(al || "").toLowerCase().trim();
      return s === cleanRaw || (normRaw && normalizeHardwareName(s) === normRaw);
    })
  );

  // Layer 1: Smart Hardware Match (Inch <-> MM + Material + Fitting Guards + Preferred Brand)
  const smartMatch = findSmartHardwareMatch(rawName, inventoryList, { preferredBrand });
  const candidates = findHardwareCandidates(rawName, inventoryList, { preferredBrand, limit: 6 });

  if (aliasHit) {
    return {
      matchedProduct: aliasHit,
      score: 100,
      isMatch: true,
      matchSource: "alias",
      candidates: [aliasHit, ...candidates.filter((c) => String(c._id || c.id) !== String(aliasHit._id || aliasHit.id))].slice(0, 6)
    };
  }

  if (smartMatch) {
    return {
      matchedProduct: smartMatch,
      score: 92,
      isMatch: true,
      matchSource: "hardware-rule",
      candidates
    };
  }

  // Fallback fuzzy match ONLY for non-hardware/general items without numeric sizes
  const hasDimDigits = /\d/.test(normRaw);
  const cleanQuery = cleanRaw.replace(/[^\w\s\u0900-\u097F]/gi, " ").trim();
  let bestMatch = null;
  let highestScore = 0;

  if (!hasDimDigits) {
    for (const prod of inventoryList) {
      const prodName = prod.name || prod.productName || "";
      const score = calculateSimilarity(cleanQuery, prodName);
      if (score > highestScore) {
        highestScore = score;
        bestMatch = prod;
      }
    }
  }

  const isMatch = !hasDimDigits && highestScore >= 0.48;
  return {
    matchedProduct: isMatch ? bestMatch : null,
    score: isMatch ? Math.round(highestScore * 100) : 0,
    isMatch,
    matchSource: isMatch ? "fuzzy" : "none",
    candidates
  };
}

/**
 * Parse a single spoken/typed item chunk cleanly without mistaking leading pipe sizes
 * like `4" tee`, `4 inch tee`, `110 mm tee`, `1/2" elbow` for Quantity!
 */
export function parseSingleItemText(textChunk, inventoryList = [], options = {}) {
  let text = String(textChunk || "").trim();
  if (!text) return null;

  let quantity = 1;
  let unit = "pcs";
  let rate = 0;

  // 1. Extract Price at end ("250 रुपये", "₹50", "@ 120", "120 का")
  const priceRegex = /(?:₹|rs\.?|inr|rate|रुपये|रुपए|वाले|वाला|का|at|@)\s*(\d+(?:\.\d+)?)\s*(?:₹|rs\.?|inr|रुपये|रुपए)?$/i;
  const priceMatch = text.match(priceRegex);
  if (priceMatch && priceMatch[1]) {
    const possiblePrice = parseFloat(priceMatch[1]);
    if (possiblePrice > 0) {
      rate = possiblePrice;
      text = text.substring(0, priceMatch.index).trim();
    }
  } else {
    const bareEndingCurrency = text.match(/\s+(\d+(?:\.\d+)?)\s*(?:₹|rs\.?|inr|रुपये|रुपए)$/i);
    if (bareEndingCurrency && bareEndingCurrency[1]) {
      rate = parseFloat(bareEndingCurrency[1]);
      text = text.substring(0, bareEndingCurrency.index).trim();
    }
  }

  const hindiPriceEnding = /(?:ढाई\s*सौ|दो\s*सौ|डेढ़\s*सौ|तीन\s*सौ|चार\s*सौ|पांच\s*सौ|सौ)\s*(?:रुपये|रुपए)?$/i;
  const hpMatch = text.match(hindiPriceEnding);
  if (hpMatch) {
    const cleanHp = hpMatch[0].replace(/\s*(?:रुपये|रुपए)$/i, "").trim();
    const val = HINDI_NUMBERS[cleanHp];
    if (val) {
      rate = val;
      text = text.substring(0, hpMatch.index).trim();
    }
  }

  // 2a. Explicit trailing quantity + unit ("4 inch tee 2 piece", "110mm tee 5 nag")
  const trailingQtyRe = new RegExp(`\\s+(\\d+(?:\\.\\d+)?)\\s*(${QTY_UNIT_WORDS})$`, "i");
  const trailingQtyMatch = text.match(trailingQtyRe);
  if (trailingQtyMatch) {
    quantity = parseFloat(trailingQtyMatch[1]) || 1;
    unit = UNIT_MAP[trailingQtyMatch[2].toLowerCase()] || "pcs";
    text = text.substring(0, trailingQtyMatch.index).trim();
  } else {
    // 2b. Leading quantity ONLY if NOT immediately followed by size spec (", ', inch, mm, cm, mtr, ft, /fraction)
    const leadingSizeGuardRe = /^\d+(?:\.\d+)?\s*(?:["'″]|\/\d|inch|inches|inchi|इंच|इंची|mm|cm|mtr|meter|ft|फुट|mm\b)/i;
    const isLeadingTokenASize = leadingSizeGuardRe.test(text);

    if (!isLeadingTokenASize) {
      const numStartMatch = text.match(/^(\d+(?:\.\d+)?)\s*(?:x\s+)?/i);
      if (numStartMatch) {
        quantity = parseFloat(numStartMatch[1]) || 1;
        text = text.substring(numStartMatch[0].length).trim();
      } else {
        const wordsSplit = text.split(/\s+/);
        const firstTwoWords = wordsSplit.slice(0, 2).join(" ");
        const firstWord = wordsSplit[0];
        if (HINDI_NUMBERS[firstTwoWords] !== undefined && !leadingSizeGuardRe.test(wordsSplit.slice(2).join(" "))) {
          quantity = HINDI_NUMBERS[firstTwoWords];
          text = text.substring(firstTwoWords.length).trim();
        } else if (HINDI_NUMBERS[firstWord] !== undefined && !/^(?:inch|inchi|इंच|इंची|mm|फुट)/i.test(wordsSplit[1] || "")) {
          quantity = HINDI_NUMBERS[firstWord];
          text = text.substring(firstWord.length).trim();
        }
      }

      // Extract Unit after quantity
      const words = text.split(/\s+/);
      if (words.length > 0 && UNIT_MAP[words[0].toLowerCase()]) {
        unit = UNIT_MAP[words[0].toLowerCase()];
        text = words.slice(1).join(" ").trim();
      }
    }
  }

  let rawName = text.replace(/^(?:के|का|की|और|को|में)\s+/i, "").trim();
  rawName = rawName.replace(/\s+(?:के|का|की|और|को)$/i, "").trim();
  if (!rawName) rawName = "आइटम";

  const { matchedProduct, score, isMatch, matchSource, candidates } = findBestProductMatch(rawName, inventoryList, options);

  const finalName = matchedProduct ? matchedProduct.name : rawName;
  const finalUnit = matchedProduct?.unit ? matchedProduct.unit : unit;
  const finalRate = rate > 0 ? rate : Number(matchedProduct?.sellingPrice || matchedProduct?.price || 0);

  return {
    id: `voice_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    rawSpokenText: textChunk,
    name: finalName,
    spokenName: rawName,
    brand: matchedProduct ? getProductBrand(matchedProduct) : "",
    sku: matchedProduct?.sku || "",
    quantity: quantity || 1,
    unit: finalUnit,
    rate: finalRate,
    costPrice: Number(matchedProduct?.costPrice || matchedProduct?.purchasePrice || Math.round(finalRate * 0.75)),
    total: Math.round((quantity || 1) * finalRate),
    category: matchedProduct?.category || "General",
    productId: matchedProduct?._id || matchedProduct?.id || null,
    isMatched: isMatch,
    matchScore: score,
    matchSource,
    matchedInventoryItem: matchedProduct,
    candidates: candidates || [],
    isNewItem: !isMatch,
    autoCreateInInventory: !isMatch
  };
}

export function parseSpeechToItems(transcript, inventoryList = [], options = {}) {
  if (!transcript || !transcript.trim()) return [];

  const raw = transcript.trim();
  const chunks = raw
    .split(/(?:\s+(?:और|तथा|and|plus|फिर|\+|next|dusra|दूसरा)\s+|[,;\n]+)/i)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);

  const items = [];
  for (const chunk of chunks) {
    const parsed = parseSingleItemText(chunk, inventoryList, options);
    if (parsed && parsed.name) {
      items.push(parsed);
    }
  }
  return items;
}
