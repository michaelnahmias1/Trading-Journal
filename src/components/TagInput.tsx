"use client";

import { useMemo, useRef, useState } from "react";
import { normalizeTagName } from "@/lib/tags";

// Chips input for free-form tags: Enter or comma commits the typed text as a
// chip; Backspace on an empty input removes the last chip; suggestions come
// from the user's existing tags (case-insensitive). Deliberately tiny — tags
// are optional and must add zero friction to fast logging.
export function TagInput({
  value,
  onChange,
  suggestions,
  placeholder = "תגיות (לא חובה) — Enter מוסיף",
}: {
  value: string[];
  onChange: (names: string[]) => void;
  /** Existing tag names for autocomplete. */
  suggestions: string[];
  placeholder?: string;
}) {
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedLower = useMemo(() => new Set(value.map((v) => v.toLowerCase())), [value]);

  const matches = useMemo(() => {
    const q = normalizeTagName(text).toLowerCase();
    return suggestions
      .filter((s) => !selectedLower.has(s.toLowerCase()))
      .filter((s) => (q ? s.toLowerCase().includes(q) : true))
      .slice(0, 6);
  }, [text, suggestions, selectedLower]);

  function commit(raw: string) {
    const name = normalizeTagName(raw);
    if (!name || selectedLower.has(name.toLowerCase())) {
      setText("");
      return;
    }
    // Reuse the existing spelling when the same tag already exists.
    const existing = suggestions.find((s) => s.toLowerCase() === name.toLowerCase());
    onChange([...value, existing ?? name]);
    setText("");
  }

  function remove(name: string) {
    onChange(value.filter((v) => v !== name));
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      // Never submit the surrounding form from the tag field.
      e.preventDefault();
      commit(text);
    } else if (e.key === "Backspace" && text === "" && value.length > 0) {
      remove(value[value.length - 1]);
    }
  }

  return (
    <div className="relative">
      <div
        className="bg-surface-2 border border-border rounded-md px-2 py-1.5 text-sm w-full flex flex-wrap items-center gap-1.5 focus-within:border-accent cursor-text"
        onClick={() => inputRef.current?.focus()}
      >
        {value.map((name) => (
          <span
            key={name}
            className="inline-flex items-center gap-1 bg-surface border border-border rounded-full px-2 py-0.5 text-xs"
          >
            {name}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                remove(name);
              }}
              className="text-muted hover:text-neg"
              aria-label={`הסרת התגית ${name}`}
            >
              ✕
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          className="bg-transparent outline-none flex-1 min-w-24 py-0.5"
          value={text}
          placeholder={value.length === 0 ? placeholder : ""}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          // Delay so a click on a suggestion lands before the list closes.
          onBlur={() => {
            setTimeout(() => setFocused(false), 150);
            if (text.trim()) commit(text);
          }}
        />
      </div>

      {focused && matches.length > 0 && (
        <div className="absolute z-40 mt-1 w-full bg-surface border border-border rounded-md shadow-lg overflow-hidden">
          {matches.map((s) => (
            <button
              key={s}
              type="button"
              // mousedown beats the input's blur, so the click always lands.
              onMouseDown={(e) => {
                e.preventDefault();
                commit(s);
              }}
              className="block w-full text-start px-3 py-2 text-sm hover:bg-surface-2"
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
