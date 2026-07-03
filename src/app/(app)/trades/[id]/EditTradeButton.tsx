"use client";

import { useState } from "react";
import type { Strategy, Tag, Trade } from "@/lib/types";
import { EditTradeModal } from "../EditTradeModal";

// Inline "edit" entry point for the trade detail page, so the plan fields
// (stop loss, target price, …) can be filled in right where they're shown —
// no need to go back to the list and long-press.
export function EditTradeButton({
  trade,
  strategies,
  allTags,
  initialTagNames,
}: {
  trade: Trade;
  strategies: Strategy[];
  allTags?: Tag[];
  initialTagNames?: string[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="text-xs text-accent hover:underline"
      >
        ✏️ עריכה
      </button>
      {open && (
        <EditTradeModal
          trade={trade}
          strategies={strategies}
          allTags={allTags}
          initialTagNames={initialTagNames}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
