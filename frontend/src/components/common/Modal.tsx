import { useEffect, useId, useRef, type ReactNode } from "react";

type ModalProps = {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  subheader?: ReactNode;
  children: ReactNode;
  maxWidth?: "md" | "lg" | "xl" | "2xl" | "3xl" | "4xl";
};

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Module-level stack to track open modal instances for topmost Escape handling and scroll lock
const openModalStack: string[] = [];
let savedBodyOverflow: string | null = null;

export default function Modal({
  isOpen,
  onClose,
  title,
  subtitle,
  subheader,
  children,
  maxWidth = "3xl",
}: ModalProps) {
  const modalInstanceId = useId();
  const titleId = useId();
  const subtitleId = useId();
  const modalRef = useRef<HTMLDivElement>(null);
  const previousActiveElement = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;

    // Remember the element that had focus before the modal opened
    previousActiveElement.current = document.activeElement as HTMLElement | null;

    // Register this modal instance in open stack
    openModalStack.push(modalInstanceId);

    // Lock background scroll if this is the first open modal
    if (openModalStack.length === 1) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }

    // Set initial focus inside modal
    const focusTimer = setTimeout(() => {
      if (modalRef.current) {
        const focusableElements = Array.from(
          modalRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter(
          (el) =>
            el.offsetParent !== null ||
            el.offsetWidth > 0 ||
            el.offsetHeight > 0
        );

        if (focusableElements.length > 0) {
          focusableElements[0].focus();
        } else {
          modalRef.current.focus();
        }
      }
    }, 20);

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // Only dismiss if this modal is topmost in stack
        if (
          openModalStack.length > 0 &&
          openModalStack[openModalStack.length - 1] === modalInstanceId
        ) {
          event.stopPropagation();
          event.preventDefault();
          onCloseRef.current();
        }
        return;
      }

      if (event.key === "Tab") {
        const modalEl = modalRef.current;
        if (!modalEl) return;

        const focusableElements = Array.from(
          modalEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter(
          (el) =>
            el.offsetParent !== null ||
            el.offsetWidth > 0 ||
            el.offsetHeight > 0
        );

        if (focusableElements.length === 0) {
          event.preventDefault();
          modalEl.focus();
          return;
        }

        const first = focusableElements[0];
        const last = focusableElements[focusableElements.length - 1];

        if (event.shiftKey) {
          if (
            document.activeElement === first ||
            !modalEl.contains(document.activeElement)
          ) {
            event.preventDefault();
            last.focus();
          }
        } else {
          if (
            document.activeElement === last ||
            !modalEl.contains(document.activeElement)
          ) {
            event.preventDefault();
            first.focus();
          }
        }
      }
    }

    function handleFocusIn(event: FocusEvent) {
      const modalEl = modalRef.current;
      if (!modalEl) return;
      if (
        event.target instanceof Node &&
        document.contains(event.target) &&
        !modalEl.contains(event.target)
      ) {
        // Prevent focus from escaping to background DOM
        event.preventDefault();
        const focusableElements = Array.from(
          modalEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter(
          (el) =>
            el.offsetParent !== null ||
            el.offsetWidth > 0 ||
            el.offsetHeight > 0
        );
        if (focusableElements.length > 0) {
          focusableElements[0].focus();
        } else {
          modalEl.focus();
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("focusin", handleFocusIn);

    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("focusin", handleFocusIn);

      // Unregister from open modals stack
      const idx = openModalStack.indexOf(modalInstanceId);
      if (idx !== -1) {
        openModalStack.splice(idx, 1);
      }

      // Restore body overflow if no modals remain open
      if (openModalStack.length === 0) {
        document.body.style.overflow = savedBodyOverflow ?? "";
        savedBodyOverflow = null;
      }

      // Restore focus to trigger element if it still exists in the DOM
      if (
        previousActiveElement.current &&
        typeof previousActiveElement.current.focus === "function" &&
        document.contains(previousActiveElement.current)
      ) {
        previousActiveElement.current.focus();
      }
    };
  }, [isOpen, modalInstanceId]);

  if (!isOpen) {
    return null;
  }

  const maxWidthClass = {
    md: "max-w-md",
    lg: "max-w-lg",
    xl: "max-w-xl",
    "2xl": "max-w-2xl",
    "3xl": "max-w-3xl",
    "4xl": "max-w-4xl",
  }[maxWidth];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 lg:p-8"
      onClick={() => onCloseRef.current()}
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm transition-opacity dark:bg-black/75"
        aria-hidden="true"
      />

      {/* Modal Surface */}
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={subtitle ? subtitleId : undefined}
        aria-label={!title ? "Dialog" : undefined}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative z-10 flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] text-[var(--egise-text)] shadow-2xl ${maxWidthClass} focus:outline-none`}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-[var(--egise-border)] bg-[var(--egise-card)] px-4 py-3.5 sm:px-6 sm:py-4.5">
          <div className="min-w-0 flex-1 pr-3 sm:pr-4">
            <h3
              id={titleId}
              className="text-base font-bold tracking-tight text-[var(--egise-text)] break-words sm:text-lg"
            >
              {title}
            </h3>

            {subtitle && (
              <p
                id={subtitleId}
                className="mt-0.5 text-xs text-[var(--egise-text-secondary)] break-words"
              >
                {subtitle}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => onCloseRef.current()}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--egise-text-muted)] transition hover:bg-[var(--egise-primary-soft)] hover:text-[var(--egise-primary)] active:bg-[var(--egise-primary-soft)] sm:h-8 sm:w-8 -mr-1 -mt-1 sm:mr-0 sm:mt-0"
            aria-label="Close"
          >
            <svg
              className="h-5 w-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        {/* Optional fixed non-scrolling subheader (e.g. section quick-jump nav) */}
        {subheader}

        {/* Content */}
        <div className="flex-1 overflow-y-auto bg-[var(--egise-background)] px-4 py-4 sm:px-6 sm:py-5 text-[var(--egise-text-secondary)]">
          {children}
        </div>
      </div>
    </div>
  );
}