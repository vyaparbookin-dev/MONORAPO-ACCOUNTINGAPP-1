/**
 * Shared Category -> Group (subCategory) -> Brand -> Search helpers
 * Used across Web, Desktop & Mobile PWA Billing & Quotation pickers.
 */

import { findSmartHardwareMatch } from './hardwareProductMatcher';

const normStr = (val) => {
  if (!val) return '';
  if (typeof val === 'object') return String(val.name || val.label || '').trim();
  return String(val).trim();
};

export const getProductCategory = (p) => normStr(p?.category);
export const getProductGroup = (p) => normStr(p?.subCategory || p?.sub_category || p?.group || p?.itemGroup);
export const getProductBrand = (p) => normStr(p?.brand || p?.brandName || p?.manufacturer || p?.company);

const matchesFacet = (actualRaw, selectedRaw, treatGeneralAsEmpty = false) => {
  const sel = normStr(selectedRaw).toLowerCase();
  if (!sel || sel === 'all') return true;
  const act = normStr(actualRaw).toLowerCase();
  if (sel === '__empty__') return !act || (treatGeneralAsEmpty && act === 'general');
  return act === sel;
};

const addCountBucket = (map, rawLabel) => {
  const clean = normStr(rawLabel);
  if (!clean) return;
  const key = clean.toLowerCase();
  const prev = map.get(key);
  if (prev) prev.count += 1;
  else map.set(key, { name: clean, count: 1 });
};

const sortBuckets = (map) =>
  Array.from(map.values()).sort((a, b) => (b.count - a.count) || a.name.localeCompare(b.name));

/**
 * Compute bidirectionally scoped Category, Group (Sub-Category) & Brand options WITH exact live item counts.
 * Choosing a Brand immediately scopes Categories & Groups to that Brand; choosing a Category scopes Groups & Brands.
 */
export const extractScopedFilterCounts = (
  products = [],
  { selectedCategory = '', selectedGroup = '', selectedBrand = '' } = {}
) => {
  const catMap = new Map();
  const grpMap = new Map();
  const brMap = new Map();
  let emptyCategoryCount = 0;
  let emptyGroupCount = 0;
  let emptyBrandCount = 0;
  let totalForCategories = 0;
  let totalForGroups = 0;
  let totalForBrands = 0;

  (products || []).forEach((p) => {
    const cat = getProductCategory(p);
    const grp = getProductGroup(p);
    const br = getProductBrand(p);

    const okCat = matchesFacet(cat, selectedCategory, false);
    const okGrp = matchesFacet(grp, selectedGroup, false);
    const okBr = matchesFacet(br, selectedBrand, true);

    if (okGrp && okBr) {
      totalForCategories += 1;
      if (cat) addCountBucket(catMap, cat);
      else emptyCategoryCount += 1;
    }

    if (okCat && okBr) {
      totalForGroups += 1;
      if (grp) addCountBucket(grpMap, grp);
      else emptyGroupCount += 1;
    }

    if (okCat && okGrp) {
      totalForBrands += 1;
      if (br && br.toLowerCase() !== 'general') addCountBucket(brMap, br);
      else emptyBrandCount += 1;
    }
  });

  return {
    categories: sortBuckets(catMap),
    groups: sortBuckets(grpMap),
    brands: sortBuckets(brMap),
    emptyCategoryCount,
    emptyGroupCount,
    emptyBrandCount,
    totalForCategories,
    totalForGroups,
    totalForBrands
  };
};

const dedupSorted = (values) => {
  const map = new Map();
  values.forEach((v) => {
    const clean = normStr(v);
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!map.has(key)) map.set(key, clean);
  });
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
};

