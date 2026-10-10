import { useState, type FormEvent } from "react";
import { useAuth } from "../context/AuthContext";
import { VIEW_ROUTES } from "../lib/navigation";
import type { ActiveView } from "../types";
import { ApiError } from "../api/client";

type SignupPageProps = {
  onNavigate: (view: ActiveView) => void;
  onSuccess?: () => void;
};

const EMAIL_REGEX = /^[^\s@]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}$/;
const MIN_PASSWORD_LENGTH = 8;
const MIN_NAME_LENGTH = 2;

export default function SignupPage({
  onNavigate,
  onSuccess,
}: SignupPageProps) {
  const { register } = useAuth();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [nameError, setNameError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [confirmPasswordError, setConfirmPasswordError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  function validate(): boolean {
    let isValid = true;
    setNameError(null);
    setEmailError(null);
    setPasswordError(null);
    setConfirmPasswordError(null);
    setAuthError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setNameError("Full name is required.");
      isValid = false;
    } else if (trimmedName.length < MIN_NAME_LENGTH) {
      setNameError(`Name must be at least ${MIN_NAME_LENGTH} characters.`);
      isValid = false;
    }

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setEmailError("Email address is required.");
      isValid = false;
    } else if (!EMAIL_REGEX.test(trimmedEmail)) {
      setEmailError("Please enter a valid email address.");
      isValid = false;
    }

    if (!password) {
      setPasswordError("Password is required.");
      isValid = false;
    } else if (password.length < MIN_PASSWORD_LENGTH) {
      setPasswordError(
        `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
      );
      isValid = false;
    }

    if (!confirmPassword) {
      setConfirmPasswordError("Please confirm your password.");
      isValid = false;
    } else if (password !== confirmPassword) {
      setConfirmPasswordError("Passwords do not match.");
      isValid = false;
    }

    return isValid;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!validate()) {
      return;
    }

    try {
      setIsSubmitting(true);
      setAuthError(null);

      await register({
        name: name.trim(),
        email: email.trim(),
        password,
      });

      if (onSuccess) {
        onSuccess();
      } else {
        onNavigate("home");
      }
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        setAuthError(error.message);
      } else if (error instanceof Error) {
        setAuthError(error.message);
      } else {
        setAuthError("Failed to register. Please check your details and try again.");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-[calc(100vh-16rem)] items-center justify-center py-6 sm:py-12">
      <div className="w-full max-w-md">
        {/* Card Container */}
        <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6 shadow-sm sm:p-8">
          {/* Header & Brand */}
          <div className="mb-6 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center overflow-hidden rounded-xl bg-white shadow-xs ring-1 ring-[var(--egise-border)]">
              <img
                src="/egise-logo.png"
                alt="AEGIS"
                className="h-16 w-16 max-w-none object-contain"
              />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-[var(--egise-text)] sm:text-2xl">
              Create an AEGIS Account
            </h1>
            <p className="mt-1 text-xs text-[var(--egise-text-secondary)] sm:text-sm">
              Clinical Research &amp; Polypharmacy Decision Support
            </p>
          </div>

          {/* Registration Error Alert */}
          {authError && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50/90 p-3.5 text-xs text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
            >
              <svg
                className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                />
              </svg>
              <span className="flex-1 font-medium">{authError}</span>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {/* Full Name */}
            <div>
              <label
                htmlFor="signup-name"
                className="block text-xs font-semibold text-[var(--egise-text)]"
              >
                Full Name / Clinician Title
              </label>
              <div className="mt-1.5">
                <input
                  id="signup-name"
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (nameError) setNameError(null);
                    if (authError) setAuthError(null);
                  }}
                  disabled={isSubmitting}
                  className={`egise-input w-full px-3.5 py-2.5 text-xs placeholder:text-[var(--egise-text-muted)] sm:text-sm ${
                    nameError ? "egise-input-error" : ""
                  }`}
                />
              </div>
              {nameError && (
                <p className="mt-1 text-xs font-medium text-[var(--egise-error-text)]">
                  {nameError}
                </p>
              )}
            </div>

            {/* Email Field */}
            <div>
              <label
                htmlFor="signup-email"
                className="block text-xs font-semibold text-[var(--egise-text)]"
              >
                Work Email Address
              </label>
              <div className="mt-1.5">
                <input
                  id="signup-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (emailError) setEmailError(null);
                    if (authError) setAuthError(null);
                  }}
                  disabled={isSubmitting}
                  className={`egise-input w-full px-3.5 py-2.5 text-xs placeholder:text-[var(--egise-text-muted)] sm:text-sm ${
                    emailError ? "egise-input-error" : ""
                  }`}
                />
              </div>
              {emailError && (
                <p className="mt-1 text-xs font-medium text-[var(--egise-error-text)]">
                  {emailError}
                </p>
              )}
            </div>

            {/* Password Field */}
            <div>
              <label
                htmlFor="signup-password"
                className="block text-xs font-semibold text-[var(--egise-text)]"
              >
                Password{" "}
                <span className="font-normal text-[var(--egise-text-muted)]">
                  (min. 8 characters)
                </span>
              </label>
              <div className="relative mt-1.5">
                <input
                  id="signup-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (passwordError) setPasswordError(null);
                    if (authError) setAuthError(null);
                  }}
                  disabled={isSubmitting}
                  className={`egise-input w-full px-3.5 py-2.5 pr-11 text-xs placeholder:text-[var(--egise-text-muted)] sm:text-sm ${
                    passwordError ? "egise-input-error" : ""
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-[var(--egise-text-muted)] hover:text-[var(--egise-text)] active:text-[var(--egise-primary)]"
                >
                  {showPassword ? (
                    <svg
                      className="h-4 w-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={1.8}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18"
                      />
                    </svg>
                  ) : (
                    <svg
                      className="h-4 w-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={1.8}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                      />
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                      />
                    </svg>
                  )}
                </button>
              </div>
              {passwordError && (
                <p className="mt-1 text-xs font-medium text-[var(--egise-error-text)]">
                  {passwordError}
                </p>
              )}
            </div>

            {/* Confirm Password Field */}
            <div>
              <label
                htmlFor="signup-confirm-password"
                className="block text-xs font-semibold text-[var(--egise-text)]"
              >
                Confirm Password
              </label>
              <div className="relative mt-1.5">
                <input
                  id="signup-confirm-password"
                  type={showConfirmPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (confirmPasswordError) setConfirmPasswordError(null);
                    if (authError) setAuthError(null);
                  }}
                  disabled={isSubmitting}
                  className={`egise-input w-full px-3.5 py-2.5 pr-11 text-xs placeholder:text-[var(--egise-text-muted)] sm:text-sm ${
                    confirmPasswordError ? "egise-input-error" : ""
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  aria-label={
                    showConfirmPassword ? "Hide password" : "Show password"
                  }
                  className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-[var(--egise-text-muted)] hover:text-[var(--egise-text)] active:text-[var(--egise-primary)]"
                >
                  {showConfirmPassword ? (
                    <svg
                      className="h-4 w-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={1.8}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18"
                      />
                    </svg>
                  ) : (
                    <svg
                      className="h-4 w-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={1.8}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                      />
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                      />
                    </svg>
                  )}
                </button>
              </div>
              {confirmPasswordError && (
                <p className="mt-1 text-xs font-medium text-[var(--egise-error-text)]">
                  {confirmPasswordError}
                </p>
              )}
            </div>

            {/* Submit Button */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={isSubmitting}
                className="egise-button-primary flex w-full cursor-pointer items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold shadow-xs active:opacity-80 sm:text-sm"
              >
                {isSubmitting ? (
                  <>
                    <svg
                      className="h-4 w-4 animate-spin"
                      fill="none"
                      viewBox="0 0 24 24"
                    >
                      <circle
                        className="opacity-25"
                        cx="12"
                        cy="12"
                        r="10"
                        stroke="currentColor"
                        strokeWidth="4"
                      />
                      <path
                        className="opacity-75"
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8v8H4z"
                      />
                    </svg>
                    <span>Registering...</span>
                  </>
                ) : (
                  <span>Create Account</span>
                )}
              </button>
            </div>
          </form>

          {/* Switch to Login */}
          <div className="mt-6 border-t border-[var(--egise-border)] pt-4 text-center">
            <p className="text-xs text-[var(--egise-text-secondary)]">
              Already have an AEGIS account?{" "}
              <a
                href={VIEW_ROUTES.login}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate("login");
                }}
                className="cursor-pointer font-semibold text-[var(--egise-primary)] hover:underline"
              >
                Sign in
              </a>
            </p>
          </div>
        </div>

        {/* Back Link */}
        <div className="mt-4 text-center">
          <a
            href={VIEW_ROUTES.home}
            onClick={(e) => {
              e.preventDefault();
              onNavigate("home");
            }}
            className="cursor-pointer text-xs font-medium text-[var(--egise-text-muted)] transition hover:text-[var(--egise-text)]"
          >
            ← Return to Home
          </a>
        </div>
      </div>
    </div>
  );
}
