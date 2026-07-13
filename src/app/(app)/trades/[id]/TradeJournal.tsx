"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

// Notes & lessons, editable RIGHT ON the trade screen — no need to open the full
// edit dialog just to jot a note or record a lesson. Each card is always shown
// (even when empty, with a prompt to add) and edits in place: click, type, save.
// Writes the single column directly so the two never overwrite each other.

function JournalCard({
  tradeId,
  column,
  title,
  emptyLabel,
  placeholder,
  initialValue,
}: {
  tradeId: string;
  column: "notes" | "retro_lesson";
  title: string;
  emptyLabel: string;
  placeholder: string;
  initialValue: string | null;
}) {
  const router = useRouter();
  const [value, setValue] = useState(initialValue ?? "");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function startEdit() {
    setDraft(value);
    setError(null);
    setEditing(true);
  }

  async function save() {
    setBusy(true);
    setError(null);
    const next = draft.trim() || null;
    const supabase = createClient();
    const { error } = await supabase.from("trades").update({ [column]: next }).eq("id", tradeId);
    setBusy(false);
    if (error) {
      setError(error.message);
      return;
    }
    setValue(next ?? "");
    setEditing(false);
    router.refresh();
  }

  return (
    <div className="bg-surface border border-border rounded-xl p-5">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-sm uppercase tracking-wide text-muted">{title}</h2>
        {!editing && (
          <button onClick={startEdit} className="text-xs text-accent hover:underline">
            {value ? "✏️ עריכה" : "+ הוספה"}
          </button>
        )}
      </div>

      {editing ? (
        <div className="space-y-2">
          <textarea
            autoFocus
            rows={3}
            className="bg-surface-2 border border-border rounded-md px-3 py-2 outline-none focus:border-accent text-sm w-full"
            value={draft}
            placeholder={placeholder}
            onChange={(e) => setDraft(e.target.value)}
          />
          {error && <p className="text-neg text-sm">{error}</p>}
          <div className="flex items-center gap-2">
            <button
              onClick={save}
              disabled={busy}
              className="bg-accent text-white rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-60"
            >
              {busy ? "שומר…" : "שמירה"}
            </button>
            <button
              onClick={() => setEditing(false)}
              className="text-muted text-sm px-2 py-1.5"
            >
              ביטול
            </button>
          </div>
        </div>
      ) : value ? (
        <p className="text-sm whitespace-pre-wrap">{value}</p>
      ) : (
        <p className="text-muted text-sm">{emptyLabel}</p>
      )}
    </div>
  );
}

export function TradeJournal({
  tradeId,
  notes,
  retroLesson,
}: {
  tradeId: string;
  notes: string | null;
  retroLesson: string | null;
}) {
  return (
    <div className="grid md:grid-cols-2 gap-4">
      <JournalCard
        tradeId={tradeId}
        column="notes"
        title="הערות ברגע הכניסה"
        emptyLabel="עדיין אין הערות. לחצו «הוספה» כדי לכתוב מה ראיתם ברגע הכניסה."
        placeholder="מה ראיתם? למה נכנסתם עכשיו?"
        initialValue={notes}
      />
      <JournalCard
        tradeId={tradeId}
        column="retro_lesson"
        title="לקח בדיעבד"
        emptyLabel="עדיין אין לקח. לחצו «הוספה» כדי לרשום מה למדתם מהעסקה."
        placeholder="מה למדתם? מה הייתם עושים אחרת?"
        initialValue={retroLesson}
      />
    </div>
  );
}
