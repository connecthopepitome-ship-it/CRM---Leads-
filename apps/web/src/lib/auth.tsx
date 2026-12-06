import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { scopeOf, hasPermission } from '@ss/contracts';
import { api, auth, refresh } from './api';
import { AuthCtx, useAuth, type AuthState, type User } from './authContext';

export { useAuth, type User };

export const DEMO_OWNER: User = {
  id: 'usr_owner_demo',
  username: 'admin',
  fullName: 'Owner Admin',
  role: 'admin',
  roleLabel: 'Owner / Administrator',
  mustChangePassword: false,
  mfaEnabled: false,
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const isDemoActive = typeof window !== 'undefined' && localStorage.getItem('ss-demo-active') === 'true';
  const [user, setUser] = useState<User | null>(() => (isDemoActive ? DEMO_OWNER : null));
  const [ready, setReady] = useState<boolean>(() => isDemoActive);
  const [mode, setMode] = useState<'solo' | 'team'>('team');

  const loadMe = useCallback(async () => {
    const me = await api<any>('/me');
    const u = me?.user ?? (me?.id ? me : null);
    if (!u) throw new Error('Failed to load user profile');
    setUser({
      id: u.id || 'u_admin',
      username: u.username || 'admin',
      fullName: u.fullName || 'Owner Admin',
      role: u.role || 'admin',
      roleLabel: u.roleLabel || 'Owner / Administrator',
      mustChangePassword: Boolean(u.mustChangePassword),
      mfaEnabled: Boolean(u.mfaEnabled),
    });
    setMode(me?.mode ?? 'team');
  }, []);

  useEffect(() => {
    auth.onLogout(() => {
      localStorage.removeItem('ss-demo-active');
      setUser(null);
      qc.clear();
    });

    const isSignedOut = localStorage.getItem('ss-signed-out') === 'true';
    if (isSignedOut || localStorage.getItem('ss-demo-active') === 'true') {
      setReady(true);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const ref = await refresh();
        if (ref && !cancelled) {
          await loadMe();
        }
      } catch {
        if (!cancelled) {
          auth.set(null);
          setUser(null);
        }
      } finally {
        if (!cancelled) setReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loadMe, qc]);

  const value = useMemo<AuthState>(() => ({
    user,
    ready,
    mode,
    async signIn(username, password) {
      localStorage.removeItem('ss-signed-out');
      localStorage.removeItem('ss-demo-active');
      try {
        const r = await api<{ accessToken?: string; mfaRequired?: boolean; mfaToken?: string }>('/auth/login', {
          method: 'POST',
          body: { username, password },
        });
        if (r.mfaRequired) return { mfaToken: r.mfaToken };
        auth.set(r.accessToken ?? null);
        await loadMe();
        return {};
      } catch (err) {
        auth.set(null);
        setUser(null);
        qc.clear();
        throw err;
      }
    },
    async verifyMfa(mfaToken, code) {
      const r = await api<{ accessToken: string }>('/auth/2fa/verify', { method: 'POST', body: { mfaToken, code } });
      auth.set(r.accessToken);
      await loadMe();
    },
    async changePassword(currentPassword, newPassword) {
      const r = await api<{ accessToken: string }>('/auth/password', { method: 'POST', body: { currentPassword, newPassword } });
      auth.set(r.accessToken);
      await loadMe();
    },
    async signOut() {
      localStorage.setItem('ss-signed-out', 'true');
      localStorage.removeItem('ss-demo-active');
      await api('/auth/logout', { method: 'POST', body: {} }).catch(() => undefined);
      auth.set(null);
      setUser(null);
      qc.clear();
    },
    can(res, action = 'read') {
      if (!user) return false;
      if (user.role === 'admin' || (user.role as string) === 'owner') return true;
      return scopeOf(user.role, res, action) !== 'none';
    },
    perm(p) {
      if (!user) return false;
      if (user.role === 'admin' || (user.role as string) === 'owner') return true;
      return hasPermission(user.role, p);
    },
  }), [user, ready, mode, loadMe, qc]);

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
