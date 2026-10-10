/**
 * Centralized token storage strategy.
 *
 * Encapsulates client-side token persistence so the storage mechanism
 * (currently localStorage) can be substituted in the future (e.g., HTTP-only cookies)
 * without affecting components or the AuthContext layer.
 */

const AUTH_TOKEN_KEY = "egise_auth_token";

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string): void {
  try {
    localStorage.setItem(AUTH_TOKEN_KEY, token);
  } catch {
    // Gracefully ignore storage quota or disabled storage errors
  }
}

export function removeStoredToken(): void {
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // Gracefully ignore storage errors
  }
}
