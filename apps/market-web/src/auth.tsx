import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AdminSessionView } from
  "@open-chatgpt-skin/market-core/contracts";
import { marketApi, MarketApiError } from "./api.js";

export type AuthStatus =
  | "checking"
  | "authenticated"
  | "anonymous"
  | "unavailable";

interface AuthContextValue {
  readonly status: AuthStatus;
  readonly session: AdminSessionView | null;
  readonly csrfToken: string | null;
  readonly login: (password: string) => Promise<void>;
  readonly logout: () => Promise<void>;
  readonly refresh: () => Promise<void>;
  readonly clear: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { readonly children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("checking");
  const [session, setSession] = useState<AdminSessionView | null>(null);
  const generation = useRef(0);

  const refresh = useCallback(async (): Promise<void> => {
    const requestGeneration = ++generation.current;
    setStatus("checking");
    try {
      const current = await marketApi.session();
      if (requestGeneration !== generation.current) return;
      setSession(current);
      setStatus("authenticated");
    } catch (error) {
      if (requestGeneration !== generation.current) return;
      setSession(null);
      if (error instanceof MarketApiError &&
        (error.status === 401 || error.status === 403)) {
        setStatus("anonymous");
        return;
      }
      setStatus("unavailable");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (password: string): Promise<void> => {
    const requestGeneration = ++generation.current;
    try {
      const current = await marketApi.login(password);
      if (requestGeneration !== generation.current) return;
      setSession(current);
      setStatus("authenticated");
    } catch (error) {
      if (requestGeneration === generation.current) {
        setSession(null);
        setStatus("anonymous");
      }
      throw error;
    }
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    if (!session) return;
    const requestGeneration = ++generation.current;
    await marketApi.logout(session.csrfToken);
    if (requestGeneration !== generation.current) return;
    setSession(null);
    setStatus("anonymous");
  }, [session]);

  const clear = useCallback(() => {
    generation.current += 1;
    setSession(null);
    setStatus("anonymous");
  }, []);

  useEffect(() => {
    window.addEventListener("jinmoskin:admin-unauthorized", clear);
    return () => window.removeEventListener("jinmoskin:admin-unauthorized", clear);
  }, [clear]);

  useEffect(() => {
    if (!session) return;
    const remaining = Date.parse(session.expiresAt) - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) {
      clear();
      return;
    }
    const timer = window.setTimeout(clear, Math.min(remaining, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [clear, session]);

  const value = useMemo<AuthContextValue>(() => ({
    status,
    session,
    csrfToken: session?.csrfToken ?? null,
    login,
    logout,
    refresh,
    clear,
  }), [clear, login, logout, refresh, session, status]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
