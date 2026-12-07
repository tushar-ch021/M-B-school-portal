import React, { createContext, useContext, useState, useEffect } from 'react';
import authService from '../services/authService';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [admin, setAdmin] = useState(() => {
    try {
      const stored = localStorage.getItem('bris_admin_user');
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(() => {
    return authService.isAuthenticated() && !localStorage.getItem('bris_admin_user');
  });

  // Silently verify token in background on application mount
  useEffect(() => {
    const initAuth = async () => {
      if (authService.isAuthenticated()) {
        try {
          const profile = await authService.getProfile();
          setAdmin(profile);
          try {
            localStorage.setItem('bris_admin_user', JSON.stringify(profile));
          } catch {
            // Ignore storage errors
          }
        } catch (error) {
          console.error('Session initialization failed:', error);
          // Only clear session if server explicitly returns a 401 Unauthorized
          if (error.response && error.response.status === 401) {
            authService.logout(false);
            localStorage.removeItem('bris_admin_user');
            setAdmin(null);
          }
        }
      }
      setLoading(false);
    };

    initAuth();
  }, []);

  const login = async (email, password) => {
    setLoading(true);
    try {
      const data = await authService.login(email, password);
      const user = { _id: data._id, name: data.name, email: data.email, signatureUrl: data.signatureUrl };
      setAdmin(user);
      try {
        localStorage.setItem('bris_admin_user', JSON.stringify(user));
      } catch {
        // Ignore storage errors
      }
      return data;
    } finally {
      setLoading(false);
    }
  };

  const logout = () => {
    authService.logout();
    localStorage.removeItem('bris_admin_user');
    setAdmin(null);
  };

  const updateAdminProfile = (profileUpdates) => {
    setAdmin((prev) => {
      const updated = prev ? { ...prev, ...profileUpdates } : profileUpdates;
      if (updated) {
        try {
          localStorage.setItem('bris_admin_user', JSON.stringify(updated));
        } catch {
          // Ignore storage errors
        }
      }
      return updated;
    });
  };

  const updateSignature = (signatureUrl) => {
    updateAdminProfile({ signatureUrl });
  };

  return (
    <AuthContext.Provider value={{ admin, loading, login, logout, updateSignature, updateAdminProfile, isAuthenticated: !!admin }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return context;
};
