"use client";

import { useState } from "react";
import { TagInput } from "@/components/TagInput";
import { createClient } from "@/lib/supabase/client";
import { saveTradeTags } from "@/lib/tags";
import type { Tag, Trade } from "@/lib/types";

// Attach/edit a trade's tags straight from the row menu — open AND closed
// trades alike (a "FOMO" entry is known at entry time). Reuses the chips input
// (autocomplete + create-on-type, deduped case-insensitively) and the existing
// tags / trade_tags schema — no parallel model.
export function TagEditorModal({
  trade,
  allTags,
  initialTagNames,
  onClose,
  onSaved,
}: {
  trade: Trade;
  allTags: Tag[];
  initialTagNames: string[];
  onClose: () => void;
  /** The Tag rows now attached — lets the list update optimistically. */
  onSaved: (tradeId: string, attached: Tag[]) => void;
}) {
  const [tagNames, setTagNames] = useState<string[]>(initialTagNames);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setBusy(false);
      setError("לא מחובר.");
      return;
    }
    const { error: err, attached } = await saveTradeTags(
      supabase,
      user.id,
      trade.id,
      tagNames,
      allTags
    );
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    onSaved(trade.id, attached);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="bg-surface border border-border rounded-t-2xl sm:rounded-2xl w-full sm:max-w-md p-5 space-y-4 max-h-[85dvh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">תגיות — {trade.symbol}</h2>
          <button type="button" onClick={onClose} className="text-muted text-sm px-2">
            ✕
          </button>
        </div>

        <TagInput
          value={tagNames}
          onChange={setTagNames}
          suggestions={allTags.map((t) => t.name)}
          placeholder="הקלידו תגית (למשל FOMO) ולחצו הוסף"
        />

        {error && <p className="text-neg text-sm">{error}</p>}

        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={busy}
            className="bg-accent text-white rounded-md px-4 py-2 text-sm font-medium disabled:opacity-60"
          >
            {busy ? "שומר…" : "שמירה"}
          </button>
          <button type="button" onClick={onClose} className="text-muted text-sm px-3 py-2">
            ביטול
          </button>
        </div>
      </form>
    </div>
  );
}
