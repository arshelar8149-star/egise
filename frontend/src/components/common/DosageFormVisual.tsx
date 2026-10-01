import React from "react";
import type { DosageFormCategory } from "../../types";

export type DosageFormVisualProps = {
  category?: DosageFormCategory | string;
  dosageForm?: string;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
  showLabel?: boolean;
  accessibleLabel?: string;
};

/**
 * Normalizes any free-text or RxNorm dosage form string into a recognized
 * standard DosageFormCategory. Strictly maps form -> category without guessing.
 */
export function normalizeDosageFormCategory(
  value?: string,
): DosageFormCategory {
  if (!value || typeof value !== "string") {
    return "Other";
  }

  const lower = value.toLowerCase().trim();

  if (lower.includes("tablet") || lower.includes("wafer")) {
    return "Tablet";
  }
  if (lower.includes("capsule")) {
    return "Capsule";
  }
  if (
    lower.includes("inject") ||
    lower.includes("syringe") ||
    lower.includes("cartridge") ||
    lower.includes("auto-injector") ||
    lower.includes("pen injector") ||
    lower.includes("jet injector") ||
    lower.includes("drug implant")
  ) {
    return "Injection";
  }
  if (lower.includes("ophthalmic") || lower.includes("eye drop")) {
    return "Eye drops";
  }
  if (lower.includes("otic") || lower.includes("ear drop")) {
    return "Ear drops";
  }
  if (
    lower.includes("nasal spray") ||
    lower.includes("metered dose nasal spray") ||
    lower.includes("nasal solution")
  ) {
    return "Nasal spray";
  }
  if (
    lower.includes("inhaler") ||
    lower.includes("inhalation") ||
    lower.includes("gas for inhalation")
  ) {
    return "Inhaler";
  }
  if (
    lower.includes("patch") ||
    lower.includes("transdermal system") ||
    lower.includes("medicated tape")
  ) {
    return "Patch";
  }
  if (lower.includes("suppository") || lower.includes("insert")) {
    return "Suppository";
  }
  if (lower.includes("cream")) {
    return "Cream";
  }
  if (lower.includes("ointment")) {
    return "Ointment";
  }
  if (lower.includes("gel")) {
    return "Gel";
  }
  if (lower.includes("syrup")) {
    return "Syrup";
  }
  if (lower.includes("suspension")) {
    return "Suspension";
  }
  if (
    lower.includes("solution") ||
    lower.includes("mouthwash") ||
    lower.includes("liquid soap") ||
    lower.includes("enema") ||
    lower.includes("douche")
  ) {
    return "Solution";
  }
  if (lower.includes("powder")) {
    return "Powder";
  }
  if (lower.includes("granules")) {
    return "Granules";
  }
  if (lower.includes("lozenge")) {
    return "Lozenge";
  }

  return "Other";
}

/**
 * Returns clean SVG path vectors for the requested dosage form.
 * Rendered with consistent 24x24 coordinate grid and transparent backgrounds.
 */
