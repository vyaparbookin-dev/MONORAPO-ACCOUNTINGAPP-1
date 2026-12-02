import React, { createContext, useState, useEffect, useContext, useCallback } from 'react';
import { ActivityIndicator, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getData } from '../services/ApiService';
import { getCompaniesLocal } from '../../db';
import { AuthContext } from './AuthContext';

export const CompanyContext = createContext();

export const CompanyProvider = ({ children }) => {
  const [companies, setCompanies] = useState([]);
  const [selectedCompany, setSelectedCompany] = useState(null);
  const [loading, setLoading] = useState(true);
  const { token } = useContext(AuthContext);

  const refetchCompanies = useCallback(async () => {
    if (!token) {
      setCompanies([]);
      setSelectedCompany(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      // 1. Cloud Sync (strictly scoped to current authenticated token)
      const res = await getData('/company').catch(() => null);
      const cloudCompanies = res?.companies || res?.data?.companies || (Array.isArray(res) ? res : []);

      // 2. Fallback to Local DB only when offline
      let finalCompanies = Array.isArray(cloudCompanies) ? cloudCompanies : [];
      if (finalCompanies.length === 0) {
        const localCompanies = await getCompaniesLocal().catch(() => []);
        if (Array.isArray(localCompanies)) finalCompanies = localCompanies;
      }

      setCompanies(finalCompanies);

      const currentCompanyId = await AsyncStorage.getItem('companyId');
      const activeCompany = finalCompanies.find(c => (c.uuid || c._id)?.toString() === currentCompanyId?.toString());

      if (activeCompany) {
        setSelectedCompany(activeCompany);
      } else if (finalCompanies.length > 0) {
        setSelectedCompany(finalCompanies[0]);
        await AsyncStorage.setItem('companyId', (finalCompanies[0]._id || finalCompanies[0].uuid).toString());
      } else {
        setSelectedCompany(null);
      }
    } catch (error) {
      console.error("Failed to fetch companies:", error);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    refetchCompanies();
  }, [refetchCompanies]);

  const selectCompany = async (company) => {
    if (!company) return;
    const companyId = company.uuid || company._id;
    await AsyncStorage.setItem('companyId', companyId.toString());
    setSelectedCompany(company);
  };

  if (loading && token && !companies.length) {
    return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}><ActivityIndicator size="large" /></View>;
  }

  return (
    <CompanyContext.Provider value={{ companies, selectedCompany, loading, selectCompany, refetchCompanies }}>
      {children}
    </CompanyContext.Provider>
  );
};

export const useCompany = () => useContext(CompanyContext);
