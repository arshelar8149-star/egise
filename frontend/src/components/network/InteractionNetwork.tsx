import { useState } from "react";

import { findPairResultForPair } from "../../lib/utils";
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

  const width = 740;
  const height = 540;

  const centerX = width / 2;
  const centerY = height / 2;

  const radius =
    medications.length === 2
      ? 185
      : Math.min(centerX, centerY) - 85;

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
   * - TWOSIDES evidence -> blue solid edge
   * - No supported evidence -> black solid edge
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
        const classification = getClassificationStyle(ddinter.level);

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
       * TWOSIDES is represented as a solid blue
       * pharmacovigilance signal edge.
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
          strokeWidth: 2.5,
          label: "TWOSIDES PV Signal",
        });

        continue;
      }

      /*
       * No supported interaction evidence.
       *
       * The pair was evaluated, so represent it with
       * a solid black line.
       */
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
        strokeColor: "#000000",
        strokeWidth: 2,
        label: "No supported evidence identified",
      });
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
              Each node represents a selected medication. Every evaluated
              medication pair is shown in the network.
            </p>
          </div>

          <div className="shrink-0 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] px-3 py-2 text-xs">
            <span className="font-semibold text-[var(--egise-text)]">
              {edges.length}
            </span>{" "}
            <span className="text-[var(--egise-text-muted)]">
              evaluated {edges.length === 1 ? "pair" : "pairs"}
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
          {/* Edges */}
          {edges.map((edge) => {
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
                <title>{`${drugName}${strength ? ` ${strength}` : ""} - ${formBadge}`}</title>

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
                      : "var(--egise-border)"
                  }
                  strokeWidth={highlighted ? 2.5 : 1.5}
                  className="transition-all duration-150"
                  style={{
                    filter: highlighted
                      ? "drop-shadow(0 6px 14px rgba(0, 0, 0, 0.14))"
                      : "drop-shadow(0 2px 5px rgba(0, 0, 0, 0.06))",
                  }}
                />

                {/* Rx Index Pill Badge */}
                <g transform={`translate(${cardWidth / 2 - 24}, ${-cardHeight / 2 + 10})`}>
                  <rect
                    x="-6"
                    y="-5"
                    width="26"
                    height="14"
                    rx="4"
                    fill="var(--egise-primary)"
                    fillOpacity="0.12"
                  />
                  <text
                    x="7"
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

                {/* Dosage Form & Route */}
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
                <span className="h-2.5 w-7 rounded-full bg-sky-600" />

                <span className="text-[11px] text-[var(--egise-text-secondary)]">
                  TWOSIDES PV Signal
                </span>
              </div>

              {/* No supported evidence */}
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-7 rounded-full bg-black" />

                <span className="text-[11px] text-[var(--egise-text-secondary)]">
                  Pair evaluated; no supported interaction evidence identified
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-900/60 dark:bg-blue-950/20">
            <p className="text-[11px] leading-5 text-slate-600 dark:text-slate-300">
              <strong className="font-semibold text-[var(--egise-primary)]">
                Important:
              </strong>{" "}
              every medication pair is evaluated. A black line means that the
              pair was evaluated but no supported interaction evidence was
              identified in the currently indexed sources. It should not be
              interpreted as proof that no interaction exists.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}