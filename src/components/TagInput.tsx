"use client";

import { useMemo, useRef, useState } from "react";
import { normalizeTagName } from "@/lib/tags";

// Chips input for free-form tags: Enter/comma or the "הוסף" button commits the
// typed text; existing tags render as tappable "+ name" chips IN THE NORMAL
// FLOW below the input — never as a floating overlay, so they can't cover the
// form's save button (the recurring mobile bug). Backspace on an empty input
// removes the last chip. Deliberately tiny — tags are optional and must add
// zero friction to fast logging.
export function TagInput({
  value,
  onChange,
  suggestions,
  placeholder = "תגיות (לא חובה)",
}: {
  value: string[];
  onChange: (names: string[]) => void;
  /** Existing tag names for autocomplete. */
  suggestions: string[];
  placeholder?: string;
}) {
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedLower = useMemo(() => new Set(value.map((v) => v.toLowerCase())), [value]);

  const matches = useMemo(() => {
    const q = normalizeTagName(text).toLowerCase();
    return suggestions
      .filter((s) => !selectedLower.has(s.toLowerCase()))
      .filter((s) => (q ? s.toLowerCase().includes(q) : true))
      .slice(0, 8);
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

  // Keeps the input focused when tapping the add button / suggestion chips, so
  // several tags can be added in a row without the keyboard bouncing.
  const keepFocus = (e: React.PointerEvent) => e.preventDefault();

  return (
    <div className="space-y-2">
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
          // A trade saved with text still sitting in the field must not lose it.
          onBlur={() => {
            if (text.trim()) commit(text);
          }}
        />
        {text.trim() !== "" && (
          <button
            type="button"
            onPointerDown={keepFocus}
            onClick={(e) => {
              e.stopPropagation();
              commit(text);
            }}
            className="bg-accent text-white rounded-md px-2.5 py-1 text-xs font-medium shrink-0"
          >
            + הוסף
          </button>
        )}
      </div>

      {/* Existing tags as one-tap chips — in-flow, so the content below (the
          form's save button) is pushed down, never hidden. */}
      {matches.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {matches.map((s) => (
            <button
              key={s}
              type="button"
              onPointerDown={keepFocus}
              onClick={() => commit(s)}
              className="bg-surface-2 border border-border rounded-full px-2.5 py-1 text-xs text-muted hover:text-text hover:border-accent"
            >
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
