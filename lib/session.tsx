import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

import { api, SessionUser } from './api';

interface SessionState {
  ready: boolean;
  token: string | null;
  user: SessionUser | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  setUser: (u: SessionUser) => void;
}

const SessionContext = createContext<SessionState | null>(null);

// Keys that belong to one signed-in person and must not leak to the next one on a shared tablet.
const PERSONAL_KEYS = [
  'auth_token',
  'auth_user',
  'cached_contacts',
  'cached_medications',
  'user_name',
  'user_gender',
  'companion_lang',
  'companion_gender',
];

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUserState] = useState<SessionUser | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const storedToken = await AsyncStorage.getItem('auth_token');
        const storedUser = await AsyncStorage.getItem('auth_user');
        if (storedToken && storedUser) {
          setToken(storedToken);
          setUserState(JSON.parse(storedUser));
          // Refresh the profile (role or name may have changed). Offline: keep the cached one.
          try {
            const data = await api<{ user: SessionUser }>('/api/auth/me', storedToken);
            setUserState(data.user);
            await AsyncStorage.setItem('auth_user', JSON.stringify(data.user));
          } catch (e: any) {
            if (e?.status === 401 || e?.status === 403) {
              await AsyncStorage.multiRemove(PERSONAL_KEYS);
              setToken(null);
              setUserState(null);
            }
          }
        }
      } finally {
        setReady(true);
      }
    })();
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const data = await api<{ token: string; user: SessionUser }>('/api/auth/login', null, {
      body: { email: email.toLowerCase().trim(), password },
    });
    const previous = await AsyncStorage.getItem('auth_user');
    if (previous && JSON.parse(previous).id !== data.user.id) {
      await AsyncStorage.multiRemove(PERSONAL_KEYS);
    }
    await AsyncStorage.setItem('auth_token', data.token);
    await AsyncStorage.setItem('auth_user', JSON.stringify(data.user));
    setToken(data.token);
    setUserState(data.user);
  }, []);

  const logout = useCallback(async () => {
    await AsyncStorage.multiRemove(PERSONAL_KEYS);
    setToken(null);
    setUserState(null);
  }, []);

  const setUser = useCallback((u: SessionUser) => {
    setUserState(u);
    AsyncStorage.setItem('auth_user', JSON.stringify(u));
  }, []);

  return (
    <SessionContext.Provider value={{ ready, token, user, login, logout, setUser }}>{children}</SessionContext.Provider>
  );
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}