export function DosageFormSvgIcon({
  category,
  dosageForm,
  className = "w-full h-full",
  accessibleLabel,
}: {
  category?: DosageFormCategory | string;
  dosageForm?: string;
  className?: string;
  accessibleLabel?: string;
}) {
  const resolvedCategory = normalizeDosageFormCategory(
    category || dosageForm,
  );

  const label =
    accessibleLabel ||
    (resolvedCategory === "Other"
      ? "Generic medication dosage form"
      : `${resolvedCategory} dosage form`);

  switch (resolvedCategory) {
    case "Tablet":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Circular tablet body */}
          <circle cx="12" cy="12" r="8.5" fill="currentColor" fillOpacity="0.12" />
          {/* Tablet score / divider line */}
          <line x1="7" y1="8.5" x2="17" y2="15.5" strokeWidth="1.6" />
          {/* Subtle beveled rim arc */}
          <path
            d="M6 12a6 6 0 0 1 10.24-4.24"
            strokeWidth="1.2"
            strokeOpacity="0.4"
          />
        </svg>
      );

    case "Capsule":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Angled capsule silhouette */}
          <path
            d="M7.5 16.5l-2-2a5 5 0 0 1 0-7.07l2-2a5 5 0 0 1 7.07 0l2 2a5 5 0 0 1 0 7.07l-2 2a5 5 0 0 1-7.07 0z"
            fill="currentColor"
            fillOpacity="0.08"
          />
          {/* Capsule center dividing band */}
          <line x1="7.5" y1="10" x2="14" y2="16.5" strokeWidth="1.8" />
          {/* Left / Top half filled accent */}
          <path
            d="M5.5 14.5l-1.41-1.41a4 4 0 0 1 0-5.66l1.41-1.41a4 4 0 0 1 5.66 0l1.41 1.41"
            fill="currentColor"
            fillOpacity="0.25"
          />
        </svg>
      );

    case "Injection":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Clinical vial */}
          <rect x="3.5" y="8" width="8" height="12" rx="2" fill="currentColor" fillOpacity="0.12" />
          <path d="M5.5 8V5.5h4V8" />
          <path d="M4.5 5.5h6" />
          {/* Vial liquid meniscus */}
          <path d="M3.5 13h8" strokeWidth="1.4" strokeDasharray="1.5 1.5" />
          {/* Clinical syringe needle pointing into/beside vial */}
          <path d="M19 3l-5 5" strokeWidth="1.8" />
          <rect
            x="14"
            y="7"
            width="6"
            height="3"
            rx="0.8"
            transform="rotate(45 17 8.5)"
            fill="currentColor"
            fillOpacity="0.2"
          />
          <path d="M18.5 4.5l2 2" strokeWidth="1.5" />
          <path d="M12.5 10.5l-1.5 1.5" strokeWidth="1.5" />
        </svg>
      );

    case "Solution":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Medicine bottle */}
          <path
            d="M7 8V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v3"
            strokeWidth="1.6"
          />
          <rect x="5" y="8" width="14" height="13" rx="2.5" fill="currentColor" fillOpacity="0.12" />
          {/* Bottle cap */}
          <path d="M8 3h8v2H8z" fill="currentColor" fillOpacity="0.3" />
          {/* Liquid level */}
          <path d="M5 14c2-1 4 1 7 0s5-1 7 0" strokeWidth="1.4" />
          {/* Measurement graduation ticks */}
          <line x1="8" y1="11" x2="11" y2="11" strokeWidth="1.4" />
          <line x1="8" y1="17" x2="10" y2="17" strokeWidth="1.4" />
        </svg>
      );

    case "Suspension":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Medicine bottle */}
          <path d="M7 8V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v3" strokeWidth="1.6" />
          <rect x="5" y="8" width="14" height="13" rx="2.5" fill="currentColor" fillOpacity="0.1" />
          <path d="M8 3h8v2H8z" fill="currentColor" fillOpacity="0.3" />
          {/* Suspended particles in liquid */}
          <circle cx="8.5" cy="13.5" r="1" fill="currentColor" />
          <circle cx="14.5" cy="12.5" r="1.2" fill="currentColor" />
          <circle cx="11.5" cy="16" r="1" fill="currentColor" />
          <circle cx="16" cy="17" r="0.9" fill="currentColor" />
          <circle cx="8" cy="18" r="0.8" fill="currentColor" />
        </svg>
      );

    case "Syrup":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Bottle */}
          <rect x="4" y="9" width="10" height="12" rx="2" fill="currentColor" fillOpacity="0.1" />
          <path d="M6 9V5.5h6V9" />
          {/* Spoon with syrup droplet */}
          <path d="M14 14c0 2 2 3.5 4.5 3.5s4.5-1.5 4.5-3.5-2-3.5-4.5-3.5S14 12 14 14z" fill="currentColor" fillOpacity="0.2" />
          <path d="M18.5 17.5v4" strokeWidth="1.6" />
          <circle cx="9" cy="15" r="1" fill="currentColor" />
        </svg>
      );

    case "Cream":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Topical squeeze tube */}
          <path
            d="M4 19l4.5-12.5a1.5 1.5 0 0 1 1.4-1h4.2a1.5 1.5 0 0 1 1.4 1L20 19z"
            fill="currentColor"
            fillOpacity="0.12"
          />
          {/* Tube bottom crimp */}
          <line x1="3" y1="19.5" x2="21" y2="19.5" strokeWidth="2.2" />
          {/* Tube cap */}
          <rect x="9" y="2.5" width="6" height="3" rx="0.8" fill="currentColor" fillOpacity="0.3" />
          {/* Clinical cream swirl emblem */}
          <path d="M9.5 13c1-1.5 4-1.5 5 0s-1.5 3.5-3.5 3" strokeWidth="1.4" />
        </svg>
      );

    case "Ointment":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Ointment jar */}
          <rect x="4" y="9" width="16" height="11" rx="2.5" fill="currentColor" fillOpacity="0.14" />
          {/* Jar cap with ridges */}
          <rect x="3" y="5" width="18" height="4" rx="1.5" fill="currentColor" fillOpacity="0.25" />
          {/* Medical ointment cross emblem */}
          <line x1="12" y1="12" x2="12" y2="17" strokeWidth="1.8" />
          <line x1="9.5" y1="14.5" x2="14.5" y2="14.5" strokeWidth="1.8" />
        </svg>
      );

    case "Gel":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Translucent viscous gel droplet */}
          <path
            d="M12 3C8.5 7.5 5 12 5 15.5A7 7 0 0 0 19 15.5C19 12 15.5 7.5 12 3z"
            fill="currentColor"
            fillOpacity="0.14"
          />
          {/* Inner gleam highlight arc */}
          <path
            d="M10 11.5a4 4 0 0 0 4 4"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );

    case "Eye drops":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Ophthalmic dropper bottle */}
          <path d="M12 2.5v3" strokeWidth="2" />
          <path d="M10 5.5h4" strokeWidth="1.8" />
          <path
            d="M9 7.5h6l1.5 5.5a1.5 1.5 0 0 1-1.5 1.5H9a1.5 1.5 0 0 1-1.5-1.5L9 7.5z"
            fill="currentColor"
            fillOpacity="0.12"
          />
          {/* Falling eye droplet */}
          <path
            d="M12 16.5c-1 1.2-1.8 2.2-1.8 3a1.8 1.8 0 0 0 3.6 0c0-.8-.8-1.8-1.8-3z"
            fill="currentColor"
            fillOpacity="0.3"
          />
          {/* Ophthalmic eye contour arc at bottom */}
          <path d="M5 21c3-1.8 11-1.8 14 0" strokeWidth="1.4" strokeOpacity="0.6" />
        </svg>
      );

    case "Ear drops":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Ear contour silhouette */}
          <path
            d="M7 11c0-4 3-7 7-7 3.5 0 6 2.5 6 6 0 4-2.5 6.5-4 8.5-1 1.3-1.5 2.5-1.5 3.5"
            strokeWidth="1.8"
          />
          <path d="M13 10c0-1.5 1-2.5 2-2.5s2 1 2 2.5c0 2-2 3-3 4" strokeWidth="1.4" />
          {/* Otic droplet entering canal */}
          <path
            d="M6 13c-0.8 1-1.4 1.8-1.4 2.5a1.4 1.4 0 0 0 2.8 0c0-.7-.6-1.5-1.4-2.5z"
            fill="currentColor"
            fillOpacity="0.3"
          />
        </svg>
      );

    case "Nasal spray":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Bottle body */}
          <rect x="7" y="11" width="10" height="10" rx="2" fill="currentColor" fillOpacity="0.12" />
          {/* Finger pump flange */}
          <path d="M5 11h14" strokeWidth="1.8" />
          {/* Nasal applicator nozzle */}
          <path d="M10.5 11V5.5c0-.6.4-1 1-1h1c.6 0 1 .4 1 1V11" />
          {/* Dual aerosol plume rays */}
          <path d="M12 2v-1" strokeWidth="1.5" />
          <path d="M9.5 2.5l-1-1" strokeWidth="1.5" />
          <path d="M14.5 2.5l1-1" strokeWidth="1.5" />
        </svg>
      );

    case "Inhaler":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* L-shaped metered dose inhaler actuator body */}
          <path
            d="M5 4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v9h5a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H8a3 3 0 0 1-3-3V4z"
            fill="currentColor"
            fillOpacity="0.12"
          />
          {/* Metal aerosol canister top extending from cylinder */}
          <rect x="7" y="2" width="4" height="2" rx="0.5" fill="currentColor" fillOpacity="0.3" />
          {/* Inhalation puff / dispersion plume */}
          <path d="M19 16c1-0.5 2.5-0.5 3 0" strokeWidth="1.4" />
          <path d="M19.5 14c1-0.8 2-0.5 2.5 0" strokeWidth="1.4" />
        </svg>
      );

    case "Patch":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Transdermal matrix patch rounded square */}
          <rect x="3.5" y="3.5" width="17" height="17" rx="3.5" fill="currentColor" fillOpacity="0.1" />
          {/* Adhesive release liner split */}
          <line x1="3.5" y1="12" x2="20.5" y2="12" strokeWidth="1.2" strokeDasharray="2 2" />
          {/* Center active drug reservoir core */}
          <rect
            x="7.5"
            y="7.5"
            width="9"
            height="9"
            rx="2"
            fill="currentColor"
            fillOpacity="0.22"
          />
        </svg>
      );

    case "Suppository":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Aerodynamic bullet/torpedo suppository silhouette */}
          <path
            d="M12 3C9 8 8 13 8 17a4 4 0 0 0 8 0c0-4-1-9-4-14z"
            fill="currentColor"
            fillOpacity="0.15"
          />
          {/* Flat base ridge */}
          <path d="M9 18a3 1.5 0 0 0 6 0" strokeWidth="1.4" />
        </svg>
      );

    case "Powder":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Dispensing packet / sachet */}
          <path d="M4 6l6-3 10 5-6 13-10-5z" fill="currentColor" fillOpacity="0.1" />
          {/* Fine crystalline powder dispersion dots */}
          <circle cx="16" cy="16" r="0.9" fill="currentColor" />
          <circle cx="18" cy="18" r="0.8" fill="currentColor" />
          <circle cx="14" cy="19" r="0.9" fill="currentColor" />
          <circle cx="17" cy="21" r="0.7" fill="currentColor" />
          <circle cx="19.5" cy="15.5" r="0.7" fill="currentColor" />
        </svg>
      );

    case "Granules":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Sachet container */}
          <path d="M5 5l7-3 7 3v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5z" fill="currentColor" fillOpacity="0.08" />
          {/* Coarser round micro-granules */}
          <circle cx="9.5" cy="11.5" r="1.3" fill="currentColor" fillOpacity="0.5" />
          <circle cx="14.5" cy="11.5" r="1.3" fill="currentColor" fillOpacity="0.5" />
          <circle cx="12" cy="15.5" r="1.3" fill="currentColor" fillOpacity="0.5" />
        </svg>
      );

    case "Lozenge":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Octagonal/diamond soothing lozenge */}
          <rect
            x="4"
            y="4"
            width="16"
            height="16"
            rx="4"
            transform="rotate(45 12 12)"
            fill="currentColor"
            fillOpacity="0.12"
          />
          {/* Embossed concentric ring */}
          <circle cx="12" cy="12" r="3.5" strokeWidth="1.4" strokeOpacity="0.5" />
        </svg>
      );

    case "Other":
    default:
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          role="img"
          aria-label={label}
        >
          <title>{label}</title>
          {/* Clinical medical medication symbol */}
          <rect x="4" y="4" width="16" height="16" rx="4" fill="currentColor" fillOpacity="0.1" />
          <line x1="12" y1="8.5" x2="12" y2="15.5" strokeWidth="2" />
          <line x1="8.5" y1="12" x2="15.5" y2="12" strokeWidth="2" />
        </svg>
      );
  }
}

