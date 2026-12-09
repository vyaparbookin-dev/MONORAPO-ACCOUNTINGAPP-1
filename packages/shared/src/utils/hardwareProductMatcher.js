// ============================================================================
// SIZE-AWARE, BRAND-AWARE PLUMBING & HARDWARE PRODUCT MATCHER
// Prevents matching wrong pipe sizes (e.g. 1" vs 1 1/2" vs 4"), wrong material
// (SWR vs CPVC vs UPVC), or wrong fittings (Elbow vs Tee vs Brass Elbow).
// Also returns top similar catalog candidates with all brand rates for UI pickers.
// Pure JS utility shared across Backend, Web, Desktop, and Mobile PWA.
// ============================================================================

const DEVANAGARI_DIGITS_MAP = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
  "५": "5", "६": "6", "७": "7", "८": "8", "९": "9"
};

const PIPE_STANDARDS = ["cpvc", "upvc", "swr", "pvc", "gi", "hdpe", "mdpe"];

const FITTING_TYPES = [
  "half bend",
  "brass elbow",
  "brass tee",
  "nahani trap",
  "p trap",
  "flush valve",
  "solvent",
  "teflon",
  "end cap",
  "pipe",
  "elbow",
  "bend",
  "socket",
  "coupler",
  "tee",
  "bush",
  "mta",
  "fta",
  "clip",
  "nail",
  "trap",
  "cap",
  "valve"
];

// Equivalence map between metric MM and Imperial Inch sizes commonly used interchangeably in Indian hardware stores
const MM_TO_INCH_EQUIV = {
  "15mm": ["0.5"],
  "20mm": ["0.5", "0.75"],
  "25mm": ["0.75", "1"],
  "32mm": ["1", "1.25"],
  "40mm": ["1.25", "1.5"],
  "50mm": ["1.5", "2"],
  "63mm": ["2"],
  "75mm": ["2.5", "3"],
  "90mm": ["3"],
  "110mm": ["4"],
  "160mm": ["6"]
};

const INCH_TO_MM_EQUIV = {
  "0.5": ["15mm", "20mm"],
  "0.75": ["20mm", "25mm"],
  "1": ["25mm", "32mm"],
  "1.25": ["32mm", "40mm"],
  "1.5": ["40mm", "50mm"],
  "2": ["50mm", "63mm"],
  "2.5": ["75mm"],
  "3": ["75mm", "90mm"],
  "4": ["110mm"],
  "6": ["160mm"]
};

const SYNONYM_EQUIV = {
  socket: ["coupler"],
  coupler: ["socket"],
  bend: ["elbow"],
  clip: ["clamp", "saddle", "kaju", "uclip"],
  clamp: ["clip", "saddle"],
  teflon: ["thread", "seal"],
  solvent: ["cement", "adhesive", "solution"],
  nail: ["killa", "khilla", "fastener"]
};

/**
 * Normalize Hindi/Hinglish hardware & plumbing names and dimensions cleanly.
 */
