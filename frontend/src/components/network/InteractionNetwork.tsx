import { useState, useRef, useEffect, useMemo } from "react";

import {
  buildPairResultLookupMap,
  getMedicationSelectionKey,
  lookupPairResult,
} from "../../lib/utils";
import { parseRxNormConcept } from "../../lib/rxNormParser";
import { DosageFormSvgIcon } from "../common/DosageFormVisual";

import type { Medication, PairResult } from "../../types";

type InteractionNetworkProps = {
  medications: Medication[];
  pairResults: PairResult[];
  onSelectPair: (
    pairResult: PairResult,
    first: Medication,
    second: Medication,
  ) => void;
  onSelectDrug?: (medication: Medication) => void;
};

export type NetworkSeverityFilter =
  | "ALL"
  | "MAJOR"
  | "MODERATE"
  | "MINOR"
  | "UNKNOWN"
  | "PV_SIGNAL"
  | "NO_EVIDENCE";

type NetworkEdge = {
  id: string;
  startIndex: number;
  endIndex: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  pairResult: PairResult;
  firstMed: Medication;
  secondMed: Medication;
  strokeColor: string;
  strokeWidth: number;
  strokeDasharray?: string;
  label: string;
  classificationCategory: Exclude<NetworkSeverityFilter, "ALL">;
};

function getClassificationStyle(level?: string) {
  switch (level) {
    case "Major":
      return {
        color: "#ef4444",
        label: "Interaction Classified: Major",
      };

    case "Moderate":
      return {
        color: "#f97316",
        label: "Interaction Classified: Moderate",
      };

    case "Minor":
      return {
        color: "#eab308",
        label: "Interaction Classified: Minor",
      };

    default:
      return {
        color: "#94a3b8",
        label: "Interaction Classified: Unknown",
      };
  }
}

function getNetworkDimensions(count: number): {
  width: number;
  height: number;
  radius: number;
} {
  if (count <= 2) {
    return { width: 740, height: 540, radius: 185 };
  }
  if (count <= 5) {
    return { width: 740, height: 540, radius: 185 };
  }

  // For 6+ drugs, dynamically calculate radius and canvas dimensions so nodes
  // never collide, chords remain legible, and the canvas accommodates the regimen.
  const radius = Math.round(230 + (count - 6) * 42);
  const width = Math.max(740, (radius + 135) * 2);
  const height = Math.max(540, (radius + 95) * 2);

  return { width, height, radius };
}

/**
 * Calculates the exact intersection point where a line connecting two node centers
 * exits the rectangular boundary of the source node.
 */
function getNodeBoundaryPoint(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  cardWidth = 146,
  cardHeight = 88,
): { x: number; y: number } {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const dist = Math.hypot(dx, dy);
  if (dist === 0) return { x: fromX, y: fromY };

  const ux = dx / dist;
  const uy = dy / dist;

  // Half dimensions of the card
  const halfW = cardWidth / 2;
  const halfH = cardHeight / 2;

  // Ray-box intersection from center to rectangle edge
  const tx = Math.abs(ux) > 1e-6 ? halfW / Math.abs(ux) : Infinity;
  const ty = Math.abs(uy) > 1e-6 ? halfH / Math.abs(uy) : Infinity;

  const t = Math.min(tx, ty);

  return {
    x: fromX + t * ux,
    y: fromY + t * uy,
  };
}

const MIN_ZOOM = 60;
const MAX_ZOOM = 160;
const ZOOM_STEP = 20;
const DEFAULT_ZOOM = 100;

