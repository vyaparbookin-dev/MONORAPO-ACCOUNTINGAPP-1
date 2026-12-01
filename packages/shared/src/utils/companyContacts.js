/**
 * Shared utility for Role-wise Office Contact Numbers on Bills, Quotations,
 * Statements, and WhatsApp sharing.
 *
 * Fallback rule:
 * - If custom officeContacts are configured, they are used (protecting the owner's
 *   personal login phone number).
 * - If NO custom officeContacts are configured, seamlessly falls back to
 *   whatsappBusinessNumber || phone (the original registration/business phone).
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
  const custom = normalizeOfficeContacts(company?.officeContacts);
  if (custom.length > 0) return custom;

  const fallbackPhone = String(company?.whatsappBusinessNumber || company?.phone || "").trim();
  if (!fallbackPhone) return [];
  return [{ role: "", phone: fallbackPhone, isWhatsApp: true }];
};

export const getPrimaryDocumentPhone = (company = {}) => {
  const custom = normalizeOfficeContacts(company?.officeContacts);
  if (custom.length > 0) {
    const waContact = custom.find((c) => c.isWhatsApp) || custom[0];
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