export const extractCategoryOptions = (products = [], extraCategories = [], selectedGroup = '', selectedBrand = '') => {
  const grpLower = normStr(selectedGroup).toLowerCase();
  const brLower = normStr(selectedBrand).toLowerCase();
  const list = [];
  (products || []).forEach((p) => {
    if (!matchesFacet(getProductGroup(p), selectedGroup, false)) return;
    if (!matchesFacet(getProductBrand(p), selectedBrand, true)) return;
    list.push(getProductCategory(p));
  });
  if ((!grpLower || grpLower === 'all') && (!brLower || brLower === 'all') && Array.isArray(extraCategories)) {
    list.push(...extraCategories);
  }
  return dedupSorted(list);
};

export const extractGroupOptions = (products = [], selectedCategory = '', extraGroups = [], selectedBrand = '') => {
  const catLower = normStr(selectedCategory).toLowerCase();
  const brLower = normStr(selectedBrand).toLowerCase();
  const list = [];
  (products || []).forEach((p) => {
    if (!matchesFacet(getProductCategory(p), selectedCategory, false)) return;
    if (!matchesFacet(getProductBrand(p), selectedBrand, true)) return;
    list.push(getProductGroup(p));
  });
  if ((!catLower || catLower === 'all') && (!brLower || brLower === 'all') && Array.isArray(extraGroups)) {
    list.push(...extraGroups);
  }
  return dedupSorted(list);
};

export const extractBrandOptions = (products = [], selectedCategory = '', selectedGroup = '', extraBrands = []) => {
  const catLower = normStr(selectedCategory).toLowerCase();
  const grpLower = normStr(selectedGroup).toLowerCase();
  const list = [];
  (products || []).forEach((p) => {
    if (!matchesFacet(getProductCategory(p), selectedCategory, false)) return;
    if (!matchesFacet(getProductGroup(p), selectedGroup, false)) return;
    const br = getProductBrand(p);
    if (br && br.toLowerCase() !== 'general') list.push(br);
  });
  if ((!catLower || catLower === 'all') && (!grpLower || grpLower === 'all') && Array.isArray(extraBrands)) {
    list.push(...extraBrands);
  }
  return dedupSorted(list);
};

const ALIAS_GROUPS = [
  ['colum', 'column'],
  ['adaptor', 'adapter'],
  ['fitting', 'fittings', 'fiting', 'fitings'],
  ['reducer', 'reducor'],
  ['socket', 'soket'],
  ['coupler', 'cupler'],
  ['elbow', 'elbo', 'elbows'],
  ['pipe', 'pipes'],
  ['bend', 'bends'],
  ['valve', 'valves', 'valv'],
  ['tank', 'tanks'],
  ['motor', 'moter'],
  ['wire', 'wires', 'wayer'],
  ['cable', 'cables', 'kebal'],
  ['switch', 'switches', 'swich'],
  ['cement', 'ciment', 'sement'],
  ['putty', 'putti', 'puti'],
  ['primer', 'primar'],
  ['submersible', 'submercible', 'submersibal'],
  ['brass', 'bras'],
  ['nipple', 'nipal', 'niple'],
  ['union', 'uniyon'],
  ['flange', 'flanj'],
];

const expandTokenVariants = (token) => {
  const variants = new Set([token]);
  const compact = token.replace(/[^a-z0-9\u0900-\u097f]+/gi, '');
  if (compact) variants.add(compact);
  ALIAS_GROUPS.forEach((grp) => {
    if (grp.some((w) => token.includes(w) || w === token)) {
      grp.forEach((w) => {
        variants.add(token.replace(new RegExp(grp.join('|'), 'g'), w));
        variants.add(w);
      });
    }
  });
  return Array.from(variants).filter(Boolean);
};

