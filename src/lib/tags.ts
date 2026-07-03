"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Tag } from "./types";

/** Trim + collapse inner whitespace; the canonical stored form of a tag name. */
export function normalizeTagName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/** Case-insensitive dedupe preserving the first spelling & order. */
export function dedupeTagNames(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const n = normalizeTagName(raw);
    if (!n) continue;
    const key = n.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(n);
  }
  return out;
}

export interface SaveTradeTagsResult {
  error: string | null;
  /** The Tag rows now attached to the trade (for optimistic UI updates). */
  attached: Tag[];
}

/**
 * Reconcile a trade's tags to exactly `names` (free-form creation included):
 * missing tags are created (deduped case-insensitively against the user's
 * existing tags), then the join rows are replaced. Names are normalized first.
 */
export async function saveTradeTags(
  supabase: SupabaseClient,
  userId: string,
  tradeId: string,
  names: string[],
  existingTags: Tag[]
): Promise<SaveTradeTagsResult> {
  const wanted = dedupeTagNames(names);

  // Resolve each wanted name to a tag id, creating the ones that don't exist.
  const byLower = new Map(existingTags.map((t) => [t.name.toLowerCase(), t] as const));
  const toCreate = wanted.filter((n) => !byLower.has(n.toLowerCase()));

  if (toCreate.length > 0) {
    const { data: created, error } = await supabase
      .from("tags")
      .insert(toCreate.map((name) => ({ user_id: userId, name })))
      .select();
    if (error) {
      // 23505 = unique violation: a concurrent save created the same tag(s).
      // Re-read and resolve instead of failing the whole save.
      if (error.code === "23505") {
        const { data: all, error: reread } = await supabase.from("tags").select("*");
        if (reread) return { error: reread.message, attached: [] };
        for (const t of (all ?? []) as Tag[]) byLower.set(t.name.toLowerCase(), t);
      } else {
        return { error: error.message, attached: [] };
      }
    } else {
      for (const t of (created ?? []) as Tag[]) byLower.set(t.name.toLowerCase(), t);
    }
  }

  const attached = wanted
    .map((n) => byLower.get(n.toLowerCase()))
    .filter((t): t is Tag => t != null);

  // Replace the join set (delete then insert — the trade's tag list is small).
  const { error: delErr } = await supabase.from("trade_tags").delete().eq("trade_id", tradeId);
  if (delErr) return { error: delErr.message, attached: [] };
  if (attached.length > 0) {
    const { error: insErr } = await supabase
      .from("trade_tags")
      .insert(attached.map((t) => ({ trade_id: tradeId, tag_id: t.id, user_id: userId })));
    if (insErr) return { error: insErr.message, attached: [] };
  }
  return { error: null, attached };
}
