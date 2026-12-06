import { createContext, useContext } from 'react';
import type { Resource, RoleId } from '@ss/contracts';

export interface User {
  id: string;
  username: string;
  fullName: string;
  role: RoleId;
  roleLabel: string;
  mustChangePassword: boolean;
  mfaEnabled: boolean;
}

export interface AuthState {
  user: User | null;
  ready: boolean;
  mode: 'solo' | 'team';
  signIn(username: string, password: string): Promise<{ mfaToken?: string }>;
  verifyMfa(mfaToken: string, code: string): Promise<void>;
  changePassword(current: string, next: string): Promise<void>;
  signOut(): Promise<void>;
  can(res: Resource, action?: 'read' | 'create' | 'update'): boolean;
  perm(p: string): boolean;
}

export const AuthCtx = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const v = useContext(AuthCtx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