export function normalizeHardwareName(input = "") {
  let s = String(input || "")
    .replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS_MAP[d] ?? d)
    .toLowerCase()
    .trim();

  if (!s) return "";

  s = s
    .replace(/u[\s\-]*pvc|यूपीवीसी/g, " upvc ")
    .replace(/c[\s\-]*pvc|सीपीवीसी/g, " cpvc ")
    .replace(/एसडब्ल्यूआर|s\.?w\.?r\.?/g, " swr ")
    .replace(/जीआई|g\.?i\.?/g, " gi ")
    .replace(/ब्रास\s*(?:एल्बो|एलबो)/g, " brass elbow ")
    .replace(/ब्रास\s*टी/g, " brass tee ")
    .replace(/ब्रास/g, " brass ")
    .replace(/हाप\s*बेन्ड|हाफ\s*बेन्ड|हाप\s*बैंड|हाफ\s*बैंड|half\s*bend/g, " half bend ")
    .replace(/नहनी\s*(?:टेप|ट्रेप|ट्रैप|टैप)|नाहनी\s*(?:टेप|ट्रेप|ट्रैप|टैप)|नहनीटेप|नहनीट्रेप|nahani\s*trap/g, " nahani trap ")
    .replace(/(?:p|पी)[\s\-]*(?:टेप|ट्रेप|ट्रैप|trap)(?:\s*(?:साइफन|साईफन|siphon))?/g, " p trap ")
    .replace(/साइफन|साईफन|siphon/g, " trap ")
    .replace(/पाइप|पाईप/g, " pipe ")
    .replace(/एल्बो|एलबो/g, " elbow ")
    .replace(/बेन्ड|बैंड|बेंड/g, " bend ")
    .replace(/साकेट|सॉकेट|कपलर/g, " socket ")
    .replace(/बुस|बुश/g, " bush ")
    .replace(/काजु\s*क्लीप|काजू\s*क्लीप|काजुक्लीप|काजूक्लिप|क्लीप|क्लिप/g, " clip ")
    .replace(/सेफलान\s*टेप|सेफलॉन\s*टेप|टेफलोन\s*टेप|तेफलोन\s*टेप|teflon\s*tape/g, " teflon tape ")
    .replace(/सालवेंट(?:\s*(?:सिमेंट|सीमेंट))?|साल्वेंट(?:\s*(?:सिमेंट|सीमेंट))?|सॉल्वेंट(?:\s*(?:सिमेंट|सीमेंट))?|solvent\s*cement/g, " solvent ")
    .replace(/स्टील\s*खिल्ल[ा]?|खिल्ला|खिल्ल|किल्ला/g, " steel nail ")
    .replace(/फ्लस\s*वाल|फ्लश\s*वाल्व|फ्लसवाल|flush\s*cock/g, " flush valve ")
    .replace(/केप|कैप|एंड\s*कैप/g, " end cap ")
    .replace(/एमटीए|m\.?t\.?a\.?/g, " mta ")
    .replace(/एफटीए|f\.?t\.?a\.?/g, " fta ")
    .replace(/(?:^|\s)टी(?=\s|$|\d|x|")/g, " tee ")
    .replace(/\b(?:singale|singal|singel|सिंगल)\b/gi, " single ")
    .replace(/\b(?:dabble|dabal|doubel|डबल)\b/gi, " double ")
    .replace(/\b(?:dore|doar|डोर)\b/gi, " door ")
    .replace(/\b(?:elbo|एल्बो)\b/gi, " elbow ")
    .replace(/\b(?:saket|soket|साकेट)\b/gi, " socket ")
    .replace(/\b(?:reducor|ridusar|रिड्यूसर)\b/gi, " reducer ");

  // Fractional Hindi & written fractions -> canonical decimal numbers
  s = s
    .replace(/डेढ़|डेढ/g, " 1.5 ")
    .replace(/सवा/g, " 1.25 ")
    .replace(/ढाई|अढ़ाई/g, " 2.5 ")
    .replace(/पौना/g, " 0.75 ")
    .replace(/आधा/g, " 0.5 ")
    .replace(/(\d+)\s*[-–]?\s*1\s*\/\s*2/g, (_, whole) => ` ${parseFloat(whole) + 0.5} `)
    .replace(/(\d+)\s*[-–]?\s*1\s*\/\s*4/g, (_, whole) => ` ${parseFloat(whole) + 0.25} `)
    .replace(/(\d+)\s*[-–]?\s*3\s*\/\s*4/g, (_, whole) => ` ${parseFloat(whole) + 0.75} `)
    .replace(/(?<![\d.])1\s*\/\s*2\b/g, " 0.5 ")
    .replace(/(?<![\d.])1\s*\/\s*4\b/g, " 0.25 ")
    .replace(/(?<![\d.])3\s*\/\s*4\b/g, " 0.75 ");

  // Convert plumbing inch notation cleanly while separating reducers like `1 x 0.5`
  s = s
    .replace(/["'″]/g, " ")
    .replace(/\b(?:inch(?:es)?|inchi|इंच|इंची)\b/gi, " ")
    .replace(/(\d+(?:\.\d+)?)\s*x\s+(?=[a-z])/gi, "$1 ")
    .replace(/(\d+(?:\.\d+)?)\s*[x*×]\s*(\d+(?:\.\d+)?)/gi, "$1 x $2");

  // Clean metric/weight unit suffixes
  s = s
    .replace(/\b(?:ग्राम|grams?|gm|gms)\b/gi, "g")
    .replace(/\b(?:एमएल|ml)\b/gi, "ml")
    .replace(/\b(?:एमएम|mm)\b/gi, "mm")
    .replace(/\b(\d+(?:\.\d+)?)\s+(g|ml|mm|kg|ltr)\b/gi, "$1$2");

  return s.replace(/\s+/g, " ").trim();
}

/**
 * Extract canonical size signature tokens (e.g. ["1.5", "1"] or ["4"] or ["110mm"]).
 */
export function extractDimensions(normStr = "") {
  const dims = [];
  const matches = normStr.match(/\b\d+(?:\.\d+)?(?:g|ml|mm|kg|ltr)?\b/gi) || [];
  for (const m of matches) {
    dims.push(m.toLowerCase());
  }
  return dims;
}

function extractPipeStandard(normStr = "") {
  for (const std of PIPE_STANDARDS) {
    if (new RegExp(`\\b${std}\\b`, "i").test(normStr)) {
      return std;
    }
  }
  return "";
}

function extractFittingType(normStr = "") {
  for (const ft of FITTING_TYPES) {
    if (new RegExp(`\\b${ft.replace(/\s+/g, "\\s+")}\\b`, "i").test(normStr)) {
      return ft;
    }
  }
  return "";
}

function singleDimMatches(rDim, cDim) {
  if (rDim === cDim) return true;
  if (INCH_TO_MM_EQUIV[rDim]?.includes(cDim)) return true;
  if (MM_TO_INCH_EQUIV[rDim]?.includes(cDim)) return true;
  return false;
}

function dimensionsCompatible(rawDims, catDims) {
  if (rawDims.length === 0 || catDims.length === 0) return true;
  if (rawDims.length !== catDims.length) return false;

  const used = new Array(catDims.length).fill(false);
  for (const rd of rawDims) {
    const idx = catDims.findIndex((cd, i) => !used[i] && singleDimMatches(rd, cd));
    if (idx === -1) return false;
    used[idx] = true;
  }
  return true;
}

function getBrandScoreBonus(prod, preferredBrand) {
  if (!preferredBrand || !String(preferredBrand).trim()) return 0;
  const target = String(preferredBrand).toLowerCase().trim();
  const pBrand = String(prod.brand || "").toLowerCase().trim();
  const pName = String(prod.name || "").toLowerCase();
  if (pBrand && (pBrand === target || pBrand.includes(target) || target.includes(pBrand))) {
    return 0.35;
  }
  if (pName.includes(target)) {
    return 0.30;
  }
  return 0;
}

function scoreProductAgainstQuery(normRaw, rawTokens, rawDims, rawStd, rawType, rawHasBrass, prod, preferredBrand = "") {
  const candVariants = [
    prod.name || "",
    ...(Array.isArray(prod.aliases) ? prod.aliases : []),
    prod.brand ? `${prod.brand} ${prod.name || ""}` : ""
  ].filter(Boolean);

  let bestVariantScore = 0;

  for (const variant of candVariants) {
    const normCand = normalizeHardwareName(variant);
    if (!normCand) continue;

    if (normCand === normRaw) {
      return 1.2 + getBrandScoreBonus(prod, preferredBrand);
    }

    const candDims = extractDimensions(normCand);
    const candStd = extractPipeStandard(normCand);
    const candType = extractFittingType(normCand);
    const candHasBrass = /\bbrass\b/.test(normCand);

    // HARD GUARD 1: Material mismatch (SWR != CPVC != UPVC != GI)
    if (rawStd && candStd && rawStd !== candStd) continue;

    // HARD GUARD 2: Brass vs Non-Brass mismatch
    if (rawHasBrass !== candHasBrass && (rawHasBrass || candHasBrass)) continue;

    // HARD GUARD 3: Fitting Type mismatch (e.g. Elbow != Tee, Half Bend != Bend, MTA != FTA)
    // Allow socket<->coupler only
    const typeCompatible = !rawType || !candType || rawType === candType ||
      ((rawType === "socket" && candType === "coupler") || (rawType === "coupler" && candType === "socket"));
    if (!typeCompatible) continue;

    // HARD GUARD 4: Dimension mismatch (1" != 1.5" != 4", 1.5" != 1.5"x1")
    if (!dimensionsCompatible(rawDims, candDims)) continue;

    const candTokens = normCand
      .split(/[\s,._\-/]+/)
      .filter((t) => t && t !== "x" && (t.length >= 2 || /^\d+(?:\.\d+)?$/.test(t)));
    const candSet = new Set(candTokens);

    let hits = 0;
    for (const tok of rawTokens) {
      if (candSet.has(tok) || normCand.includes(tok)) {
        hits++;
      } else if (INCH_TO_MM_EQUIV[tok]?.some((mm) => candSet.has(mm) || normCand.includes(mm))) {
        hits += 0.95;
      } else if (MM_TO_INCH_EQUIV[tok]?.some((inch) => candSet.has(inch))) {
        hits += 0.95;
      } else if (SYNONYM_EQUIV[tok]?.some((syn) => candSet.has(syn) || normCand.includes(syn))) {
        hits += 0.9;
      }
    }

    const recall = hits / rawTokens.length;
    const precision = candTokens.length > 0 ? hits / Math.max(rawTokens.length, candTokens.length) : 0;
    const baseScore = recall * 0.72 + precision * 0.28;

    if (recall >= 0.68 && baseScore > bestVariantScore) {
      bestVariantScore = baseScore;
    }
  }

  if (bestVariantScore === 0) return 0;
  return bestVariantScore + getBrandScoreBonus(prod, preferredBrand);
}

/**
 * Find the safest high-confidence match in `catalog` for `rawItemName`.
 * Honors `options.preferredBrand` when multiple brands carry the same item.
 * Returns `null` rather than guessing a wrong pipe size, material, or fitting!
 */
export function findSmartHardwareMatch(rawItemName, catalog = [], options = {}) {
  if (!rawItemName || !Array.isArray(catalog) || catalog.length === 0) return null;
  const preferredBrand = options?.preferredBrand || "";

  const cleanRaw = String(rawItemName).toLowerCase().trim();
  if (!cleanRaw) return null;

  // 1. Exact or normalized matches (still honor preferredBrand & saved Aliases!)
  const normInputClean = normalizeHardwareName(rawItemName);
  const aliasExactList = catalog.filter((p) => {
    if (!Array.isArray(p.aliases) || p.aliases.length === 0) return false;
    return p.aliases.some((a) => {
      const al = String(a || "").toLowerCase().trim();
      return al === cleanRaw || (normInputClean && normalizeHardwareName(al) === normInputClean);
    });
  });
  if (aliasExactList.length > 0) {
    if (preferredBrand) {
      const brandAlias = aliasExactList.find((p) => getBrandScoreBonus(p, preferredBrand) > 0);
      if (brandAlias) return brandAlias;
    }
    return aliasExactList[0];
  }

  const exactList = catalog.filter((p) => {
    const pName = (p.name || "").toLowerCase().trim();
    if (pName === cleanRaw) return true;
    if (normInputClean && normalizeHardwareName(pName) === normInputClean) return true;
    return false;
  });
  if (exactList.length > 0) {
    if (preferredBrand) {
      const brandExact = exactList.find((p) => getBrandScoreBonus(p, preferredBrand) > 0);
      if (brandExact) return brandExact;
    }
    return exactList[0];
  }

  const normRaw = normalizeHardwareName(rawItemName);
  if (!normRaw) return null;

  const rawDims = extractDimensions(normRaw);
  const rawStd = extractPipeStandard(normRaw);
  const rawType = extractFittingType(normRaw);
  const rawHasBrass = /\bbrass\b/.test(normRaw);

  const rawTokens = normRaw
    .split(/[\s,._\-/]+/)
    .filter((t) => t && t !== "x" && (t.length >= 2 || /^\d+(?:\.\d+)?$/.test(t)));

  if (rawTokens.length === 0) return null;

  let bestScore = 0;
  let bestProd = null;

  for (const prod of catalog) {
    const score = scoreProductAgainstQuery(
      normRaw, rawTokens, rawDims, rawStd, rawType, rawHasBrass, prod, preferredBrand
    );
    if (score > bestScore) {
      bestScore = score;
      bestProd = prod;
    }
  }

  return bestProd;
}

/**
 * Return top similar catalog items + their Brand & Rates for user selection / comparison.
 * Includes Tier 1 (strict size+type matches across all brands) and Tier 2 (related same fitting/material items).
 */
export function findHardwareCandidates(rawItemName, catalog = [], options = {}) {
  if (!rawItemName || !Array.isArray(catalog) || catalog.length === 0) return [];
  const preferredBrand = options?.preferredBrand || "";
  const limit = Number(options?.limit || 8);

  const normRaw = normalizeHardwareName(rawItemName);
  if (!normRaw) return [];

  const rawDims = extractDimensions(normRaw);
  const rawStd = extractPipeStandard(normRaw);
  const rawType = extractFittingType(normRaw);
  const rawHasBrass = /\bbrass\b/.test(normRaw);
  const rawTokens = normRaw
    .split(/[\s,._\-/]+/)
    .filter((t) => t && t !== "x" && (t.length >= 2 || /^\d+(?:\.\d+)?$/.test(t)));

  const scored = [];
  const seenIds = new Set();

  // Tier 1: Strict compatible matches across ALL brands
  for (const prod of catalog) {
    const score = scoreProductAgainstQuery(
      normRaw, rawTokens, rawDims, rawStd, rawType, rawHasBrass, prod, preferredBrand
    );
    if (score > 0) {
      const pid = String(prod._id || prod.id || prod.name);
      seenIds.add(pid);
      scored.push({ product: prod, score });
    }
  }

  // Tier 2: Related products sharing fitting type or material (so similar items & rates always show up)
  if (scored.length < limit) {
    for (const prod of catalog) {
      const pid = String(prod._id || prod.id || prod.name);
      if (seenIds.has(pid)) continue;
      const normCand = normalizeHardwareName(`${prod.brand || ""} ${prod.name || ""}`);
      if (!normCand) continue;
      const candStd = extractPipeStandard(normCand);
      const candType = extractFittingType(normCand);

      // Don't cross standards unless query has no standard
      if (rawStd && candStd && rawStd !== candStd) continue;

      let relScore = 0;
      if (rawType && candType && rawType === candType) relScore += 0.45;
      if (rawStd && candStd && rawStd === candStd) relScore += 0.2;
      if (rawDims.some((rd) => extractDimensions(normCand).some((cd) => singleDimMatches(rd, cd)))) {
        relScore += 0.2;
      }
      if (relScore >= 0.45) {
        relScore += getBrandScoreBonus(prod, preferredBrand) * 0.5;
        seenIds.add(pid);
        scored.push({ product: prod, score: relScore });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.product);
}
