import type {
  DDInterLevel,
  HistoryPairSeverity,
  HistorySeverity,
  RiskLevel,
} from "../../types";

export type SeverityBadgeProps = {
  type: "ddinter" | "twosides" | "combined" | "history";
  level?: DDInterLevel;
  risk?: RiskLevel;
  hasTwosides?: boolean;
  isUnmapped?: boolean;
  severity?: HistoryPairSeverity | HistorySeverity | string;
  size?: "sm" | "md" | "lg";
  compact?: boolean;
  className?: string;
};

export default function SeverityBadge({
  type,
  level,
  risk,
  hasTwosides,
  isUnmapped,
  severity,
  size = "md",
  compact,
  className = "",
}: SeverityBadgeProps) {
  const sizeClasses = {
    sm: "px-2 py-0.5 text-xs font-semibold rounded-md",
    md: "px-2.5 py-1 text-xs font-semibold rounded-lg",
    lg: "px-3.5 py-1.5 text-sm font-bold rounded-xl",
  }[size];

  if (type === "history") {
    const historySeverity = String(severity ?? level ?? "None");
    const isCompact = compact ?? (size === "sm");
    const gapClass = size === "sm" ? "gap-1" : "gap-1.5";

    switch (historySeverity) {
      case "Major":
        return (
          <span
            className={`inline-flex items-center ${gapClass} border border-rose-200 bg-rose-50 font-bold text-rose-800 shadow-xs dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300 ${sizeClasses} ${className}`}
            title="Major interaction severity"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
            <span>Major Risk</span>
          </span>
        );
      case "Moderate":
        return (
          <span
            className={`inline-flex items-center ${gapClass} border border-orange-200 bg-orange-50 font-bold text-orange-800 shadow-xs dark:border-orange-900/60 dark:bg-orange-950/30 dark:text-orange-300 ${sizeClasses} ${className}`}
            title="Moderate interaction severity"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-orange-500" />
            <span>Moderate Risk</span>
          </span>
        );
      case "Minor":
        return (
          <span
            className={`inline-flex items-center ${gapClass} border border-amber-200 bg-amber-50 font-bold text-amber-800 shadow-xs dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300 ${sizeClasses} ${className}`}
            title="Minor interaction severity"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
            <span>Minor</span>
          </span>
        );
      case "PV Signal":
        return (
          <span
            className={`inline-flex items-center ${gapClass} border border-sky-200 bg-sky-50 font-semibold text-sky-800 shadow-xs dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-300 ${sizeClasses} ${className}`}
            title="Pharmacovigilance adverse event reporting signal from TWOSIDES (does not establish causation)"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
            <span>PV Signal</span>
          </span>
        );
      case "Unknown":
        return (
          <span
            className={`inline-flex items-center ${gapClass} border border-slate-200 bg-slate-50 font-semibold text-slate-700 shadow-xs dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-300 ${sizeClasses} ${className}`}
            title="Severity unknown or unclassified in indexed sources"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
            <span>{isCompact ? "Unclassified" : "Unclassified / Unknown"}</span>
          </span>
        );
      case "None":
      default:
        return (
          <span
            className={`inline-flex items-center ${gapClass} border border-[var(--egise-border)] bg-[var(--egise-background)] font-medium text-[var(--egise-text-muted)] shadow-xs ${sizeClasses} ${className}`}
            title="No classified interaction severity was identified in indexed sources for these checked pairs"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
            <span>No Classified Severity</span>
          </span>
        );
    }
  }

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

  if (isUnmapped) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 border border-amber-200 bg-amber-50 font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300 ${sizeClasses} ${className}`}
        title="Active ingredient concept could not be resolved from indexed RxNorm data"
      >
        <span>Unmapped</span>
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