/**
 * Reusable DosageFormVisual component for application views (cards, pages, dialogs).
 */
export default function DosageFormVisual({
  category,
  dosageForm,
  size = "md",
  className = "",
  showLabel = false,
  accessibleLabel,
}: DosageFormVisualProps) {
  const resolvedCategory = normalizeDosageFormCategory(
    category || dosageForm,
  );

  const label =
    accessibleLabel ||
    (resolvedCategory === "Other"
      ? dosageForm || "Dosage form not established"
      : `${resolvedCategory}`);

  const sizeClasses = {
    sm: "w-5 h-5 p-0.5",
    md: "w-8 h-8 p-1.5",
    lg: "w-12 h-12 p-2.5",
    xl: "w-16 h-16 p-3.5",
  };

  const containerSizes = {
    sm: "rounded-md",
    md: "rounded-lg",
    lg: "rounded-xl",
    xl: "rounded-2xl",
  };

  return (
    <div className={`inline-flex items-center gap-2 ${className}`}>
      <div
        className={`flex items-center justify-center border border-[var(--egise-border)] bg-[var(--egise-card)] text-[var(--egise-primary)] shadow-xs transition hover:border-[var(--egise-primary)]/40 hover:bg-[var(--egise-card-hover)] ${sizeClasses[size]} ${containerSizes[size]}`}
        title={label}
      >
        <DosageFormSvgIcon
          category={resolvedCategory}
          dosageForm={dosageForm}
          accessibleLabel={`${label} dosage form`}
        />
      </div>

      {showLabel && (
        <span className="text-xs font-semibold text-[var(--egise-text)]">
          {dosageForm || (resolvedCategory !== "Other" ? resolvedCategory : "Dosage form not established")}
        </span>
      )}
    </div>
  );
}