export default function InteractionNetwork({
  medications,
  pairResults,
  onSelectPair,
  onSelectDrug,
}: InteractionNetworkProps) {
  const [hoveredNodeIndex, setHoveredNodeIndex] = useState<number | null>(
    null,
  );

  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(DEFAULT_ZOOM);
  const [severityFilter, setSeverityFilter] =
    useState<NetworkSeverityFilter>("ALL");

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const prevZoomRef = useRef<number>(DEFAULT_ZOOM);
  const pairResultLookup = useMemo(
    () => buildPairResultLookupMap(pairResults),
    [pairResults],
  );

  const { width, height, radius } = getNetworkDimensions(medications.length);

  const scaledWidth = Math.round((width * zoom) / 100);
  const scaledHeight = Math.round((height * zoom) / 100);

  useEffect(() => {
    setZoom(DEFAULT_ZOOM);
    prevZoomRef.current = DEFAULT_ZOOM;
    const el = scrollContainerRef.current;
    if (el && el.scrollWidth > el.clientWidth) {
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    }
  }, [medications.length, width]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const prevZoom = prevZoomRef.current;
    prevZoomRef.current = zoom;

    if (prevZoom === zoom) return;

    if (zoom === DEFAULT_ZOOM) {
      if (el.scrollWidth > el.clientWidth) {
        el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
      }
      return;
    }

    if (el.scrollWidth > el.clientWidth) {
      const prevScaledWidth = Math.round((width * prevZoom) / 100);
      if (prevScaledWidth <= el.clientWidth) {
        el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
      } else {
        const currentCenterX = el.scrollLeft + el.clientWidth / 2;
        const zoomRatio = zoom / prevZoom;
        const newCenterX = currentCenterX * zoomRatio;
        el.scrollLeft = Math.max(0, newCenterX - el.clientWidth / 2);
      }
    }
  }, [zoom, width]);

  const handleZoomIn = () => {
    setZoom((prev) => Math.min(MAX_ZOOM, prev + ZOOM_STEP));
  };

  const handleZoomOut = () => {
    setZoom((prev) => Math.max(MIN_ZOOM, prev - ZOOM_STEP));
  };

  const handleResetZoom = () => {
    setZoom(DEFAULT_ZOOM);
    const el = scrollContainerRef.current;
    if (el && el.scrollWidth > el.clientWidth) {
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    }
  };

  if (medications.length < 2) {
    return (
      <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-8 text-center text-sm text-[var(--egise-text-secondary)]">
        Add at least 2 medications to generate an interaction network.
      </div>
    );
  }

  const centerX = width / 2;
  const centerY = height / 2;

  const nodePositions = medications.map((_, index) => {
    if (medications.length === 2) {
      return {
        x: index === 0 ? centerX - radius : centerX + radius,
        y: centerY,
      };
    }

    const angle =
      (2 * Math.PI * index) / medications.length - Math.PI / 2;

    return {
      x: centerX + radius * Math.cos(angle),
      y: centerY + radius * Math.sin(angle),
    };
  });

  const edges: NetworkEdge[] = [];

  /*
   * Every unique medication pair is evaluated.
   *
   * Network representation:
   * - DDInter evidence -> severity-colored solid edge
   * - TWOSIDES evidence -> blue solid edge (PV Signal)
   * - No supported evidence -> neutral solid edge (Unknown / Unclassified)
   */

  for (let i = 0; i < medications.length; i++) {
    for (let j = i + 1; j < medications.length; j++) {
      const first = medications[i];
      const second = medications[j];

      const pairResult = lookupPairResult(
        pairResultLookup,
        first,
        second,
      );

      if (!pairResult) {
        continue;
      }

      const startPt = getNodeBoundaryPoint(
        nodePositions[i].x,
        nodePositions[i].y,
        nodePositions[j].x,
        nodePositions[j].y,
      );

      const endPt = getNodeBoundaryPoint(
        nodePositions[j].x,
        nodePositions[j].y,
        nodePositions[i].x,
        nodePositions[i].y,
      );

      const ddinter = pairResult.ddinterInteraction;
      const twosides = pairResult.interaction;

      /*
       * DDInter classification takes visual precedence when available.
       */
      if (ddinter) {
        const classification = getClassificationStyle(ddinter.level);
        const classificationCategory =
          ddinter.level === "Major"
            ? "MAJOR"
            : ddinter.level === "Moderate"
              ? "MODERATE"
              : ddinter.level === "Minor"
                ? "MINOR"
                : "UNKNOWN";

        edges.push({
          id: `${getMedicationSelectionKey(first)}-${getMedicationSelectionKey(second)}`,
          startIndex: i,
          endIndex: j,
          startX: startPt.x,
          startY: startPt.y,
          endX: endPt.x,
          endY: endPt.y,
          pairResult,
          firstMed: first,
          secondMed: second,
          strokeColor: classification.color,
          strokeWidth: 3,
          label: classification.label,
          classificationCategory,
        });

        continue;
      }

      /*
       * TWOSIDES is represented as a solid blue
       * pharmacovigilance signal edge.
       */
      if (twosides) {
        edges.push({
          id: `${getMedicationSelectionKey(first)}-${getMedicationSelectionKey(second)}`,
          startIndex: i,
          endIndex: j,
          startX: startPt.x,
          startY: startPt.y,
          endX: endPt.x,
          endY: endPt.y,
          pairResult,
          firstMed: first,
          secondMed: second,
          strokeColor: "#0284c7",
          strokeWidth: 2.5,
          label: "TWOSIDES PV Signal",
          classificationCategory: "PV_SIGNAL",
        });

        continue;
      }

      /*
       * No supported interaction evidence.
       *
       * The pair was evaluated, so represent it with
       * a solid neutral line.
       */
      const isUnmapped =
        pairResult.lookupStatus === "unmapped_ingredient" ||
        !pairResult.firstMedicationIngredients?.length ||
        !pairResult.secondMedicationIngredients?.length;

      edges.push({
        id: `${getMedicationSelectionKey(first)}-${getMedicationSelectionKey(second)}`,
        startIndex: i,
        endIndex: j,
        startX: startPt.x,
        startY: startPt.y,
        endX: endPt.x,
        endY: endPt.y,
        pairResult,
        firstMed: first,
        secondMed: second,
        strokeColor: isUnmapped ? "#d97706" : "var(--egise-text-secondary)",
        strokeWidth: 2,
        strokeDasharray: isUnmapped ? "6 4" : undefined,
        label: isUnmapped
          ? "Unmapped concept — ingredients not resolved"
          : "No supported evidence identified",
        classificationCategory: "NO_EVIDENCE",
      });
    }
  }

  const visibleEdges = edges.filter((edge) => {
    if (severityFilter === "ALL") return true;
    return edge.classificationCategory === severityFilter;
  });

  const majorCount = edges.filter((e) => e.classificationCategory === "MAJOR").length;
  const moderateCount = edges.filter((e) => e.classificationCategory === "MODERATE").length;
  const minorCount = edges.filter((e) => e.classificationCategory === "MINOR").length;
  const unknownCount = edges.filter((e) => e.classificationCategory === "UNKNOWN").length;
  const pvCount = edges.filter((e) => e.classificationCategory === "PV_SIGNAL").length;
  const noEvidenceCount = edges.filter((e) => e.classificationCategory === "NO_EVIDENCE").length;

  const filterOptions: {
    id: NetworkSeverityFilter;
    label: string;
    count: number;
    dotColor: string;
  }[] = [
    { id: "ALL", label: "All", count: edges.length, dotColor: "bg-slate-400" },
    { id: "MAJOR", label: "Major", count: majorCount, dotColor: "bg-red-500" },
    { id: "MODERATE", label: "Moderate", count: moderateCount, dotColor: "bg-orange-500" },
    { id: "MINOR", label: "Minor", count: minorCount, dotColor: "bg-yellow-500" },
    { id: "UNKNOWN", label: "Unknown", count: unknownCount, dotColor: "bg-slate-400" },
    { id: "PV_SIGNAL", label: "PV Signal", count: pvCount, dotColor: "bg-sky-500" },
    { id: "NO_EVIDENCE", label: "No Evidence / Unmapped", count: noEvidenceCount, dotColor: "bg-amber-500" },
  ];

  const activeFilterLabel =
    filterOptions.find((opt) => opt.id === severityFilter)?.label ?? "All";

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] shadow-sm">
      {/* Header */}
      <div className="border-b border-[var(--egise-border)] p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="text-base font-semibold text-[var(--egise-text)]">
              Interaction Network
            </h3>

            <p className="mt-1 max-w-2xl text-xs leading-5 text-[var(--egise-text-secondary)]">
              Each node represents a selected medication. Every evaluated
              medication pair is shown in the network.
            </p>
          </div>

          <div className="shrink-0 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] px-3 py-2 text-xs">
            <span className="font-semibold text-[var(--egise-text)]">
              {visibleEdges.length}
            </span>{" "}
            <span className="text-[var(--egise-text-muted)]">
              {severityFilter === "ALL"
                ? `evaluated ${edges.length === 1 ? "pair" : "pairs"}`
                : `visible of ${edges.length} ${edges.length === 1 ? "pair" : "pairs"}`}
            </span>
          </div>
        </div>

        {/* Severity Filter Bar */}
        <div className="mt-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--egise-text-muted)]">
            Filter by severity:
          </p>

          <div
            role="group"
            aria-label="Filter network by interaction severity"
            className="mt-2 flex flex-wrap items-center gap-1.5"
          >
            {filterOptions.map((opt) => {
              const isActive = severityFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSeverityFilter(opt.id)}
                  aria-pressed={isActive}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition focus:outline-none focus:ring-2 focus:ring-[var(--egise-primary)] ${
                    isActive
                      ? "bg-[var(--egise-primary)] text-white shadow-xs font-semibold"
                      : "border border-[var(--egise-border)] bg-[var(--egise-background)] text-[var(--egise-text-secondary)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${opt.dotColor}`}
                    aria-hidden="true"
                  />
                  <span>{opt.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
                      isActive
                        ? "bg-white/20 text-white"
                        : "bg-[var(--egise-card)] text-[var(--egise-text-muted)] border border-[var(--egise-border)]"
                    }`}
                  >
                    {opt.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Mobile-only interaction cue */}
      <div className="flex items-center justify-center gap-1.5 border-b border-[var(--egise-border)] bg-[var(--egise-card-hover)]/40 px-4 py-1.5 text-xs font-medium text-[var(--egise-text-muted)] sm:hidden">
        <svg
          className="h-3.5 w-3.5 text-[var(--egise-primary)]"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
          />
        </svg>
        <span>Swipe to explore network</span>
      </div>

      {/* Network Canvas Viewport */}
      <div className="relative">
        {/* Zero filtered edges empty state overlay */}
        {visibleEdges.length === 0 && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[var(--egise-background)]/85 p-6 text-center backdrop-blur-xs">
            <div className="max-w-md rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6 shadow-md">
              <p className="text-sm font-semibold text-[var(--egise-text)]">
                No medication pairs match the &ldquo;{activeFilterLabel}&rdquo; filter
              </p>
              <p className="mt-1.5 text-xs leading-5 text-[var(--egise-text-secondary)]">
                None of the {edges.length} evaluated medication pairs in this regimen are classified under this severity level.
              </p>
              <button
                type="button"
                onClick={() => setSeverityFilter("ALL")}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--egise-primary)] px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-[var(--egise-primary)] focus:ring-offset-2"
              >
                Reset filter to All
              </button>
            </div>
          </div>
        )}

        {/* Zoom Controls */}
        <div
          className="absolute top-3 right-3 z-10 flex items-center rounded-lg border border-[var(--egise-border)] bg-[var(--egise-card)]/95 p-1 shadow-sm backdrop-blur-sm sm:top-4 sm:right-4"
          role="toolbar"
          aria-label="Interaction Network zoom controls"
        >
          {/* Zoom Out (−) */}
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={zoom <= MIN_ZOOM}
            aria-label="Zoom out"
            title={zoom <= MIN_ZOOM ? "Minimum zoom reached" : "Zoom out"}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--egise-text)] transition hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-primary)] active:scale-95 disabled:pointer-events-none disabled:opacity-40"
          >
            <svg
              className="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
            >
              <line x1="5" y1="12" x2="19" y2="12" strokeLinecap="round" />
            </svg>
          </button>

          {/* Zoom level indicator */}
          <span
            className="min-w-[42px] px-1 text-center font-mono text-xs font-semibold tabular-nums text-[var(--egise-text)] select-none"
            aria-live="polite"
            aria-atomic="true"
          >
            {zoom}%
          </span>

          {/* Zoom In (+) */}
          <button
            type="button"
            onClick={handleZoomIn}
            disabled={zoom >= MAX_ZOOM}
            aria-label="Zoom in"
            title={zoom >= MAX_ZOOM ? "Maximum zoom reached" : "Zoom in"}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--egise-text)] transition hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-primary)] active:scale-95 disabled:pointer-events-none disabled:opacity-40"
          >
            <svg
              className="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
            >
              <line x1="12" y1="5" x2="12" y2="19" strokeLinecap="round" />
              <line x1="5" y1="12" x2="19" y2="12" strokeLinecap="round" />
            </svg>
          </button>

          {/* Divider */}
          <div
            className="mx-1 h-3.5 w-px bg-[var(--egise-border)]"
            aria-hidden="true"
          />

          {/* Fit / Reset Control */}
          <button
            type="button"
            onClick={handleResetZoom}
            aria-label="Reset network zoom"
            title="Reset network zoom (100%)"
            className="flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-[var(--egise-text)] transition hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-primary)] active:scale-95"
          >
            <svg
              className="h-3.5 w-3.5 text-[var(--egise-primary)]"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15"
              />
            </svg>
            <span>Fit</span>
          </button>
        </div>

        <div
          ref={scrollContainerRef}
          className="w-full overflow-x-auto overscroll-x-contain bg-[var(--egise-background)] p-3 sm:p-5"
        >
          <div
            className="mx-auto flex items-center justify-center transition-all duration-150"
            style={{ width: `${scaledWidth}px`, minWidth: `${scaledWidth}px` }}
          >
            <svg
              viewBox={`0 0 ${width} ${height}`}
              width={scaledWidth}
              height={scaledHeight}
              role="img"
              aria-label={`Medication interaction network graph with ${medications.length} medications and ${visibleEdges.length} visible pair connections`}
              className="max-w-none select-none transition-all duration-150"
              style={{ width: `${scaledWidth}px`, height: `${scaledHeight}px` }}
            >
              <title>Medication interaction network graph</title>
          {/* Edges */}
          {visibleEdges.map((edge) => {
            const isHovered =
              hoveredEdgeId === edge.id ||
              hoveredNodeIndex === edge.startIndex ||
              hoveredNodeIndex === edge.endIndex;

            const showLabel = hoveredEdgeId === edge.id;

            const midX = (edge.startX + edge.endX) / 2;
            const midY = (edge.startY + edge.endY) / 2;

            const labelWidth =
              edge.label.length > 30
                ? 195
                : edge.label.length > 20
                  ? 165
                  : 145;

            return (
              <g
                key={edge.id}
                role="button"
                tabIndex={0}
                aria-label={`View interaction evidence for ${edge.firstMed.name} and ${edge.secondMed.name}: ${edge.label}`}
                className="cursor-pointer focus:outline-none focus-visible:opacity-100"
                onMouseEnter={() => setHoveredEdgeId(edge.id)}
                onMouseLeave={() => setHoveredEdgeId(null)}
                onFocus={() => setHoveredEdgeId(edge.id)}
                onBlur={() => setHoveredEdgeId(null)}
                onClick={() =>
                  onSelectPair(
                    edge.pairResult,
                    edge.firstMed,
                    edge.secondMed,
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectPair(edge.pairResult, edge.firstMed, edge.secondMed);
                  }
                }}
              >
                {/* Invisible hit target */}
                <line
                  x1={edge.startX}
                  y1={edge.startY}
                  x2={edge.endX}
                  y2={edge.endY}
                  stroke="transparent"
                  strokeWidth={22}
                />

                {/* Visible edge */}
                <line
                  x1={edge.startX}
                  y1={edge.startY}
                  x2={edge.endX}
                  y2={edge.endY}
                  stroke={edge.strokeColor}
                  strokeDasharray={edge.strokeDasharray}
                  strokeWidth={
                    isHovered
                      ? edge.strokeWidth + 1.5
                      : edge.strokeWidth
                  }
                  strokeOpacity={isHovered ? 1 : 0.82}
                />

                {/* Edge label - shown only while hovering */}
                {showLabel && (
                  <g
                    transform={`translate(${midX}, ${midY})`}
                    pointerEvents="none"
                  >
                    <rect
                      x={-labelWidth / 2}
                      y="-12"
                      width={labelWidth}
                      height="24"
                      rx="6"
                      fill="var(--egise-card)"
                      stroke={edge.strokeColor}
                      strokeWidth="1.8"
                    />

                    <text
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fill="currentColor"
                      className="text-[var(--egise-text-secondary)]"
                      fontSize="9"
                      fontWeight="600"
                    >
                      {edge.label}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Nodes */}
          {medications.map((med, index) => {
            const pos = nodePositions[index];

            const isHovered = hoveredNodeIndex === index;

            const connectedEdgeCount = visibleEdges.filter(
              (edge) =>
                edge.startIndex === index ||
                edge.endIndex === index,
            ).length;
            const isIsolated =
              severityFilter !== "ALL" && connectedEdgeCount === 0;

            const isConnectedToHoveredEdge =
              hoveredEdgeId !== null &&
              visibleEdges.some(
                (edge) =>
                  edge.id === hoveredEdgeId &&
                  (edge.startIndex === index ||
                    edge.endIndex === index),
              );

            const highlighted =
              isHovered || isConnectedToHoveredEdge;

            const parsed = parseRxNormConcept(med.name);
            const drugName =
              parsed.cleanDrugName || med.genericName || med.name;
            const dosageForm = med.dosageForm || parsed.dosageForm;
            const route = med.route || parsed.route;
            const strength = med.strength || parsed.strength;
            const category =
              med.dosageFormCategory || parsed.dosageFormCategory || "Other";

            const formBadge = dosageForm
              ? route
                ? `${dosageForm} • ${route}`
                : dosageForm
              : "Dosage form not established";

            const displayDrugName =
              drugName.length > 21
                ? `${drugName.slice(0, 19)}…`
                : drugName;

            const cardWidth = 146;
            const cardHeight = 88;

            return (
              <g
                key={getMedicationSelectionKey(med)}
                transform={`translate(${pos.x}, ${pos.y})`}
                role="button"
                tabIndex={0}
                aria-label={`${drugName}${strength ? ` ${strength}` : ""}: ${isIsolated ? `0 connections under ${activeFilterLabel} filter` : `${connectedEdgeCount} active connection${connectedEdgeCount === 1 ? "" : "s"}`}. View medication details.`}
                className="cursor-pointer focus:outline-none"
                opacity={isIsolated ? 0.48 : 1}
                onMouseEnter={() =>
                  setHoveredNodeIndex(index)
                }
                onMouseLeave={() =>
                  setHoveredNodeIndex(null)
                }
                onFocus={() => setHoveredNodeIndex(index)}
                onBlur={() => setHoveredNodeIndex(null)}
                onClick={() => onSelectDrug?.(med)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectDrug?.(med);
                  }
                }}
              >
                <title>{`${drugName}${strength ? ` ${strength}` : ""} - ${isIsolated ? `0 connections under ${activeFilterLabel} filter` : `${connectedEdgeCount} active connection(s)`}`}</title>

                {/* Node Card Container */}
                <rect
                  x={-cardWidth / 2}
                  y={-cardHeight / 2}
                  width={cardWidth}
                  height={cardHeight}
                  rx="12"
                  fill="var(--egise-card)"
                  stroke={
                    highlighted
                      ? "var(--egise-primary)"
                      : isIsolated
                        ? "var(--egise-border-strong)"
                        : "var(--egise-border)"
                  }
                  strokeWidth={highlighted ? 2.5 : 1.5}
                  strokeDasharray={isIsolated ? "4 3" : undefined}
                  className="transition-all duration-150"
                  style={{
                    filter: highlighted
                      ? "drop-shadow(0 6px 14px rgba(0, 0, 0, 0.14))"
                      : "drop-shadow(0 2px 5px rgba(0, 0, 0, 0.06))",
                  }}
                />

                {/* Rx Index Pill Badge */}
                <g transform={`translate(${cardWidth / 2 - (index >= 9 ? 28 : 24)}, ${-cardHeight / 2 + 10})`}>
                  <rect
                    x={index >= 9 ? "-9" : "-6"}
                    y="-5"
                    width={index >= 9 ? "32" : "26"}
                    height="14"
                    rx="4"
                    fill="var(--egise-primary)"
                    fillOpacity="0.12"
                  />
                  <text
                    x={index >= 9 ? "7" : "7"}
                    y="5"
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="var(--egise-primary)"
                    fontSize="8.5"
                    fontWeight="700"
                  >
                    Rx{index + 1}
                  </text>
                </g>

                {/* Dosage-form visual Icon */}
                <g transform="translate(-13, -34)">
                  <svg
                    width="26"
                    height="26"
                    viewBox="0 0 24 24"
                    className="text-[var(--egise-primary)]"
                  >
                    <DosageFormSvgIcon
                      category={category}
                      dosageForm={dosageForm}
                      accessibleLabel={`${dosageForm || "Medication"} dosage form`}
                    />
                  </svg>
                </g>

                {/* Drug Name */}
                <text
                  x="0"
                  y="4"
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill="currentColor"
                  className="text-[var(--egise-text)]"
                  fontSize="11"
                  fontWeight="700"
                >
                  {displayDrugName}
                </text>

                {/* Strength */}
                {strength ? (
                  <text
                    x="0"
                    y="19"
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="var(--egise-primary)"
                    fontSize="9.5"
                    fontWeight="600"
                  >
                    {strength}
                  </text>
                ) : (
                  <text
                    x="0"
                    y="19"
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="var(--egise-text-muted)"
                    fontSize="8.5"
                    fontWeight="500"
                  >
                    Strength not established
                  </text>
                )}

                {/* Dosage Form & Route or Isolated status */}
                {isIsolated ? (
                  <text
                    x="0"
                    y="33"
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="var(--egise-text-muted)"
                    fontSize="8"
                    fontWeight="600"
                  >
                    0 active connections
                  </text>
                ) : (
                  <text
                    x="0"
                    y="33"
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="currentColor"
                    className="text-[var(--egise-text-secondary)]"
                    fontSize="8.5"
                    fontWeight="500"
                  >
                    {formBadge.length > 25
                      ? `${formBadge.slice(0, 23)}…`
                      : formBadge}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        </div>
      </div>
    </div>

      {/* Legend */}
      <div className="border-t border-[var(--egise-border)] bg-[var(--egise-card)] p-4">
        <div className="flex flex-col gap-4">
          <div>
            <p className="text-xs font-semibold text-[var(--egise-text)]">
              Edge Evidence Legend
            </p>

            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-3">
              {/* Major */}
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-7 rounded-full bg-red-500" />

                <span className="text-xs text-[var(--egise-text-secondary)]">
                  Interaction Classified: Major
                </span>
              </div>

              {/* Moderate */}
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-7 rounded-full bg-orange-500" />

                <span className="text-xs text-[var(--egise-text-secondary)]">
                  Interaction Classified: Moderate
                </span>
              </div>

              {/* Minor */}
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-7 rounded-full bg-yellow-500" />

                <span className="text-xs text-[var(--egise-text-secondary)]">
                  Interaction Classified: Minor
                </span>
              </div>

              {/* Unknown */}
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-7 rounded-full bg-slate-400" />

                <span className="text-xs text-[var(--egise-text-secondary)]">
                  Interaction Classified: Unknown
                </span>
              </div>

              {/* TWOSIDES */}
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-7 rounded-full bg-sky-600" />

                <span className="text-xs text-[var(--egise-text-secondary)]">
                  TWOSIDES PV Signal
                </span>
              </div>

              {/* No supported evidence */}
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-7 rounded-full bg-[var(--egise-text-secondary)]" />

                <span className="text-xs text-[var(--egise-text-secondary)]">
                  Pair evaluated; no supported interaction evidence identified
                </span>
              </div>

              {/* Unmapped concept */}
              <div className="flex items-center gap-2">
                <span className="w-7 border-t-2 border-dashed border-amber-600" />

                <span className="text-xs text-[var(--egise-text-secondary)]">
                  Unmapped concept (active ingredients not resolved)
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-900/60 dark:bg-blue-950/20">
            <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
              <strong className="font-semibold text-[var(--egise-primary)]">
                Important:
              </strong>{" "}
              every medication pair is evaluated. A neutral line means that the
              pair was evaluated but no supported interaction evidence was
              identified in the currently indexed sources. It should not be
              interpreted as proof that no interaction exists. TWOSIDES PV
              signals represent statistical reporting associations and do not
              establish causality.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}