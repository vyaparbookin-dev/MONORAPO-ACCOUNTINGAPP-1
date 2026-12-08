/**
 * Shared Category -> Group (subCategory) -> Brand -> Search helpers
 * Used across Web, Desktop & Mobile PWA Billing & Quotation pickers.
 */

const normStr = (val) => {
  if (!val) return '';
  if (typeof val === 'object') return String(val.name || val.label || '').trim();
  return String(val).trim();
};

export const getProductCategory = (p) => normStr(p?.category);
export const getProductGroup = (p) => normStr(p?.subCategory || p?.sub_category || p?.group || p?.itemGroup);
export const getProductBrand = (p) => normStr(p?.brand || p?.brandName || p?.manufacturer || p?.company);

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
    if (grpLower && grpLower !== 'all' && getProductGroup(p).toLowerCase() !== grpLower) return;
    if (brLower && brLower !== 'all' && getProductBrand(p).toLowerCase() !== brLower) return;
    list.push(getProductCategory(p));
  });
  if (!grpLower && !brLower && Array.isArray(extraCategories)) {
    list.push(...extraCategories);
  }
  return dedupSorted(list);
};

export const extractGroupOptions = (products = [], selectedCategory = '', extraGroups = [], selectedBrand = '') => {
  const catLower = normStr(selectedCategory).toLowerCase();
  const brLower = normStr(selectedBrand).toLowerCase();
  const list = [];
  (products || []).forEach((p) => {
    if (catLower && catLower !== 'all' && getProductCategory(p).toLowerCase() !== catLower) return;
    if (brLower && brLower !== 'all' && getProductBrand(p).toLowerCase() !== brLower) return;
    list.push(getProductGroup(p));
  });
  if (!catLower && !brLower && Array.isArray(extraGroups)) {
    list.push(...extraGroups);
  }
  return dedupSorted(list);
};

export const extractBrandOptions = (products = [], selectedCategory = '', selectedGroup = '', extraBrands = []) => {
  const catLower = normStr(selectedCategory).toLowerCase();
  const grpLower = normStr(selectedGroup).toLowerCase();
  const list = [];
  (products || []).forEach((p) => {
    if (catLower && catLower !== 'all' && getProductCategory(p).toLowerCase() !== catLower) return;
    if (grpLower && grpLower !== 'all' && getProductGroup(p).toLowerCase() !== grpLower) return;
    list.push(getProductBrand(p));
  });
  if (!catLower && !grpLower && Array.isArray(extraBrands)) {
    list.push(...extraBrands);
  }
  return dedupSorted(list);
};

export const filterCatalogProducts = (
  products = [],
  { category = '', group = '', brand = '', search = '', limit = 40 } = {}
) => {
  const catLower = normStr(category).toLowerCase();
  const grpLower = normStr(group).toLowerCase();
  const brLower = normStr(brand).toLowerCase();
  const term = normStr(search).toLowerCase();

  const matches = (products || []).filter((p) => {
    if (catLower && catLower !== 'all' && getProductCategory(p).toLowerCase() !== catLower) return false;
    if (grpLower && grpLower !== 'all' && getProductGroup(p).toLowerCase() !== grpLower) return false;
    if (brLower && brLower !== 'all' && getProductBrand(p).toLowerCase() !== brLower) return false;

    if (term) {
      const hay = [
        p?.name,
        p?.sku,
        p?.barcode,
        getProductBrand(p),
        getProductCategory(p),
        getProductGroup(p),
        p?.hsnCode,
        ...(Array.isArray(p?.aliases) ? p.aliases : []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      const tokens = term.split(/\s+/).filter(Boolean);
      if (!tokens.every((t) => hay.includes(t))) return false;
    }
    return true;
  });

  return limit > 0 ? matches.slice(0, limit) : matches;
};
