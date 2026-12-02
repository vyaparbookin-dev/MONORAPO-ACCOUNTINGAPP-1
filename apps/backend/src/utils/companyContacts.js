/**
 * companyContacts.js
 * Shared helper to format Role-wise Office Contact Numbers for Bills, Quotations,
 * Statements, PDFs, and WhatsApp messages.
 *
 * Rule:
 * - If the business has configured custom Role-wise officeContacts, use those
 *   (protecting the owner's primary login number when hidePrimaryPhoneOnDocs is enabled or officeContacts exist).
 * - If NO officeContacts are configured, seamlessly fall back to whatsappBusinessNumber || phone.
 */

export const normalizeOfficeContacts = (rawContacts) => {
  if (!Array.isArray(rawContacts)) return [];
  return rawContacts
    .map((c) => ({
      role: String(c?.role || "").trim(),
      phone: String(c?.phone || "").trim(),
      isWhatsApp: c?.isWhatsApp !== false,
    }))
    .filter((c) => c.phone.length > 0);
};

export const getEffectiveCompanyContacts = (company = {}) => {
  const customContacts = normalizeOfficeContacts(company?.officeContacts);
  if (customContacts.length > 0) {
    return customContacts;
  }
  const fallbackPhone = String(company?.whatsappBusinessNumber || company?.phone || "").trim();
  if (!fallbackPhone) return [];
  return [{ role: "", phone: fallbackPhone, isWhatsApp: true }];
};

export const getPrimaryDocumentPhone = (company = {}) => {
  const customContacts = normalizeOfficeContacts(company?.officeContacts);
  if (customContacts.length > 0) {
    const waContact = customContacts.find((c) => c.isWhatsApp) || customContacts[0];
    return waContact.phone;
  }
  return String(company?.whatsappBusinessNumber || company?.phone || "").trim();
};

export const formatCompanyContactsInline = (company = {}) => {
  const contacts = getEffectiveCompanyContacts(company);
  if (contacts.length === 0) return "";
  return contacts
    .map((c) => (c.role ? `${c.role}: ${c.phone}` : c.phone))
    .join(" | ");
};

export const formatCompanyContactsWhatsApp = (company = {}) => {
  const contacts = getEffectiveCompanyContacts(company);
  if (contacts.length === 0) return "";
  return contacts
    .map((c) => (c.role ? `📞 *${c.role}:* ${c.phone}` : `📞 *संपर्क:* ${c.phone}`))
    .join("\n");
};

export const getCompanyBrandInfo = (company = {}) => {
  const brandName = String(company?.tradeName || company?.brandName || company?.name || "").trim() || "हमारी दुकान";
  const legalName = String(company?.legalName || "").trim();
  const hasDistinctLegal = Boolean(legalName && legalName.toLowerCase() !== brandName.toLowerCase());
  const gstNumber = String(company?.gstNumber || company?.gstin || "").trim();
  const logo = company?.logo || company?.logoUrl || "";

  let legalSubline = "";
  if (hasDistinctLegal && gstNumber) {
    legalSubline = `Operated by: ${legalName} • GSTIN: ${gstNumber}`;
  } else if (hasDistinctLegal) {
    legalSubline = `Operated by: ${legalName}`;
  } else if (gstNumber) {
    legalSubline = `GSTIN: ${gstNumber}`;
  }

  let whatsappHeader = `🏢 *${brandName}*`;
  if (hasDistinctLegal) {
    whatsappHeader += `\n_(${legalName}${gstNumber ? ` • GSTIN: ${gstNumber}` : ""})_`;
  } else if (gstNumber) {
    whatsappHeader += `\n📋 *GSTIN:* ${gstNumber}`;
  }

  return {
    brandName,
    legalName,
    hasDistinctLegal,
    gstNumber,
    logo,
    legalSubline,
    whatsappHeader
  };
};
