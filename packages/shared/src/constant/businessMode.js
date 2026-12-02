/**
 * Centralized Business Mode & Industry Resolution Engine
 * Used identically across Web, Desktop, and Mobile so every business model
 * sees the exact same capabilities and sidebar modules across platforms.
 */

export const BUSINESS_MODULE_OPTIONS = [
  { id: 'restaurant', label: 'Restaurant & Cafe', aliases: ['restaurant', 'cafe', 'food', 'dine', 'dhaba', 'bakery', 'sweet', 'canteen'] },
  { id: 'hardware', label: 'Hardware & Electricals', aliases: ['hardwareelectrical', 'hardware', 'electrical', 'electric', 'wire', 'cable', 'switchgear', 'paint', 'sanitary', 'plywood', 'building', 'steel', 'tile', 'marble', 'cement', 'tmt', 'pipe', 'plumbing'] },
  { id: 'gamezone', label: 'Gamezone & FEC', aliases: ['gamezone', 'arcade', 'gaming', 'bowling', 'vr', 'trampoline'] },
  { id: 'supermarket', label: 'Supermarket & Grocery', aliases: ['supermarket', 'grocery', 'kirana', 'fmcg', 'provisions'] },
  { id: 'electronics', label: 'Electronics & Mobile', aliases: ['electronics', 'mobile', 'computer', 'appliance', 'cctv'] },
  { id: 'garments', label: 'Garments & Fashion', aliases: ['garments', 'fashion', 'textile', 'cloth', 'footwear', 'shoe', 'apparel', 'boutique', 'saree', 'readymade'] },
  { id: 'banquet', label: 'Banquet & Events', aliases: ['banquet', 'events', 'hotel', 'wedding', 'party hall', 'resort'] },
  { id: 'pharma', label: 'Pharma & Healthcare', aliases: ['pharma', 'healthcare', 'medical', 'chemist', 'medicine', 'drug'] },
  { id: 'service', label: 'Salon & Services', aliases: ['salon', 'spa', 'beauty', 'parlour', 'service', 'consultant'] },
  { id: 'general', label: 'General Trade', aliases: ['general', 'trading', 'wholesale', 'distribution', 'core', 'multi-industry', 'retail'] }
];

const extractIndustryText = (company) => {
  const parts = [];
  if (company?.industryType) {
    parts.push(typeof company.industryType === 'string' ? company.industryType : (company.industryType?.name || ''));
  }
  if (Array.isArray(company?.businessType)) {
    // Ignore legacy generic fallback 'retail' when industryType already identifies the real vertical
    const filteredBt = company.businessType.filter(
      (b) => !(parts.length > 0 && String(b || '').trim().toLowerCase() === 'retail')
    );
    parts.push(filteredBt.join(' '));
  } else if (company?.businessType) {
    const btStr = typeof company.businessType === 'string' ? company.businessType : (company.businessType?.name || '');
    if (!(parts.length > 0 && btStr.trim().toLowerCase() === 'retail')) {
      parts.push(btStr);
    }
  }
  if (company?.businessDescription) {
    parts.push(String(company.businessDescription));
  }
  return parts.join(' ').trim().toLowerCase() || 'general';
};

export const getCompanyModuleList = (company) => {
  const direct = Array.isArray(company?.modulesEnabled)
    ? company.modulesEnabled
    : Array.isArray(company?.activeModules)
      ? company.activeModules
      : Array.isArray(company?.linkedModules)
        ? company.linkedModules
        : [];

  const normalized = direct
    .map((module) => String(module || '').trim().toLowerCase())
    .filter(Boolean);

  if (normalized.length > 0) {
    return [...new Set(normalized)];
  }

  const ind = extractIndustryText(company);
  const inferred = BUSINESS_MODULE_OPTIONS.filter((option) =>
    option.aliases.some((alias) => ind.includes(alias))
  ).map((option) => option.id);

  return inferred.length > 0 ? [...new Set(inferred)] : [];
};

export const hasLinkedModule = (company, moduleId) => {
  const modules = getCompanyModuleList(company);
  if (!modules.length) return false;
  return modules.includes(String(moduleId).toLowerCase());
};

