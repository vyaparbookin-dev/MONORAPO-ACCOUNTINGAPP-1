// ============================================================================
// SIZE-AWARE PLUMBING & HARDWARE PRODUCT MATCHER
// Prevents matching wrong pipe sizes (e.g. 1" vs 1 1/2" vs 4"), wrong material
// (SWR vs CPVC vs UPVC), or wrong fittings (Elbow vs Tee vs Brass Elbow).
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

/**
 * Normalize Hindi/Hinglish hardware & plumbing names and dimensions cleanly.
 */
export function normalizeHardwareName(input = "") {
  let s = String(input || "")
    .replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS_MAP[d] ?? d)
    .toLowerCase()
    .trim();

  if (!s) return "";

  // Hindi material/fitting vocabulary -> canonical English tokens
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
    .replace(/फ्लस\s*वाल|फ्लश\s*वाल्व|फ्लसवाल/g, " flush valve ")
    .replace(/केप|कैप|एंड\s*कैप/g, " end cap ")
    .replace(/एमटीए|m\.?t\.?a\.?/g, " mta ")
    .replace(/एफटीए|f\.?t\.?a\.?/g, " fta ")
    .replace(/(?:^|\s)टी(?=\s|$|\d|x|")/g, " tee ");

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
    .replace(/\b1\s*\/\s*2\b/g, " 0.5 ")
    .replace(/\b1\s*\/\s*4\b/g, " 0.25 ")
    .replace(/\b3\s*\/\s*4\b/g, " 0.75 ");

  // Convert plumbing inch notation: `4"`, `4''`, `4 inch`, `4x Pipe` (trailing x before word), `1.5 x` -> clean numeric dimension
  s = s
    .replace(/["'″]/g, " ")
    .replace(/\b(?:inch(?:es)?|इंच)\b/gi, " ")
    // Standalone `4x` or `1.5 x` followed by word (not another digit!) -> inch size
    .replace(/(\d+(?:\.\d+)?)\s*x\s+(?=[a-z])/gi, "$1 ")
    // Reducer dimension `1 x 0.5` or `3x4` -> `1 x 0.5` spaced consistently
    .replace(/(\d+(?:\.\d+)?)\s*[x*×]\s*(\d+(?:\.\d+)?)/gi, "$1 x $2");

  // Clean units like gram / ml attached cleanly
  s = s
    .replace(/\b(?:ग्राम|grams?|gm|gms)\b/gi, "g")
    .replace(/\b(?:एमएल|ml)\b/gi, "ml")
    .replace(/\b(\d+)\s+(g|ml|mm|kg|ltr)\b/gi, "$1$2");

  return s.replace(/\s+/g, " ").trim();
}

/**
 * Extract canonical sorted size signature tokens (e.g. ["1.5", "1"] or ["4"] or ["50g"]).
 */
export function extractDimensions(normStr = "") {
  const dims = [];
  // Capture numbers (including 50g, 237ml, 110mm, 1.5, 4, 0.5)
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

function dimensionsCompatible(rawDims, catDims) {
  if (rawDims.length === 0 || catDims.length === 0) return true;

  // Compare pure numeric lists cleanly (order-insensitive for reducers like 3x4 vs 4x3, exact count!)
  const sortNums = (arr) => [...arr].sort();
  const rSorted = sortNums(rawDims);
  const cSorted = sortNums(catDims);

  if (rSorted.length === cSorted.length) {
    return rSorted.every((val, i) => val === cSorted[i]);
  }

  // If raw has e.g. ["1"] and catalog has ["1", "0.5"] (reducer), DO NOT treat as same!
  return false;
}

/**
 * Find the safest high-confidence match in `catalog` for `rawItemName`.
 * Returns `null` rather than guessing a wrong pipe size, material, or fitting!
 */
export function findSmartHardwareMatch(rawItemName, catalog = []) {
  if (!rawItemName || !Array.isArray(catalog) || catalog.length === 0) return null;

  const cleanRaw = String(rawItemName).toLowerCase().trim();
  if (!cleanRaw) return null;

  // 1. Exact name or alias match
  const exact = catalog.find((p) => {
    const pName = (p.name || "").toLowerCase().trim();
    if (pName === cleanRaw) return true;
    if (Array.isArray(p.aliases) && p.aliases.some((a) => String(a).toLowerCase().trim() === cleanRaw)) return true;
    return false;
  });
  if (exact) return exact;

  const normRaw = normalizeHardwareName(rawItemName);
  if (!normRaw) return null;

  // Check normalized exact name/alias
  const normExact = catalog.find((p) => {
    if (normalizeHardwareName(p.name) === normRaw) return true;
    if (Array.isArray(p.aliases) && p.aliases.some((a) => normalizeHardwareName(a) === normRaw)) return true;
    return false;
  });
  if (normExact) return normExact;

  const rawDims = extractDimensions(normRaw);
  const rawStd = extractPipeStandard(normRaw);
  const rawType = extractFittingType(normRaw);
  const rawHasBrass = /\bbrass\b/.test(normRaw);

  // Keep meaningful tokens INCLUDING 1-digit sizes! Exclude filler word "x"
  const rawTokens = normRaw
    .split(/[\s,._\-/]+/)
    .filter((t) => t && t !== "x" && (t.length >= 2 || /^\d+$/.test(t)));

  if (rawTokens.length === 0) return null;

  let bestScore = 0;
  let bestProd = null;

  for (const prod of catalog) {
    const candVariants = [prod.name || "", ...(Array.isArray(prod.aliases) ? prod.aliases : [])];

    for (const variant of candVariants) {
      const normCand = normalizeHardwareName(variant);
      if (!normCand) continue;

      const candDims = extractDimensions(normCand);
      const candStd = extractPipeStandard(normCand);
      const candType = extractFittingType(normCand);
      const candHasBrass = /\bbrass\b/.test(normCand);

      // HARD GUARD 1: Material mismatch (SWR != CPVC != UPVC != GI)
      if (rawStd && candStd && rawStd !== candStd) continue;

      // HARD GUARD 2: Brass vs Non-Brass mismatch
      if (rawHasBrass !== candHasBrass && (rawHasBrass || candHasBrass)) continue;

      // HARD GUARD 3: Fitting Type mismatch (e.g. Elbow != Tee, Half Bend != Bend, MTA != FTA)
      if (rawType && candType && rawType !== candType) continue;

      // HARD GUARD 4: Dimension mismatch (1" != 1.5" != 4", 1.5" != 1.5"x1")
      if (!dimensionsCompatible(rawDims, candDims)) continue;

      const candTokens = normCand
        .split(/[\s,._\-/]+/)
        .filter((t) => t && t !== "x" && (t.length >= 2 || /^\d+$/.test(t)));
      const candSet = new Set(candTokens);

      let hits = 0;
      for (const tok of rawTokens) {
        if (candSet.has(tok) || normCand.includes(tok)) {
          hits++;
        }
      }

      const recall = hits / rawTokens.length;
      const precision = candTokens.length > 0 ? hits / Math.max(rawTokens.length, candTokens.length) : 0;
      const combinedScore = recall * 0.7 + precision * 0.3;

      // Require high confidence (>= 0.72) AND at least type or exact all-dim agreement
      if (recall >= 0.72 && combinedScore > bestScore) {
        bestScore = combinedScore;
        bestProd = prod;
      }
    }
  }

  return bestProd;
}
