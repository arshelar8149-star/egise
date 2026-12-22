import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  ApiError,
  getMeApi,
  loginApi,
  registerApi,
  resetUnauthorizedNotification,
  setUnauthorizedHandler,
  updateProfileApi,
} from "../api/client";
import {
  getStoredToken,
  removeStoredToken,
  setStoredToken,
} from "../lib/authStorage";
import { clearRegimenSession } from "../lib/navigation";
import type {
  AuthContextValue,
  AuthUser,
  LoginCredentials,
  RegisterData,
  UpdateProfileData,
} from "../types";

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const clearAuthSession = useCallback((): void => {
    removeStoredToken();
    clearRegimenSession();
    resetUnauthorizedNotification();
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearAuthSession();
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [clearAuthSession]);

  // Restore authenticated session on application mount
  const restoreSession = useCallback(async () => {
    const token = getStoredToken();

    if (!token) {
      setUser(null);
      setIsLoading(false);
      return;
    }

    try {
      const response = await getMeApi(token);
      setUser(response.user);
    } catch (error) {
      // Only clear stored credentials on explicit auth rejection (401/403);
      // preserve token across transient offline/5xx/cold-start failures.
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        clearAuthSession();
      }
    } finally {
      setIsLoading(false);
    }
  }, [clearAuthSession]);

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  const login = useCallback(async (credentials: LoginCredentials): Promise<void> => {
    const response = await loginApi(credentials);
    resetUnauthorizedNotification();
    if (response.token) {
      setStoredToken(response.token);
    }
    setUser(response.user);
  }, []);

  const register = useCallback(async (data: RegisterData): Promise<void> => {
    const response = await registerApi(data);
    resetUnauthorizedNotification();
    if (response.token) {
      setStoredToken(response.token);
    }
    setUser(response.user);
  }, []);

  const logout = useCallback((): void => {
    clearAuthSession();
  }, [clearAuthSession]);

  const refreshUser = useCallback(async (): Promise<void> => {
    const token = getStoredToken();
    if (!token) {
      setUser(null);
      return;
    }

    try {
      const response = await getMeApi(token);
      setUser(response.user);
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        clearAuthSession();
      }
    }
  }, [clearAuthSession]);

  const updateProfile = useCallback(
    async (data: UpdateProfileData): Promise<void> => {
      const response = await updateProfileApi(data);
      setUser(response.user);
    },
    [],
  );

  const value: AuthContextValue = {
    user,
    isAuthenticated: Boolean(user),
    isLoading,
    login,
    register,
    logout,
    refreshUser,
    updateProfile,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }

  return context;
}
