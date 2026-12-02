import React, { createContext, useState, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_ROUTES } from '@repo/shared';
import { Platform } from 'react-native';

if (Platform.OS !== 'web') {
  try {
    require('react-native-url-polyfill/auto');
  } catch (e) {}
}
import { getData, postData } from '../services/ApiService';
import { initDB } from '../../db';

const AuthContext = createContext();

const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadStorageData = async () => {
      try {
        await initDB();

        const storedToken = await AsyncStorage.getItem('authToken');
        const storedUserJson = await AsyncStorage.getItem('user');

        if (storedToken && storedToken !== 'null' && storedToken !== 'undefined') {
          let parsedUser = null;
          try {
            parsedUser = storedUserJson ? JSON.parse(storedUserJson) : null;
          } catch (e) {}

          try {
            const companyRes = await getData('/company');
            const companies = companyRes?.companies || companyRes?.data?.companies || (Array.isArray(companyRes) ? companyRes : []);
            const currentCoId = await AsyncStorage.getItem('companyId');
            const ownsCurrent = currentCoId && companies.some(c => (c._id || c.id)?.toString() === currentCoId.toString());
            if (!ownsCurrent && companies.length > 0) {
              await AsyncStorage.setItem('companyId', (companies[0]._id || companies[0].id).toString());
            } else if (companies.length === 0) {
              await AsyncStorage.removeItem('companyId');
            }
          } catch (e) {
            // Keep existing offline token/companyId when network is unreachable
          }

          setToken(storedToken);
          setUser(parsedUser);
        } else {
          setToken(null);
          setUser(null);
        }
      } catch (error) {
        console.error('Failed to load auth data from storage', error);
      } finally {
        setLoading(false);
      }
    };

    loadStorageData();
  }, []);

  const login = async (email, password) => {
    try {
      await AsyncStorage.removeItem('companyId');
      const response = await postData(API_ROUTES.AUTH.LOGIN, {
        identifier: email,
        email,
        phone: email,
        password
      });
      const { token: newToken, user: loggedUser } = response.data || response;

      if (!newToken) {
        throw new Error(response?.message || 'Login failed');
      }

      await AsyncStorage.setItem('authToken', newToken);
      if (loggedUser) {
        await AsyncStorage.setItem('user', JSON.stringify(loggedUser));
      }

      let compId = loggedUser?.company || loggedUser?.companyId;
      if (compId) {
        await AsyncStorage.setItem('companyId', compId.toString());
      } else {
        try {
          const companyRes = await getData('/company');
          const companies = companyRes?.companies || companyRes?.data?.companies || (Array.isArray(companyRes) ? companyRes : []);
          if (companies.length > 0) {
            compId = (companies[0]._id || companies[0].id).toString();
            await AsyncStorage.setItem('companyId', compId);
          }
        } catch (err) {}
      }

      setToken(newToken);
      setUser(loggedUser || null);
    } catch (error) {
      console.error('Login failed', error);
      throw error;
    }
  };

  const googleLogin = async (idToken) => {
    try {
      await AsyncStorage.removeItem('companyId');
      const response = await postData(API_ROUTES.AUTH.GOOGLE, { credential: idToken });
      const { token: newToken, user: loggedUser } = response.data || response;

      await AsyncStorage.setItem('authToken', newToken);
      if (loggedUser) {
        await AsyncStorage.setItem('user', JSON.stringify(loggedUser));
      }
      if (loggedUser?.companyId) {
        await AsyncStorage.setItem('companyId', loggedUser.companyId.toString());
      }
      setToken(newToken);
      setUser(loggedUser || null);
    } catch (error) {
      console.error('Google login failed on mobile', error);
      throw error;
    }
  };

  const logout = async () => {
    try {
      await AsyncStorage.removeItem('authToken');
      await AsyncStorage.removeItem('companyId');
      await AsyncStorage.removeItem('user');
      setToken(null);
      setUser(null);
    } catch (error) {
      console.error('Logout failed', error);
    }
  };

  return (
    <AuthContext.Provider value={{ user, token, login, googleLogin, logout, loading }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = React.useContext(AuthContext);
  if (!context) {
    return { user: null, token: null, loading: false };
  }
  return context;
};

export { AuthContext, AuthProvider };
