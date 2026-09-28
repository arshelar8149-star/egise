import { useState } from "react";
import { findPairResultForPair } from "../../lib/utils";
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
  strokeDash?: string;
  strokeWidth: number;
  label: string;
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

  if (medications.length < 2) {
    return (
      <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-8 text-center text-sm text-[var(--egise-text-secondary)]">
        Add at least 2 medications to generate an interaction network.
      </div>
    );
  }

  const width = 700;
  const height = 520;

  const centerX = width / 2;
  const centerY = height / 2;

  const radius =
    medications.length === 2
      ? 175
      : Math.min(centerX, centerY) - 95;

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
   * Each unique medication pair is evaluated.
   *
   * An edge is drawn ONLY when:
   * 1. DDInter evidence exists, or
   * 2. TWOSIDES evidence exists.
   *
   * A pair without either source is intentionally not drawn.
   */

  for (let i = 0; i < medications.length; i++) {
    for (let j = i + 1; j < medications.length; j++) {
      const first = medications[i];
      const second = medications[j];

      const pairResult = findPairResultForPair(
        pairResults,
        first,
        second,
      );

      if (!pairResult) {
        continue;
      }

      const ddinter = pairResult.ddinterInteraction;
      const twosides = pairResult.interaction;

      /*
       * DDInter classification takes visual precedence when available.
       */
      if (ddinter) {
        const classification = getClassificationStyle(
          ddinter.level,
        );

        edges.push({
          id: `${first.rxNormCui}-${second.rxNormCui}`,
          startIndex: i,
          endIndex: j,
          startX: nodePositions[i].x,
          startY: nodePositions[i].y,
          endX: nodePositions[j].x,
          endY: nodePositions[j].y,
          pairResult,
          firstMed: first,
          secondMed: second,
          strokeColor: classification.color,
          strokeWidth: 3,
          label: classification.label,
        });

        continue;
      }

      /*
       * TWOSIDES is deliberately represented separately:
       * blue dashed edge = pharmacovigilance signal.
       */
      if (twosides) {
        edges.push({
          id: `${first.rxNormCui}-${second.rxNormCui}`,
          startIndex: i,
          endIndex: j,
          startX: nodePositions[i].x,
          startY: nodePositions[i].y,
          endX: nodePositions[j].x,
          endY: nodePositions[j].y,
          pairResult,
          firstMed: first,
          secondMed: second,
          strokeColor: "#0284c7",
          strokeDash: "7 5",
          strokeWidth: 2.5,
          label: "TWOSIDES PV Signal",
        });
      }
    }
  }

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
              Each node represents a selected medication. Edges are drawn
              only when the currently indexed EGISE evidence supports a
              relationship between two medications.
            </p>
          </div>

          <div className="shrink-0 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] px-3 py-2 text-xs">
            <span className="font-semibold text-[var(--egise-text)]">
              {edges.length}
            </span>{" "}
            <span className="text-[var(--egise-text-muted)]">
              supported {edges.length === 1 ? "edge" : "edges"}
            </span>
          </div>
        </div>
      </div>

      {/* Network Canvas */}
      <div className="flex items-center justify-center overflow-hidden bg-[var(--egise-background)] p-3">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full max-w-3xl select-none"
        >
          {/* Subtle guide circle */}
          <circle
            cx={centerX}
            cy={centerY}
            r={radius}
            fill="none"
            stroke="currentColor"
            className="text-[var(--egise-border)]"
            strokeDasharray="3 7"
            strokeWidth={1}
          />

          {/* Edges */}
          {edges.map((edge) => {
            const isHovered =
              hoveredEdgeId === edge.id ||
              hoveredNodeIndex === edge.startIndex ||
              hoveredNodeIndex === edge.endIndex;

            const midX = (edge.startX + edge.endX) / 2;
            const midY = (edge.startY + edge.endY) / 2;

            const labelWidth =
              edge.label.length > 28
                ? 185
                : edge.label.length > 20
                  ? 155
                  : 130;

            return (
              <g
                key={edge.id}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredEdgeId(edge.id)}
                onMouseLeave={() => setHoveredEdgeId(null)}
                onClick={() =>
                  onSelectPair(
                    edge.pairResult,
                    edge.firstMed,
                    edge.secondMed,
                  )
                }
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
                  strokeWidth={
                    isHovered
                      ? edge.strokeWidth + 1.5
                      : edge.strokeWidth
                  }
                  strokeDasharray={edge.strokeDash}
                  strokeOpacity={isHovered ? 1 : 0.82}
                />

                {/* Edge label */}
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
                    strokeWidth={isHovered ? 1.8 : 1}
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
              </g>
            );
          })}

          {/* Nodes */}
          {medications.map((med, index) => {
            const pos = nodePositions[index];

            const isHovered = hoveredNodeIndex === index;

            const isConnectedToHoveredEdge =
              hoveredEdgeId !== null &&
              edges.some(
                (edge) =>
                  edge.id === hoveredEdgeId &&
                  (edge.startIndex === index ||
                    edge.endIndex === index),
              );

            const highlighted =
              isHovered || isConnectedToHoveredEdge;

            return (
              <g
                key={med.rxNormCui}
                transform={`translate(${pos.x}, ${pos.y})`}
                className="cursor-pointer"
                onMouseEnter={() =>
                  setHoveredNodeIndex(index)
                }
                onMouseLeave={() =>
                  setHoveredNodeIndex(null)
                }
                onClick={() => onSelectDrug?.(med)}
              >
                {/* Node */}
                <circle
                  r={highlighted ? 29 : 25}
                  fill="var(--egise-card)"
                  stroke={
                    highlighted
                      ? "var(--egise-primary)"
                      : "var(--egise-border-strong)"
                  }
                  strokeWidth={highlighted ? 3 : 2}
                />

                {/* Node identifier */}
                <text
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill="currentColor"
                  className="text-[var(--egise-primary)]"
                  fontSize="12"
                  fontWeight="700"
                >
                  Rx{index + 1}
                </text>

                {/* Drug name */}
                <g
                  transform={`translate(0, ${
                    pos.y > centerY ? 40 : -40
                  })`}
                >
                  <rect
                    x="-75"
                    y="-11"
                    width="150"
                    height="22"
                    rx="5"
                    fill="var(--egise-card)"
                    stroke="var(--egise-border)"
                    strokeWidth="1"
                  />

                  <text
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="currentColor"
                    className="text-[var(--egise-text-secondary)]"
                    fontSize="9.5"
                    fontWeight="600"
                  >
                    {med.name.length > 23
                      ? `${med.name.slice(0, 21)}…`
                      : med.name}
                  </text>
                </g>
              </g>
            );
          })}
        </svg>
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

                <span className="text-[11px] text-[var(--egise-text-secondary)]">
                  Interaction Classified: Major
                </span>
              </div>

              {/* Moderate */}
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-7 rounded-full bg-orange-500" />

                <span className="text-[11px] text-[var(--egise-text-secondary)]">
                  Interaction Classified: Moderate
                </span>
              </div>

              {/* Minor */}
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-7 rounded-full bg-yellow-500" />

                <span className="text-[11px] text-[var(--egise-text-secondary)]">
                  Interaction Classified: Minor
                </span>
              </div>

              {/* Unknown */}
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-7 rounded-full bg-slate-400" />

                <span className="text-[11px] text-[var(--egise-text-secondary)]">
                  Interaction Classified: Unknown
                </span>
              </div>

              {/* TWOSIDES */}
              <div className="flex items-center gap-2">
                <span className="w-7 border-t-2 border-dashed border-sky-600" />

                <span className="text-[11px] text-[var(--egise-text-secondary)]">
                  TWOSIDES PV Signal
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-900/60 dark:bg-blue-950/20">
            <p className="text-[11px] leading-5 text-slate-600 dark:text-slate-300">
              <strong className="font-semibold text-[var(--egise-primary)]">
                Important:
              </strong>{" "}
              every medication pair is evaluated. Pairs without supported
              DDInter or TWOSIDES evidence do not receive an edge. Therefore,
              an absent edge should not be interpreted as proof that no
              interaction exists.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}