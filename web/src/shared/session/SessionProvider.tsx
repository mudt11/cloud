import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { LoginData, User, UserRole } from '../api/contracts';
import {
  endSession, expireAccessToken, getServerSessionState, getSessionState, maintainSession,
  recordSessionActivity, sessionEvents, startSession, subscribeSession, updateSessionUser,
  restoreSession,
} from './session-manager';
import type { Session } from './session-manager';
import { PageState } from '../ui/PageState';

interface SessionContextValue {
  session: Session | null;
  expired: boolean;
  signIn: (data: LoginData) => void;
  signOut: () => void;
  updateUser: (user: User) => void;
}
const SessionContext = createContext<SessionContextValue | null>(null);

export function destinationForRole(role: UserRole) {
  return role === 'ADMIN' ? '/quan-tri' : '/tong-quan';
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(subscribeSession, getSessionState, getServerSessionState);

  useEffect(() => { void restoreSession(); }, []);

  useEffect(() => {
    if (!state.session) return;
    const maintain = () => { void maintainSession().catch(() => {}); };
    const activity = (event: Event) => {
      if (!event.isTrusted) return;
      recordSessionActivity();
      maintain();
    };
    const unauthorized = (event: Event) => expireAccessToken((event as CustomEvent<string>).detail);
    const visibility = () => { if (document.visibilityState === 'visible') maintain(); };
    const timer = window.setInterval(maintain, 5_000);
    for (const name of ['pointerdown', 'keydown', 'scroll', 'touchstart']) {
      window.addEventListener(name, activity, { passive: true, capture: true });
    }
    window.addEventListener('focus', maintain);
    document.addEventListener('visibilitychange', visibility);
    sessionEvents.addEventListener('expired', unauthorized);
    maintain();
    return () => {
      window.clearInterval(timer);
      for (const name of ['pointerdown', 'keydown', 'scroll', 'touchstart']) window.removeEventListener(name, activity, true);
      window.removeEventListener('focus', maintain);
      document.removeEventListener('visibilitychange', visibility);
      sessionEvents.removeEventListener('expired', unauthorized);
    };
  }, [state.session?.sessionId]);

  return <SessionContext.Provider value={{
    ...state, signIn: startSession, signOut: () => endSession(), updateUser: updateSessionUser,
  }}>{state.restoring ? <main className="route-fallback"><PageState
    variant={state.restoreProblem ? 'error' : 'loading'} title={state.restoreProblem || 'Đang kiểm tra phiên đăng nhập'}
    action={state.restoreProblem ? <button className="primary-link" onClick={() => { void restoreSession(true); }}>Thử lại</button> : undefined}
  /></main> : children}</SessionContext.Provider>;
}

export function useSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error('A MiniBank session requires SessionProvider.');
  return context;
}
