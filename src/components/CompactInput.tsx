"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Send } from "lucide-react";

const MAX_PX = 88; // three lines: more would run past the circle's curved edge; the field then scrolls inside itself

/**
 * The Assistant's text field: a compact one-line capsule that expands while it is focused or holds text, grows
 * with its content up to a maximum, and collapses again on blur only when it is empty. A draft is never cleared
 * by focus changes. Enter sends, Shift+Enter adds a line.
 */
export default function CompactInput({
  value,
  onChange,
  onSend,
  disabled,
  busy,
  placeholder,
  sendLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  disabled?: boolean;
  busy?: boolean;
  placeholder: string;
  sendLabel: string;
}) {
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const expanded = focused || value.length > 0;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_PX)}px`;
    el.style.overflowY = el.scrollHeight > MAX_PX ? "auto" : "hidden";
  }, [value, expanded]);

  // Keep the caret visible above the on-screen keyboard.
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [focused, value]);

  return (
    <div className="assistant-orb-input stan-compact" data-expanded={expanded ? "true" : "false"}>
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onSend();
          }
        }}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={placeholder}
        enterKeyHint="send"
        rows={1}
      />
      {expanded && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()} // keep the keyboard open while tapping Send
          onClick={onSend}
          disabled={disabled || !value.trim()}
          className="stan-compact-send"
          aria-label={sendLabel}
          title={sendLabel}
          data-testid="stan-send"
        >
          {busy ? "…" : <Send size={16} />}
        </button>
      )}
    </div>
  );
}
