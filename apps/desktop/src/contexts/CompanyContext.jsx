import React, { createContext, useContext, useState, useEffect } from 'react';
import api from '../services/api';
import storageManager from '../services/storageManager';
import { getTabAuthItem, setTabAuthSession, preloadAllCompanyData } from '@repo/shared';

const CompanyContext = createContext();

export const useCompany = () => useContext(CompanyContext);

export const CompanyProvider = ({ children }) => {
  const allDemoCompanies = [
    {
      _id: "demo_company_hardware",
      name: "🔧 हार्डवेयर, प्लाइवुड व पेंट्स (डेमो)",
      businessType: "hardware",
      industryType: "hardware",
      address: "टिम्बर व हार्डवेयर मार्केट, शॉप नं. 12",
      phone: "9876543215",
      gstin: "22AAAAA0000A1Z5",
      isDemo: true
    },
    {
      _id: "demo_company_trading",
      name: "🏢 श्री गणेश ट्रेडर्स व जनरल स्टोर",
      businessType: "retail",
      industryType: "retail",
      address: "मेन मार्केट, व्यापार भवन",
      phone: "9876543210",
      gstin: "07AAAAA0000A1Z5",
      isDemo: true
    },
    {
      _id: "demo_company_gamezone",
      name: "🎮 FunZone Arcade, VR & Bowling",
      businessType: "gamezone",
      industryType: "gamezone",
      address: "Phoenix Mall, 3rd Floor, Bangalore",
      phone: "9876543219",
      gstin: "29AAAAA0000A1Z5",
      isDemo: true
    },
    {
      _id: "demo_company_bharat",
      name: "🔧 भारत हार्डवेयर व सेनेटरी (डेमो)",
      businessType: "hardware",
      industryType: "hardware",
      address: "मेन रोड, बस स्टैंड के पास",
      phone: "9876543215",
      gstin: "07AAAAA0000A1Z5",
      isDemo: true
    },
    {
      _id: "demo_company_supermarket",
      name: "🛒 Apna Bazaar Supermarket & Kirana",
      businessType: "supermarket",
      industryType: "supermarket",
      address: "Main Market, Gandhi Chowk",
      phone: "9876543213",
      gstin: "07AAAAA0000A1Z5",
      isDemo: true
    },
    {
      _id: "demo_company_banquet",
      name: "🏨 Royal Palace Hotel & Banquet",
      businessType: "banquet",
      industryType: "banquet",
      address: "Ring Road, Civil Lines, Jaipur",
      phone: "9876543211",
      gstin: "08AAAAA0000A1Z5",
      isDemo: true
    },
    {
      _id: "demo_company_mobile",
      name: "📱 Galaxy Mobile & Electronics Store",
      businessType: "mobile",
      industryType: "mobile",
      address: "Nehru Place IT Hub, Shop 14",
      phone: "9876543212",
      gstin: "07AAAAA0000A1Z5",
      isDemo: true
    },
    {
      _id: "demo_company_salon",
      name: "💇‍♀️ Glamour Look Salon & Spa",
      businessType: "salon",
      industryType: "salon",
      address: "Link Road, Bandra West, Mumbai",
      phone: "9876543214",
      gstin: "27AAAAA0000A1Z5",
      isDemo: true
    },
    {
      _id: "demo_company_core",
      name: "📖 Shri Ganesh Trading Co. (डे-बुक व रोकड़)",
      businessType: "core",
      industryType: "core",
      address: "Naya Bazaar, Chandni Chowk, Delhi",
      phone: "9876543216",
      gstin: "07AAAAA0000A1Z5",
      isDemo: true
    }
  ];

  const [companies, setCompanies] = useState([]);
  const [selectedCompany, setSelectedCompany] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const checkAndFetch = () => {
      // Do NOT let another tab's login/logout overwrite a tab that already holds its own locked session
      if (typeof sessionStorage !== "undefined" && sessionStorage.getItem("vb_tab_token")) {
        return;
      }
      fetchCompanies();
    };

    const handleAuthChanged = (ev) => {
      const action = ev?.detail?.type;
      if (action === "logout") {
        setCompanies([]);
        setSelectedCompany(null);
        setLoading(false);
        return;
      }
      setCompanies([]);
      setSelectedCompany(null);
      setLoading(true);
      fetchCompanies();
    };

    fetchCompanies();
    window.addEventListener("storage", checkAndFetch);
    window.addEventListener("vb-auth-changed", handleAuthChanged);
    return () => {
      window.removeEventListener("storage", checkAndFetch);
      window.removeEventListener("vb-auth-changed", handleAuthChanged);
    };
  }, []);

  const fetchCompanies = async () => {
    try {
      const token = getTabAuthItem("authToken") || getTabAuthItem("token");
      const isRealUser = token && !token.includes("demo_guest");

      // 🛡️ Authenticated real users should NEVER be in demo/guest mode
      if (isRealUser) {
        try {
          setTabAuthSession({ isGuest: false });
          localStorage.removeItem("isDemoActive");
          localStorage.removeItem("isGuestMode");
        } catch (e) {}
      }

      const isGuestMode = !isRealUser && getTabAuthItem("isGuestMode") === "true";
      const isDemoActive = !isRealUser && localStorage.getItem("isDemoActive") === "true";
      const isDemoGuest = token && token.includes("demo_guest");

      if (isDemoActive || isGuestMode || isDemoGuest) {
        const primaryCompany = {
          _id: "6a8314470d93e58ad0920950",
          name: "श्री गणेश ट्रेडर्स व हार्डवेयर",
          businessType: "hardware",
          industryType: "hardware",
          address: "मेन मार्केट",
          phone: "9876543210",
          gstin: "22AAAAA0000A1Z5",
          isDemo: false
        };
        const demoList = [primaryCompany, ...allDemoCompanies];
        setCompanies(demoList);
        const storedCoId = localStorage.getItem("companyId");
        const found = demoList.find(c => c._id === storedCoId) || primaryCompany;
        setSelectedCompany(found);
        localStorage.setItem("companyId", found._id);
        localStorage.setItem("selectedCompany", found._id);
        setLoading(false);
        return;
      }

      // Real User Mode: Hydrate cached companies immediately so UI never blanks offline
      let cachedCompanies = [];
      try {
        const rawCachedCo = localStorage.getItem('vb_cached_companies_list');
        if (rawCachedCo) {
          const parsed = JSON.parse(rawCachedCo);
          if (Array.isArray(parsed) && parsed.length > 0) cachedCompanies = parsed;
        }
      } catch (e) {}

      const applyResolvedCompanies = (list, triggerPrefetch = false) => {
        const realCompanies = list.filter(c => !c.isDemo && !(c._id || c.id || '').toString().startsWith('demo_'));
        const candidateCompanies = realCompanies.length > 0 ? realCompanies : list;
        setCompanies(candidateCompanies);

        const explicitSelectedId = String(getTabAuthItem("selectedCompany") || getTabAuthItem("companyId") || "").trim();
        let userDefaultCoId = "";
        try {
          const userStr = getTabAuthItem("user");
          if (userStr) {
            const u = JSON.parse(userStr);
            if (u.companyId) userDefaultCoId = String(u.companyId).trim();
          }
        } catch (e) {}

        const matchedExplicit = explicitSelectedId
          ? candidateCompanies.find(c => (c._id || c.id)?.toString() === explicitSelectedId || c.name === explicitSelectedId)
          : null;
        const matchedUserDefault = !matchedExplicit && userDefaultCoId
          ? candidateCompanies.find(c => (c._id || c.id)?.toString() === userDefaultCoId)
          : null;

        const matchedCo = matchedExplicit || matchedUserDefault || candidateCompanies[0];
        if (!matchedCo) return;

        setSelectedCompany(matchedCo);
        const resolvedId = String(matchedCo._id || matchedCo.id || "");
        setTabAuthSession({ companyId: resolvedId });
        localStorage.setItem("companyId", resolvedId);
        localStorage.setItem("selectedCompany", resolvedId);

        // Restore IndexedDB snapshot immediately & prefetch all modules once online
        storageManager.hydrateCompanyFromIdb(resolvedId).catch(() => {});
        if (triggerPrefetch && typeof navigator !== 'undefined' && navigator.onLine !== false) {
          setTimeout(() => {
            preloadAllCompanyData({ companyId: resolvedId }).catch(() => {});
          }, 2500);
        }
      };

      if (cachedCompanies.length > 0) {
        applyResolvedCompanies(cachedCompanies, false);
        setLoading(false);
      }

      // Fetch fresh list from backend
      const response = await api.get('/api/company');
      const rawList = response?.companies || response?.data?.companies || response?.data || response;
      const serverCompanies = Array.isArray(rawList) ? rawList : (Array.isArray(rawList?.companies) ? rawList.companies : []);

      if (serverCompanies.length > 0) {
        try {
          localStorage.setItem('vb_cached_companies_list', JSON.stringify(serverCompanies));
        } catch (e) {}
        applyResolvedCompanies(serverCompanies, !response?._isOfflineCached);
      } else if (cachedCompanies.length === 0) {
        setCompanies([]);
        setSelectedCompany(null);
      }
    } catch (error) {
      console.warn('[CompanyContext] Error fetching companies (preserving offline fallback):', error);
      try {
        const rawCachedCo = localStorage.getItem('vb_cached_companies_list');
        const cachedCompanies = rawCachedCo ? JSON.parse(rawCachedCo) : [];
        if (Array.isArray(cachedCompanies) && cachedCompanies.length > 0) {
          setCompanies(cachedCompanies);
          const storedCoId = String(getTabAuthItem("selectedCompany") || getTabAuthItem("companyId") || "").trim();
          const matched = cachedCompanies.find(c => String(c._id || c.id) === storedCoId) || cachedCompanies[0];
          if (matched) setSelectedCompany(matched);
          return;
        }
      } catch (e) {}
      const fallbackCoId = String(getTabAuthItem("selectedCompany") || getTabAuthItem("companyId") || "").trim();
      if (fallbackCoId) {
        const fallbackCo = { _id: fallbackCoId, id: fallbackCoId, name: "My Business" };
        setCompanies([fallbackCo]);
        setSelectedCompany(fallbackCo);
      } else {
        setCompanies([]);
        setSelectedCompany(null);
      }
    } finally {
      setLoading(false);
    }
  };

  const selectCompany = (company) => {
    if (!company) return;
    const coId = typeof company === 'string' ? company : (company._id || company.id || '');
    const fullCompany = typeof company === 'object' && company !== null ? company : (companies.find(c => c._id === coId || c.id === coId) || { _id: coId, name: 'My Business' });

    setSelectedCompany(fullCompany);
    if (coId) {
      setTabAuthSession({ companyId: String(coId) });
      localStorage.setItem("companyId", String(coId));
      localStorage.setItem("selectedCompany", String(coId));
      try {
        localStorage.removeItem("categories");
        localStorage.removeItem("subCategories");
      } catch (e) {}
    }
  };

  const addCompany = (company, makeActive = true) => {
    if (!company) return false;
    const newId = String(company._id || company.id || "");
    setCompanies(prev => {
      const list = Array.isArray(prev) ? prev : [];
      if (newId && list.some(c => String(c._id || c.id || "") === newId)) {
        return list.map(c => String(c._id || c.id || "") === newId ? company : c);
      }
      return [...list, company];
    });
    if (makeActive || !selectedCompany) {
      setSelectedCompany(company);
      if (newId) {
        localStorage.setItem("companyId", newId);
        localStorage.setItem("selectedCompany", newId);
        try {
          localStorage.removeItem("categories");
          localStorage.removeItem("subCategories");
        } catch (e) {}
      }
    }
    return true;
  };

  const updateCompany = (updatedCompany) => {
    if (!updatedCompany) return;
    const upId = updatedCompany._id || updatedCompany.id;
    setCompanies(prev => Array.isArray(prev) ? prev.map(c => (c._id === upId || c.id === upId) ? updatedCompany : c) : [updatedCompany]);
    if (selectedCompany && (selectedCompany._id === upId || selectedCompany.id === upId)) {
      setSelectedCompany(updatedCompany);
    }
  };

  const deleteCompany = async (companyId) => {
    try {
      await api.delete(`/api/company/${companyId}`);
      setCompanies(prev => prev.filter(c => c._id !== companyId && c.id !== companyId));
      if (selectedCompany && (selectedCompany._id === companyId || selectedCompany.id === companyId)) {
        const remaining = companies.filter(c => c._id !== companyId && c.id !== companyId);
        if (remaining.length > 0) {
          selectCompany(remaining[0]);
        } else {
          setSelectedCompany(null);
          localStorage.removeItem("companyId");
          localStorage.removeItem("selectedCompany");
        }
      }
    } catch (error) {
      console.error('Failed to delete company:', error);
      alert("Failed to delete company. Please try again.");
    }
  };

  const enterDemoModule = (industry = "retail") => {
    const cleanInd = String(industry).toLowerCase();
    const matched = allDemoCompanies.find(c => 
      c.industryType?.toLowerCase() === cleanInd || 
      c.businessType?.toLowerCase() === cleanInd ||
      c._id?.toLowerCase().includes(cleanInd) ||
      c.name?.toLowerCase().includes(cleanInd)
    ) || allDemoCompanies[0]; // default to general retail

    // If currently in a real company, safely back it up
    if (selectedCompany && !selectedCompany.isDemo) {
      if (selectedCompany._id) {
        localStorage.setItem("real_backup_companyId", selectedCompany._id);
      }
      const realToken = localStorage.getItem("authToken") || localStorage.getItem("token");
      if (realToken && !realToken.includes("demo_guest")) {
        localStorage.setItem("real_backup_token", realToken);
      }
    }

    // If guest visitor without auth token, provide instant safe guest token
    const currentToken = localStorage.getItem("authToken") || localStorage.getItem("token");
    if (!currentToken) {
      const demoUser = {
        _id: "demo_guest_user_101",
        name: "Guest Explorer (सैंडबॉक्स)",
        email: "demo@vyaparbook.in",
        role: "admin",
        companyId: matched._id,
        isGuest: true
      };
      localStorage.setItem("authToken", "demo_guest_token_2026_valid");
      localStorage.setItem("token", "demo_guest_token_2026_valid");
      localStorage.setItem("user", JSON.stringify(demoUser));
    }

    localStorage.setItem("isDemoActive", "true");
    localStorage.setItem("companyId", matched._id);
    localStorage.setItem("selectedCompany", matched._id);
    setSelectedCompany(matched);
    return matched;
  };

  const exitDemoModule = () => {
    localStorage.removeItem("isDemoActive");
    const realCoId = localStorage.getItem("real_backup_companyId");
    localStorage.removeItem("real_backup_companyId");

    const realToken = localStorage.getItem("real_backup_token");
    if (realToken) {
      localStorage.setItem("authToken", realToken);
      localStorage.setItem("token", realToken);
      localStorage.removeItem("real_backup_token");
    }

    const realCo = (realCoId && companies.find(c => c._id === realCoId || c.id === realCoId)) || 
                   companies.find(c => !c.isDemo) || 
                   companies[0];
    if (realCo) {
      const id = realCo._id || realCo.id;
      localStorage.setItem("companyId", id);
      localStorage.setItem("selectedCompany", id);
      setSelectedCompany(realCo);
    }
  };

  return (
    <CompanyContext.Provider value={{
      companies,
      selectedCompany,
      loading,
      selectCompany,
      addCompany,
      updateCompany,
      deleteCompany,
      enterDemoModule,
      exitDemoModule,
      allDemoCompanies,
      refetchCompanies: fetchCompanies
    }}>
      {children}
    </CompanyContext.Provider>
  );
};
