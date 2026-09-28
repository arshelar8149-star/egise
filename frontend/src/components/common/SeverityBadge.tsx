import type { DDInterLevel, RiskLevel } from "../../types";

type SeverityBadgeProps = {
  type: "ddinter" | "twosides" | "combined";
  level?: DDInterLevel;
  risk?: RiskLevel;
  hasTwosides?: boolean;
  size?: "sm" | "md" | "lg";
  className?: string;
};

export default function SeverityBadge({
  type,
  level,
  risk,
  hasTwosides,
  size = "md",
  className = "",
}: SeverityBadgeProps) {
  const sizeClasses = {
    sm: "px-2 py-0.5 text-[10px] font-semibold rounded-md",
    md: "px-2.5 py-1 text-xs font-semibold rounded-lg",
    lg: "px-3.5 py-1.5 text-sm font-bold rounded-xl",
  }[size];

  if (type === "ddinter" && level) {
    let colorClass =
      "bg-[var(--egise-background)] text-[var(--egise-text-secondary)] border-[var(--egise-border)]";

    if (level === "Major") {
      colorClass =
        "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/30 dark:text-rose-300 dark:border-rose-900/60";
    } else if (level === "Moderate") {
      colorClass =
        "bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/30 dark:text-orange-300 dark:border-orange-900/60";
    } else if (level === "Minor") {
      colorClass =
        "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-900/60";
    }

    return (
      <span
        className={`inline-flex items-center gap-1.5 border shadow-sm ${colorClass} ${sizeClasses} ${className}`}
        title={`DDInter clinical DDI severity: ${level}`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            level === "Major"
              ? "bg-rose-500"
              : level === "Moderate"
                ? "bg-orange-500"
                : level === "Minor"
                  ? "bg-amber-500"
                  : "bg-slate-400"
          }`}
        />

        <span>DDInter: {level}</span>
      </span>
    );
  }

  if (type === "twosides") {
    let colorClass =
      "bg-[var(--egise-background)] text-[var(--egise-text-muted)] border-[var(--egise-border)]";

    let label = "No Matching Evidence";

    if (risk === "High") {
      colorClass =
        "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/30 dark:text-rose-300 dark:border-rose-900/60";
      label = "High-priority signal";
    } else if (risk === "Moderate") {
      colorClass =
        "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-900/60";
      label = "Moderate-priority signal";
    } else if (risk === "Lower") {
      colorClass =
        "bg-yellow-50 text-yellow-800 border-yellow-200 dark:bg-yellow-950/30 dark:text-yellow-300 dark:border-yellow-900/60";
      label = "Lower-priority signal";
    }

    return (
      <span
        className={`inline-flex items-center gap-1.5 border shadow-sm ${colorClass} ${sizeClasses} ${className}`}
        title={`TWOSIDES pharmacovigilance signal: ${label}`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            risk === "High"
              ? "bg-rose-500"
              : risk === "Moderate"
                ? "bg-amber-500"
                : risk === "Lower"
                  ? "bg-yellow-500"
                  : "bg-slate-400"
          }`}
        />

        <span>{label}</span>
      </span>
    );
  }

  // Combined for matrix / summary lists
  if (level) {
    let colorClass =
      "bg-[var(--egise-background)] text-[var(--egise-text-secondary)] border-[var(--egise-border)]";

    if (level === "Major") {
      colorClass =
        "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/30 dark:text-rose-300 dark:border-rose-900/60";
    } else if (level === "Moderate") {
      colorClass =
        "bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/30 dark:text-orange-300 dark:border-orange-900/60";
    } else if (level === "Minor") {
      colorClass =
        "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-900/60";
    }

    return (
      <span
        className={`inline-flex items-center gap-1.5 border font-semibold ${colorClass} ${sizeClasses} ${className}`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            level === "Major"
              ? "bg-rose-500"
              : level === "Moderate"
                ? "bg-orange-500"
                : level === "Minor"
                  ? "bg-amber-500"
                  : "bg-slate-400"
          }`}
        />

        <span>{level}</span>
      </span>
    );
  }

  if (hasTwosides) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 border border-sky-200 bg-sky-50 font-semibold text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-300 ${sizeClasses} ${className}`}
        title="Pharmacovigilance adverse event signal identified from TWOSIDES"
      >
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />

        <span>PV signal</span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 border border-[var(--egise-border)] bg-[var(--egise-background)] font-medium text-[var(--egise-text-muted)] ${sizeClasses} ${className}`}
    >
      <span>No supported evidence</span>
    </span>
  );
}