export const buildSearchHaystack = (p) => {
  const nameRaw = normStr(p?.name).toLowerCase();
  const skuRaw = normStr(p?.sku).toLowerCase();
  const barcodeRaw = normStr(p?.barcode).toLowerCase();
  const catRaw = getProductCategory(p).toLowerCase();
  const grpRaw = getProductGroup(p).toLowerCase();
  const brRaw = getProductBrand(p).toLowerCase();
  const extra = [
    p?.hsnCode,
    p?.unit,
    p?.packing,
    p?.dimensions,
    p?.materialType,
    p?.description,
    p?.supplier,
    ...(Array.isArray(p?.aliases) ? p.aliases : []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const splitUnitGlue = (s) =>
    String(s || '').replace(/(\d)(mm|cm|mtr|meter|m|ft|inch|in|kg|gm|g|ltr|ml|pc|pcs)\b/gi, '$1 $2');
  const catalogRaw = [nameRaw, skuRaw, barcodeRaw, catRaw, grpRaw, brRaw].filter(Boolean).join(' ');
  const fullRaw = [catalogRaw, extra].filter(Boolean).join(' ');
  const dotStripped = fullRaw.replace(/\./g, '');
  const spaced = splitUnitGlue(fullRaw).replace(/[-_/.,()*+"'`]+/g, ' ').replace(/\s+/g, ' ').trim();
  const compact = fullRaw.replace(/[^a-z0-9\u0900-\u097f]+/gi, '');
  const nameDotStripped = nameRaw.replace(/\./g, '');
  const nameSpaced = splitUnitGlue(nameRaw).replace(/[-_/.,()*+"'`]+/g, ' ').replace(/\s+/g, ' ').trim();
  const nameCompact = nameRaw.replace(/[^a-z0-9\u0900-\u097f]+/gi, '');
  const catalogSpaced = splitUnitGlue(catalogRaw).replace(/[-_/.,()*+"'`]+/g, ' ').replace(/\s+/g, ' ').trim();
  const catalogCompact = catalogRaw.replace(/[^a-z0-9\u0900-\u097f]+/gi, '');

  return {
    nameRaw,
    nameDotStripped,
    nameSpaced,
    nameCompact,
    skuRaw,
    barcodeRaw,
    catalogRaw,
    catalogSpaced,
    catalogCompact,
    fullRaw,
    dotStripped,
    spaced,
    compact
  };
};

export const scoreCatalogSearchMatch = (p, search = '', skuSearch = '') => {
  const hay = buildSearchHaystack(p);
  const skuTerm = normStr(skuSearch).toLowerCase();
  let skuBoost = 0;
  if (skuTerm) {
    const skuCompact = skuTerm.replace(/[^a-z0-9]+/gi, '');
    const skuPool = `${hay.skuRaw} ${hay.barcodeRaw} ${normStr(p?.hsnCode).toLowerCase()}`;
    const skuPoolCompact = skuPool.replace(/[^a-z0-9]+/gi, '');
    if (!skuPool.includes(skuTerm) && (!skuCompact || !skuPoolCompact.includes(skuCompact))) {
      return { matched: false, fullMatch: false, score: 0, matchedTokens: 0, totalTokens: 0 };
    }
    skuBoost = hay.skuRaw === skuTerm || hay.barcodeRaw === skuTerm ? 8000 : 1200;
  }

  const term = normStr(search).toLowerCase();
  if (!term) {
    return { matched: true, fullMatch: true, score: skuBoost || 1, matchedTokens: 0, totalTokens: 0 };
  }

  const termSpaced = term
    .replace(/(\d)(mm|cm|mtr|meter|m|ft|inch|in|kg|gm|g|ltr|ml|pc|pcs)\b/gi, '$1 $2')
    .replace(/[-_/.,()*+"'`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const rawTokens = termSpaced.split(/\s+/).filter(Boolean);
  if (rawTokens.length === 0) {
    return { matched: true, fullMatch: true, score: skuBoost || 1, matchedTokens: 0, totalTokens: 0 };
  }

  let matchedTokens = 0;
  let catalogTokenHits = 0;
  let nameTokenHits = 0;
  let nameWordStartHits = 0;
  for (const tok of rawTokens) {
    const variants = expandTokenVariants(tok);
    const hitAnywhere = variants.some(
      (v) => hay.fullRaw.includes(v) || hay.dotStripped.includes(v) || hay.spaced.includes(v) || hay.compact.includes(v)
    );
    if (hitAnywhere) {
      matchedTokens++;
      if (variants.some((v) => hay.catalogRaw.includes(v) || hay.catalogSpaced.includes(v) || hay.catalogCompact.includes(v))) {
        catalogTokenHits++;
      }
      if (variants.some((v) => hay.nameRaw.includes(v) || hay.nameDotStripped.includes(v) || hay.nameSpaced.includes(v) || hay.nameCompact.includes(v))) {
        nameTokenHits++;
        const wordStartRegex = new RegExp(`(?:^|\\s)(?:${variants.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`);
        if (wordStartRegex.test(hay.nameSpaced)) {
          nameWordStartHits++;
        }
      }
    }
  }

  const fullMatch = matchedTokens === rawTokens.length;
  const allInName = nameTokenHits === rawTokens.length;
  const allInCatalog = catalogTokenHits === rawTokens.length;
  const termCompact = term.replace(/[^a-z0-9\u0900-\u097f]+/gi, '');

  let score = skuBoost + matchedTokens * 150 + catalogTokenHits * 100 + nameTokenHits * 160 + nameWordStartHits * 80;
  if (hay.skuRaw === term || hay.barcodeRaw === term) score += 8000;
  if (hay.nameRaw === term || hay.nameSpaced === termSpaced) score += 6500;
  else if (hay.nameRaw.startsWith(term) || hay.nameSpaced.startsWith(termSpaced) || hay.skuRaw.startsWith(term)) score += 5200;
  else if (
    hay.nameRaw.includes(term) ||
    hay.nameSpaced.includes(termSpaced) ||
    (termCompact.length >= 3 && hay.nameCompact.includes(termCompact))
  ) {
    score += 4000;
  }

  if (allInName) score += 2500;
  else if (allInCatalog) score += 1300;
  else if (fullMatch) score += 800;

  return {
    matched: fullMatch,
    fullMatch,
    score,
    matchedTokens,
    totalTokens: rawTokens.length
  };
};

const normalizeFractionSizes = (str) =>
  String(str || '')
    .toLowerCase()
    .replace(/(\d+)\s*[, ]\s*(\d+)\s*\/\s*(\d+)/g, (_, w, n, d) => {
      const den = Number(d);
      return den ? String(Number(w) + Number(n) / den) : `${w} ${n}/${d}`;
    })
    .replace(/\b(\d+)\s*\/\s*(\d+)\b/g, (_, n, d) => {
      const den = Number(d);
      return den ? String(Number(n) / den) : `${n}/${d}`;
    });

const buildFamilySizeMeta = (name) => {
  const normalized = normalizeFractionSizes(name);
  const nums = (normalized.match(/\d+(?:\.\d+)?/g) || []).map((n) => parseFloat(n));
  const family = normalized
    .replace(/["'()[\]*×/\\,;:\-_.]+/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(?:mm|cm|inch|in|ft|mtr|m|kg|gm|g|ltr|ml|pc|pcs|st|nd|rd|th)?\b/gi, ' ')
    .replace(/\b(?:mm|cm|inch|ft|mtr|pcs|pc|ltr|ml)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { family, nums, normalized };
};

export const familySizeCmp = (a, b) => {
  const nameA = String(a?.name || '');
  const nameB = String(b?.name || '');
  const ma = buildFamilySizeMeta(nameA);
  const mb = buildFamilySizeMeta(nameB);
  const famCmp = ma.family.localeCompare(mb.family, undefined, { sensitivity: 'base' });
  if (famCmp !== 0) return famCmp;

  const minLen = Math.min(ma.nums.length, mb.nums.length);
  for (let i = 0; i < minLen; i++) {
    if (ma.nums[i] !== mb.nums[i]) return ma.nums[i] - mb.nums[i];
  }
  if (ma.nums.length !== mb.nums.length) return ma.nums.length - mb.nums.length;

  return nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
};

export const getProductFamilyGroupLabel = (product) => {
  const { family } = buildFamilySizeMeta(product?.name || '');
  return family ? family.toUpperCase() : 'OTHER';
};

export const scoreAndFilterCatalogProducts = (
  products = [],
  { category = '', group = '', brand = '', search = '', skuSearch = '', limit = 40 } = {}
) => {
  const catLower = normStr(category).toLowerCase();
  const grpLower = normStr(group).toLowerCase();
  const brLower = normStr(brand).toLowerCase();
  const hasTextQuery = Boolean(normStr(search) || normStr(skuSearch));

  const baseMatches = (products || []).filter((p) => {
    if (catLower && catLower !== 'all') {
      const pc = getProductCategory(p).toLowerCase();
      if (catLower === '__empty__' ? Boolean(pc) : pc !== catLower) return false;
    }
    if (grpLower && grpLower !== 'all') {
      const pg = getProductGroup(p).toLowerCase();
      if (grpLower === '__empty__' ? Boolean(pg) : pg !== grpLower) return false;
    }
    if (brLower && brLower !== 'all') {
      const pb = getProductBrand(p).toLowerCase();
      if (brLower === '__empty__' ? (Boolean(pb) && pb !== 'general') : pb !== brLower) return false;
    }
    return true;
  });

  if (!hasTextQuery) {
    const sortedBase = [...baseMatches].sort(familySizeCmp);
    const sliced = limit > 0 ? sortedBase.slice(0, limit) : sortedBase;
    return sliced.map((product) => ({ product, fullMatch: false, matchedTokens: 0, totalTokens: 0, score: 0 }));
  }

  const scored = baseMatches.map((p) => ({ product: p, ...scoreCatalogSearchMatch(p, search, skuSearch) }));
  const fullHits = scored
    .filter((x) => x.fullMatch)
    .sort((a, b) => (b.score - a.score) || familySizeCmp(a.product, b.product));

  const totalTokens = scored[0]?.totalTokens || 0;
  const minRequired = totalTokens >= 2 ? Math.max(2, totalTokens - 1) : 1;
  const partialHits = scored
    .filter((x) => !x.fullMatch && x.matchedTokens >= minRequired && (!normStr(skuSearch) || x.score > 0))
    .sort((a, b) => (b.score - a.score) || familySizeCmp(a.product, b.product));

  const combined =
    fullHits.length >= 25 || totalTokens < 2
      ? (fullHits.length > 0 ? fullHits : partialHits)
      : [...fullHits, ...partialHits];

  return limit > 0 ? combined.slice(0, limit) : combined;
};

export const filterCatalogProducts = (products = [], options = {}) =>
  scoreAndFilterCatalogProducts(products, options).map((entry) => entry.product);

const escapeRegex = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const getSearchHighlightParts = (text, query = '') => {
  const source = String(text ?? '');
  const cleanQuery = normStr(query).toLowerCase();
  if (!source || !cleanQuery) {
    return [{ text: source, match: false }];
  }

  const rawTokens = cleanQuery
    .replace(/[-_/.,()*+"'`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 1);

  if (rawTokens.length === 0) {
    return [{ text: source, match: false }];
  }

  const patternSet = new Set();
  for (const tok of rawTokens) {
    const variants = expandTokenVariants(tok);
    for (const v of variants) {
      if (!v) continue;
      patternSet.add(escapeRegex(v));
      if (v.length >= 2 && v.length <= 12 && /^[a-z0-9]+$/i.test(v)) {
        patternSet.add(v.split('').map(escapeRegex).join('[.\\-_\\s]*'));
      }
    }
  }

  const patterns = Array.from(patternSet).sort((a, b) => b.length - a.length);
  if (patterns.length === 0) {
    return [{ text: source, match: false }];
  }

  const regex = new RegExp(`(${patterns.join('|')})`, 'gi');
  const parts = [];
  let lastIndex = 0;
  let m;
  while ((m = regex.exec(source)) !== null) {
    if (m[0].length === 0) {
      regex.lastIndex++;
      continue;
    }
    if (m.index > lastIndex) {
      parts.push({ text: source.slice(lastIndex, m.index), match: false });
    }
    parts.push({ text: m[0], match: true });
    lastIndex = m.index + m[0].length;
  }
  if (lastIndex < source.length) {
    parts.push({ text: source.slice(lastIndex), match: false });
  }
  return parts.length > 0 ? parts : [{ text: source, match: false }];
};

/**
 * Strip brand tokens and optionally swap spec keywords (e.g. '40 sch' -> '80 sch')
 * to match the equivalent item in another brand or pipe schedule cleanly.
 */
export const findBrandOrSpecSubstitute = (item = {}, products = [], options = {}) => {
  const { targetBrand = '', fromSpec = '', toSpec = '', preferredBrand = '' } = options;
  const srcName = normStr(item?.rawName || item?.name);
  if (!srcName || !Array.isArray(products) || products.length === 0) return null;

  let query = srcName;
  const srcBrand = getProductBrand(item);
  if (srcBrand && targetBrand && srcBrand.toLowerCase() !== targetBrand.toLowerCase()) {
    query = query.replace(new RegExp(`\\b${escapeRegex(srcBrand)}\\b`, 'gi'), ' ').trim();
  }

  let pool = products;
  if (targetBrand) {
    const tb = targetBrand.toLowerCase().trim();
    pool = products.filter((p) => {
      const pb = getProductBrand(p).toLowerCase();
      const pn = normStr(p?.name).toLowerCase();
      return pb === tb || pb.includes(tb) || tb.includes(pb) || pn.includes(tb);
    });
    if (pool.length === 0) return null;
  }

  if (toSpec) {
    const cleanTo = normStr(toSpec);
    const cleanFrom = normStr(fromSpec);
    let swapped = query;
    if (cleanFrom && new RegExp(escapeRegex(cleanFrom), 'i').test(swapped)) {
      swapped = swapped.replace(new RegExp(escapeRegex(cleanFrom), 'gi'), ` ${cleanTo} `);
    } else if (/sch\s*[-.]?\s*40|40\s*sch/i.test(swapped) && /80/i.test(cleanTo)) {
      swapped = swapped.replace(/(?:sch\s*[-.]?\s*40|40\s*sch)/gi, ' 80 sch ');
    } else if (/sch\s*[-.]?\s*80|80\s*sch/i.test(swapped) && /40/i.test(cleanTo)) {
      swapped = swapped.replace(/(?:sch\s*[-.]?\s*80|80\s*sch)/gi, ' 40 sch ');
    } else {
      swapped = `${swapped} ${cleanTo}`.trim();
    }

    const toTokens = cleanTo.toLowerCase().split(/\s+/).filter(Boolean);
    const specPool = pool.filter((p) => {
      const hay = `${normStr(p?.name)} ${normStr(p?.subCategory)} ${normStr(p?.sku)}`.toLowerCase();
      return toTokens.every((tk) => hay.includes(tk));
    });

    if (specPool.length > 0) {
      const hit = findSmartHardwareMatch(swapped.replace(/\s+/g, ' ').trim(), specPool, {
        preferredBrand: targetBrand || preferredBrand || srcBrand
      });
      if (hit) return hit;
    }
    return findSmartHardwareMatch(swapped.replace(/\s+/g, ' ').trim(), pool, {
      preferredBrand: targetBrand || preferredBrand || srcBrand
    });
  }

  return findSmartHardwareMatch(query.replace(/\s+/g, ' ').trim() || srcName, pool, {
    preferredBrand: targetBrand || preferredBrand
  });
};