export const getBusinessMode = (selectedCompany) => {
  const ind = extractIndustryText(selectedCompany);
  const explicitRaw = Array.isArray(selectedCompany?.modulesEnabled)
    ? selectedCompany.modulesEnabled
    : Array.isArray(selectedCompany?.activeModules)
      ? selectedCompany.activeModules
      : Array.isArray(selectedCompany?.linkedModules)
        ? selectedCompany.linkedModules
        : [];
  const explicitModules = explicitRaw.map((m) => String(m || '').trim().toLowerCase()).filter(Boolean);
  const hasExplicitSet = explicitModules.length > 0;
  const moduleList = hasExplicitSet ? [...new Set(explicitModules)] : getCompanyModuleList(selectedCompany);
  const hasExplicit = (id) => moduleList.includes(id);

  // When explicit modulesEnabled were chosen on the company (e.g. ["hardware"]), never let unrelated
  // legacy industry/description keywords (like stale "fmcg"/"retail") inject unselected vertical modules.
  const matchText = hasExplicitSet ? moduleList.join(' ') : ind;

  const isGarments =
    hasExplicit('garments') ||
    matchText.includes('garment') ||
    matchText.includes('textile') ||
    matchText.includes('cloth') ||
    matchText.includes('fashion') ||
    matchText.includes('footwear') ||
    matchText.includes('shoe') ||
    matchText.includes('apparel') ||
    matchText.includes('boutique') ||
    matchText.includes('saree') ||
    matchText.includes('readymade');

  const isHardware =
    hasExplicit('hardware') ||
    hasExplicit('hardwareelectrical') ||
    hasExplicit('electrical') ||
    matchText.includes('hardwareelectrical') ||
    matchText.includes('hardware') ||
    matchText.includes('electrical') ||
    matchText.includes('electric') ||
    matchText.includes('wire') ||
    matchText.includes('switchgear') ||
    matchText.includes('paint') ||
    matchText.includes('sanitary') ||
    matchText.includes('building') ||
    matchText.includes('plywood') ||
    matchText.includes('steel') ||
    matchText.includes('tile') ||
    matchText.includes('marble') ||
    matchText.includes('cement') ||
    matchText.includes('tmt') ||
    matchText.includes('plumbing');

  const isPharma =
    hasExplicit('pharma') ||
    matchText.includes('pharma') ||
    matchText.includes('medical') ||
    matchText.includes('chemist') ||
    matchText.includes('medicine') ||
    matchText.includes('drug') ||
    matchText.includes('healthcare');

  const isKirana =
    hasExplicit('supermarket') ||
    hasExplicit('kirana') ||
    hasExplicit('fmcg') ||
    (!hasExplicitSet && !isHardware && (
      matchText.includes('kirana') ||
      matchText.includes('grocery') ||
      matchText.includes('supermarket') ||
      matchText.includes('fmcg') ||
      matchText.includes('provisions')
    ));

  const isCafe = !isKirana && (matchText === 'cafe' || matchText.includes('coffee shop') || matchText.includes('tea bar'));

  const isRestaurant =
    (!isKirana &&
      (hasExplicit('restaurant') ||
        matchText.includes('restaurant') ||
        matchText.includes('dhaba') ||
        matchText.includes('canteen') ||
        matchText.includes('dine_in') ||
        matchText.includes('food_court') ||
        matchText.includes('fast_food_restaurant') ||
        matchText.includes('bakery') ||
        matchText.includes('sweet') ||
        matchText.includes('kitchen') ||
        matchText.includes('food') ||
        matchText === 'cafe')) ||
    isCafe;

  const isGamezone =
    hasExplicit('gamezone') ||
    matchText.includes('gamezone') ||
    matchText.includes('arcade') ||
    matchText.includes('gaming') ||
    matchText.includes('bowling') ||
    matchText.includes('vr') ||
    matchText.includes('trampoline');

  const isBanquet =
    hasExplicit('banquet') ||
    matchText.includes('banquet') ||
    matchText.includes('marriage hall') ||
    matchText.includes('party hall') ||
    matchText.includes('hotel') ||
    matchText.includes('resort');

  const isElectronics =
    hasExplicit('electronics') ||
    (!hasExplicitSet && (
      matchText.includes('electronic') ||
      matchText.includes('mobile') ||
      matchText.includes('computer') ||
      matchText.includes('appliance') ||
      matchText.includes('cctv')
    ));

  const isService =
    hasExplicit('service') ||
    matchText.includes('salon') ||
    matchText.includes('parlour') ||
    matchText.includes('spa') ||
    matchText.includes('beauty') ||
    matchText.includes('consultant');

  const isJewellery =
    hasExplicit('jewellery') ||
    matchText.includes('jewellery') ||
    matchText.includes('jewelry') ||
    matchText.includes('goldsmith') ||
    matchText.includes('silver');

  const isGeneral =
    !isGarments &&
    !isHardware &&
    !isPharma &&
    !isRestaurant &&
    !isGamezone &&
    !isBanquet &&
    !isElectronics &&
    !isService &&
    !isKirana &&
    !isJewellery;

  return {
    rawIndustry: ind,
    modules: moduleList,
    isGarments,
    isHardware,
    isPharma,
    isRestaurant,
    isCafe,
    isGamezone,
    isBanquet,
    isElectronics,
    isService,
    isKirana,
    isJewellery,
    isGeneral
  };
};
