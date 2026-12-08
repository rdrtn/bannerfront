import { can, DEFAULT_PREFERENCES, type Permission, type Role, type UserPreferences } from '@bannerfront/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, setUnauthorizedHandler } from './api';
import { PLAY_SPLASH_EVENT } from './Splash';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  preferences?: UserPreferences;
}

interface AuthState {
  user: User | null;
  loading: boolean;
  login(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
  can(permission: Permission): boolean;
  /** Preferências do usuário logado, já com o padrão para o que ele nunca mexeu. */
  preferences: UserPreferences;
  savePreferences(patch: Partial<UserPreferences>): Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    api<{ user: User }>('GET', '/api/auth/me')
      .then((r) => setUser(r.user))
      .catch((err) => {
        if (!(err instanceof ApiError && err.status === 401)) console.error(err);
      })
      .finally(() => setLoading(false));
    return () => setUnauthorizedHandler(null);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api<{ user: User }>('POST', '/api/auth/login', { email, password });
    // A splash volta a tocar ao entrar; o evento e o setUser caem na mesma renderização, então a tela de dentro nunca aparece antes dela.
    window.dispatchEvent(new Event(PLAY_SPLASH_EVENT));
    setUser(r.user);
  }, []);

  const logout = useCallback(async () => {
    await api('POST', '/api/auth/logout').catch(() => undefined);
    setUser(null);
  }, []);

  const savePreferences = useCallback(async (patch: Partial<UserPreferences>) => {
    const r = await api<{ preferences: UserPreferences }>('PUT', '/api/auth/preferences', patch);
    setUser((u) => (u ? { ...u, preferences: r.preferences } : u));
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      login,
      logout,
      can: (p) => can(user?.role, p),
      preferences: user?.preferences ?? DEFAULT_PREFERENCES,
      savePreferences,
    }),
    [user, loading, login, logout, savePreferences],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth fora do AuthProvider');
  return ctx;
}
