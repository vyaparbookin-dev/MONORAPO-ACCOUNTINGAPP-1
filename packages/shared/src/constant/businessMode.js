/**
 * Centralized Business Mode & Industry Resolution Engine
 * Used identically across Web, Desktop, and Mobile so every business model
 * sees the exact same capabilities and sidebar modules across platforms.
 */

export const BUSINESS_MODULE_OPTIONS = [
  { id: 'restaurant', label: 'Restaurant & Cafe', aliases: ['restaurant', 'cafe', 'food', 'dine', 'dhaba', 'bakery', 'sweet', 'canteen'] },
  { id: 'hardware', label: 'Hardware & Electricals', aliases: ['hardwareelectrical', 'hardware', 'electrical', 'paint', 'sanitary', 'plywood', 'building', 'steel', 'tile', 'marble', 'cement', 'tmt', 'pipe', 'plumbing'] },
  { id: 'gamezone', label: 'Gamezone & FEC', aliases: ['gamezone', 'arcade', 'gaming', 'bowling', 'vr', 'trampoline'] },
  { id: 'supermarket', label: 'Supermarket & Grocery', aliases: ['supermarket', 'grocery', 'kirana', 'fmcg', 'provisions', 'retail'] },
  { id: 'electronics', label: 'Electronics & Mobile', aliases: ['electronics', 'mobile', 'computer', 'appliance', 'cctv'] },
  { id: 'garments', label: 'Garments & Fashion', aliases: ['garments', 'fashion', 'textile', 'cloth', 'footwear', 'shoe', 'apparel', 'boutique', 'saree', 'readymade'] },
  { id: 'banquet', label: 'Banquet & Events', aliases: ['banquet', 'events', 'hotel', 'wedding', 'party hall', 'resort'] },
  { id: 'pharma', label: 'Pharma & Healthcare', aliases: ['pharma', 'healthcare', 'medical', 'chemist', 'medicine', 'drug'] },
  { id: 'service', label: 'Salon & Services', aliases: ['salon', 'spa', 'beauty', 'parlour', 'service', 'consultant'] },
  { id: 'general', label: 'General Trade', aliases: ['general', 'trading', 'wholesale', 'distribution', 'core', 'multi-industry'] }
];

const extractIndustryText = (company) => {
  const parts = [];
  if (company?.industryType) {
    parts.push(typeof company.industryType === 'string' ? company.industryType : (company.industryType?.name || ''));
  }
  if (Array.isArray(company?.businessType)) {
    parts.push(company.businessType.join(' '));
  } else if (company?.businessType) {
    parts.push(typeof company.businessType === 'string' ? company.businessType : (company.businessType?.name || ''));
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
  const moduleList = getCompanyModuleList(selectedCompany);
  const hasExplicit = (id) => moduleList.includes(id);

  const isGarments =
    hasExplicit('garments') ||
    ind.includes('garment') ||
    ind.includes('textile') ||
    ind.includes('cloth') ||
    ind.includes('fashion') ||
    ind.includes('footwear') ||
    ind.includes('shoe') ||
    ind.includes('apparel') ||
    ind.includes('boutique') ||
    ind.includes('saree') ||
    ind.includes('readymade');

  const isHardware =
    hasExplicit('hardware') ||
    hasExplicit('hardwareelectrical') ||
    hasExplicit('electrical') ||
    ind.includes('hardwareelectrical') ||
    ind.includes('hardware') ||
    ind.includes('electrical') ||
    ind.includes('paint') ||
    ind.includes('sanitary') ||
    ind.includes('building') ||
    ind.includes('plywood') ||
    ind.includes('steel') ||
    ind.includes('tile') ||
    ind.includes('marble') ||
    ind.includes('cement') ||
    ind.includes('tmt') ||
    ind.includes('plumbing');

  const isPharma =
    hasExplicit('pharma') ||
    ind.includes('pharma') ||
    ind.includes('medical') ||
    ind.includes('chemist') ||
    ind.includes('medicine') ||
    ind.includes('drug') ||
    ind.includes('healthcare');

  const isKirana =
    hasExplicit('supermarket') ||
    hasExplicit('kirana') ||
    ind.includes('kirana') ||
    ind.includes('grocery') ||
    ind.includes('supermarket') ||
    ind.includes('fmcg') ||
    ind.includes('provisions');

  const isCafe = !isKirana && (ind === 'cafe' || ind.includes('coffee shop') || ind.includes('tea bar'));

  const isRestaurant =
    (!isKirana &&
      (hasExplicit('restaurant') ||
        ind.includes('restaurant') ||
        ind.includes('dhaba') ||
        ind.includes('canteen') ||
        ind.includes('dine_in') ||
        ind.includes('food_court') ||
        ind.includes('fast_food_restaurant') ||
        ind.includes('bakery') ||
        ind.includes('sweet') ||
        ind.includes('kitchen') ||
        ind.includes('food') ||
        ind === 'cafe')) ||
    isCafe;

  const isGamezone =
    hasExplicit('gamezone') ||
    ind.includes('gamezone') ||
    ind.includes('arcade') ||
    ind.includes('gaming') ||
    ind.includes('bowling') ||
    ind.includes('vr') ||
    ind.includes('trampoline');

  const isBanquet =
    hasExplicit('banquet') ||
    ind.includes('banquet') ||
    ind.includes('marriage hall') ||
    ind.includes('party hall') ||
    ind.includes('hotel') ||
    ind.includes('resort');

  const isElectronics =
    hasExplicit('electronics') ||
    ind.includes('electronic') ||
    ind.includes('mobile') ||
    ind.includes('computer') ||
    ind.includes('appliance') ||
    ind.includes('cctv');

  const isService =
    hasExplicit('service') ||
    ind.includes('salon') ||
    ind.includes('parlour') ||
    ind.includes('spa') ||
    ind.includes('beauty') ||
    ind.includes('consultant');

  const isJewellery =
    hasExplicit('jewellery') ||
    ind.includes('jewellery') ||
    ind.includes('jewelry') ||
    ind.includes('goldsmith') ||
    ind.includes('silver');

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
