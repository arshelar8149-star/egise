import { useEffect, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { formatHistoryDate } from "../lib/dateUtils";
import { VIEW_ROUTES } from "../lib/navigation";
import type { ActiveView } from "../types";

type ProfilePageProps = {
  onNavigate: (view: ActiveView) => void;
};

const MIN_NAME_LENGTH = 2;
const MAX_NAME_LENGTH = 100;

export default function ProfilePage({ onNavigate }: ProfilePageProps) {
  const { user, isAuthenticated, isLoading, updateProfile } = useAuth();

  const [name, setName] = useState<string>("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);


  // Synchronize local form state when authenticated user data is available
  useEffect(() => {
    if (user?.name) {
      setName(user.name);
    }
  }, [user?.name]);

  // Determine if the form is modified and valid
  const trimmedName = name.trim();
  const currentSavedName = user?.name?.trim() ?? "";
  const isUnchanged = trimmedName === currentSavedName;
  const isInvalid =
    trimmedName.length < MIN_NAME_LENGTH || trimmedName.length > MAX_NAME_LENGTH;
  const canSave = !isSaving && !isUnchanged && !isInvalid;

  function validate(): boolean {
    setNameError(null);
    setErrorMessage(null);

    if (!trimmedName) {
      setNameError("Name is required.");
      return false;
    }

    if (trimmedName.length < MIN_NAME_LENGTH) {
      setNameError(`Name must be at least ${MIN_NAME_LENGTH} characters long.`);
      return false;
    }

    if (trimmedName.length > MAX_NAME_LENGTH) {
      setNameError(`Name cannot exceed ${MAX_NAME_LENGTH} characters.`);
      return false;
    }

    return true;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSuccessMessage(null);
    setErrorMessage(null);

    if (!validate()) {
      return;
    }

    if (isUnchanged) {
      return;
    }

    try {
      setIsSaving(true);
      await updateProfile({ name: trimmedName });
      setSuccessMessage("Your profile name has been updated successfully.");
      setName(trimmedName);
    } catch (error: unknown) {
      console.error("Profile name update failed:", error);

      if (error instanceof ApiError && error.message) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage(
          "Unable to update your profile name at this time. Please try again.",
        );
      }
    } finally {
      setIsSaving(false);
    }
  }

  function handleReset() {
    setName(user?.name ?? "");
    setNameError(null);
    setErrorMessage(null);
    setSuccessMessage(null);
  }

  if (isLoading) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex h-64 items-center justify-center rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-8">
          <div className="flex items-center gap-3 text-sm text-[var(--egise-text-secondary)]">
            <svg
              className="h-5 w-5 animate-spin text-[var(--egise-primary)]"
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
            <span>Loading profile information...</span>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return null;
  }

  const userInitial = user.name ? user.name.charAt(0).toUpperCase() : "U";

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Navigation Breadcrumb */}
      <div className="flex items-center justify-between">
        <a
          href={VIEW_ROUTES.dashboard}
          onClick={(e) => {
            e.preventDefault();
            onNavigate("dashboard");
          }}
          className="group inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--egise-text-secondary)] transition hover:text-[var(--egise-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)]"
        >
          <svg
            className="h-4 w-4 transition group-hover:-translate-x-0.5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M10 19l-7-7m0 0l7-7m-7 7h18"
            />
          </svg>
          <span>Back to Dashboard</span>
        </a>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-950/40 dark:text-emerald-300">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          <span>Active Session</span>
        </span>
      </div>

      {/* Profile Header Card */}
      <header className="overflow-hidden rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6 shadow-xs sm:p-8">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-[var(--egise-primary)] text-2xl font-bold text-white shadow-md ring-4 ring-[var(--egise-primary-soft)]">
              {userInitial}
            </div>

            <div className="min-w-0">
              <h1 className="text-xl font-bold tracking-tight text-[var(--egise-text)] sm:text-2xl">
                Profile
              </h1>
              <p className="mt-0.5 text-xs text-[var(--egise-text-secondary)] sm:text-sm">
                Your account information
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)] px-3.5 py-2 text-xs text-[var(--egise-text-secondary)] sm:self-auto">
            <svg
              className="h-4 w-4 text-[var(--egise-primary)]"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
              />
            </svg>
            <span className="font-medium">Registered Account</span>
          </div>
        </div>
      </header>

      {/* Success Notification */}
      {successMessage && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/95 p-4 text-xs text-emerald-900 shadow-xs dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-200 sm:text-sm"
        >
          <svg
            className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
          <div className="flex-1">
            <p className="font-semibold">Update Successful</p>
            <p className="mt-0.5 text-xs text-emerald-800 dark:text-emerald-300">
              {successMessage}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMessage(null)}
            className="cursor-pointer text-emerald-700 hover:text-emerald-900 dark:text-emerald-400 dark:hover:text-emerald-200"
            aria-label="Dismiss alert"
          >
            <svg
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>
      )}

      {/* Error Notification */}
      {errorMessage && (
        <div
          role="alert"
          aria-live="assertive"
          className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/95 p-4 text-xs text-rose-900 shadow-xs dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-200 sm:text-sm"
        >
          <svg
            className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400"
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
          <div className="flex-1">
            <p className="font-semibold">Update Failed</p>
            <p className="mt-0.5 text-xs text-rose-800 dark:text-rose-300">
              {errorMessage}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="cursor-pointer text-rose-700 hover:text-rose-900 dark:text-rose-400 dark:hover:text-rose-200"
            aria-label="Dismiss alert"
          >
            <svg
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>
      )}

      {/* Account Details Form Card */}
      <section className="overflow-hidden rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] shadow-xs">
        <div className="border-b border-[var(--egise-border)] px-6 py-4">
          <h2 className="text-sm font-bold text-[var(--egise-text)]">
            Account Details
          </h2>
          <p className="text-xs text-[var(--egise-text-muted)]">
            Manage your personal profile information.
          </p>
        </div>

        <form onSubmit={handleSubmit} noValidate className="p-6 sm:p-8 space-y-6">
          {/* Name Field (Editable) */}
          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="profile-name"
                className="block text-xs font-semibold text-[var(--egise-text)] sm:text-sm"
              >
                Name
              </label>
              <span className="text-xs text-[var(--egise-text-muted)]">
                {trimmedName.length}/{MAX_NAME_LENGTH} characters
              </span>
            </div>

            <div className="mt-2">
              <input
                id="profile-name"
                type="text"
                autoComplete="name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (nameError) setNameError(null);
                  if (errorMessage) setErrorMessage(null);
                  if (successMessage) setSuccessMessage(null);
                }}
                disabled={isSaving}
                maxLength={MAX_NAME_LENGTH}
                placeholder="Enter your full name"
                className={`egise-input w-full px-3.5 py-2.5 text-xs placeholder:text-[var(--egise-text-muted)] sm:text-sm ${
                  nameError ? "egise-input-error" : ""
                }`}
              />
            </div>

            {nameError ? (
              <p className="mt-1.5 text-xs font-medium text-[var(--egise-error-text)]">
                {nameError}
              </p>
            ) : (
              <p className="mt-1.5 text-xs text-[var(--egise-text-muted)]">
                This name will be displayed across your AEGIS clinical session.
              </p>
            )}
          </div>

          {/* Email Field (Read-only) */}
          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="profile-email"
                className="block text-xs font-semibold text-[var(--egise-text)] sm:text-sm"
              >
                Email
              </label>
              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2 py-0.5 text-xs font-semibold text-[var(--egise-text-muted)] uppercase tracking-wider">
                <svg
                  className="h-3 w-3"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
                  />
                </svg>
                <span>Read-only</span>
              </span>
            </div>

            <div className="relative mt-2">
              <input
                id="profile-email"
                type="email"
                value={user.email}
                readOnly
                disabled
                aria-readonly="true"
                className="w-full cursor-not-allowed rounded-xl border border-[var(--egise-input-border)] bg-[var(--egise-card-hover)]/60 px-3.5 py-2.5 text-xs text-[var(--egise-text-secondary)] opacity-85 sm:text-sm"
              />
            </div>

            <p className="mt-1.5 text-xs text-[var(--egise-text-muted)]">
              Primary account login email address (cannot be modified).
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-col-reverse gap-3 border-t border-[var(--egise-border)] pt-6 sm:flex-row sm:items-center sm:justify-end">
            {!isUnchanged && (
              <button
                type="button"
                onClick={handleReset}
                disabled={isSaving}
                className="cursor-pointer rounded-xl border border-[var(--egise-border)] px-4 py-2.5 text-xs font-semibold text-[var(--egise-text-secondary)] transition hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)] disabled:cursor-not-allowed disabled:opacity-[var(--egise-disabled-opacity)] sm:text-sm"
              >
                Cancel
              </button>
            )}

            <button
              type="submit"
              disabled={!canSave}
              className="egise-button-primary inline-flex cursor-pointer items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold shadow-xs active:opacity-90 sm:text-sm"
            >
              {isSaving ? (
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
                  <span>Saving...</span>
                </>
              ) : (
                <span>Save Changes</span>
              )}
            </button>
          </div>
        </form>
      </section>

      {/* Account Metadata Summary */}
      <section className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 text-xs text-[var(--egise-text-secondary)] shadow-xs sm:p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--egise-text-muted)]">
              Account Created
            </p>
            <p className="mt-1 font-semibold text-[var(--egise-text)]">
              {user.createdAt ? formatHistoryDate(user.createdAt) : "Verified Session"}
            </p>
          </div>

          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--egise-text-muted)]">
              Profile Last Updated
            </p>
            <p className="mt-1 font-semibold text-[var(--egise-text)]">
              {user.updatedAt ? formatHistoryDate(user.updatedAt) : "Just now"}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
