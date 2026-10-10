import { formatHistoryDate } from "../../lib/dateUtils";
import type { HistoryRecord } from "../../types";
import Modal from "./Modal";

type DeleteHistoryModalProps = {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  record: HistoryRecord | null;
  isDeleting: boolean;
  errorMessage?: string | null;
};

export default function DeleteHistoryModal({
  isOpen,
  onClose,
  onConfirm,
  record,
  isDeleting,
  errorMessage,
}: DeleteHistoryModalProps) {
  if (!isOpen || !record) {
    return null;
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!isDeleting) {
          onClose();
        }
      }}
      title="Delete Interaction History"
      maxWidth="md"
    >
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-[var(--egise-text)]">
          This saved analysis will be permanently removed from your clinical history log.
        </p>

        <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-3 text-xs">
          <p className="font-semibold text-[var(--egise-text)] break-words">
            {record.medications.map((m) => m.name).join(" + ")}
          </p>
          <p className="mt-1 text-xs text-[var(--egise-text-muted)]">
            {formatHistoryDate(record.createdAt)} • {record.pairCount}{" "}
            {record.pairCount === 1 ? "pair" : "pairs"} evaluated
          </p>
        </div>

        {errorMessage && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
            {errorMessage}
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={isDeleting}
            onClick={() => {
              if (!isDeleting) {
                onClose();
              }
            }}
            className="cursor-pointer rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] px-4 py-2 text-xs font-semibold text-[var(--egise-text-secondary)] transition hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isDeleting}
            onClick={onConfirm}
            className="cursor-pointer rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-rose-700 active:opacity-90 disabled:opacity-50"
          >
            {isDeleting ? "Deleting..." : "Delete History"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
