"use client";

import React, { useRef } from "react";
import { LANGUAGE_OPTIONS, SupportedLanguage } from "@/lib/assessment-prompt";

interface CodeEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  onPasteTelemetry: (payloadLength: number, preview: string) => void;
  disabled?: boolean;
  language?: SupportedLanguage;
  onLanguageChange?: (nextLang: SupportedLanguage) => void;
}

export function CodeEditor({
  value,
  onChange,
  onPasteTelemetry,
  disabled = false,
  language = "javascript",
  onLanguageChange,
}: CodeEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lineCount = Math.max(1, value.split("\n").length);
  const activeOption =
    LANGUAGE_OPTIONS.find((opt) => opt.id === language) ?? LANGUAGE_OPTIONS[0];

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (disabled) return;
    if (e.key === "Tab") {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = value.slice(0, start) + "  " + value.slice(end);
      onChange(next);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = start + 2;
        }
      });
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    try {
      const text = e.clipboardData?.getData("text/plain") ?? e.clipboardData?.getData("text") ?? "";
      const length = typeof text === "string" ? text.length : 0;
      const preview = typeof text === "string" ? text.slice(0, 60) : "";
      onPasteTelemetry(length, preview);
    } catch {
      // UC-03: Restricted or invalid clipboard access must not throw unhandled exceptions
      onPasteTelemetry(0, "");
    }
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        minHeight: 0,
        height: "100%",
        border: "1px solid var(--border)",
        borderRadius: "8px",
        background: "var(--surface)",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "8px 14px",
          borderBottom: "1px solid var(--border)",
          background: "var(--surface-muted)",
          fontSize: "0.75rem",
          color: "var(--text-secondary)",
        }}
      >
        <span className="mono">{activeOption.filename}</span>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <label htmlFor="language-select" className="visually-hidden">
            Coding Language
          </label>
          <select
            id="language-select"
            aria-label="Coding language"
            value={language}
            disabled={disabled}
            onChange={(e) => onLanguageChange?.(e.target.value as SupportedLanguage)}
            style={{
              font: "inherit",
              fontSize: "0.75rem",
              padding: "4px 8px",
              borderRadius: "5px",
              border: "1px solid var(--border-strong)",
              background: "var(--surface)",
              color: "var(--text)",
              cursor: disabled ? "not-allowed" : "pointer",
            }}
          >
            {LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div
        style={{
          display: "flex",
          flex: 1,
          minHeight: 0,
          overflow: "auto",
          position: "relative",
        }}
      >
        <div
          aria-hidden="true"
          className="mono"
          style={{
            padding: "14px 10px 14px 14px",
            textAlign: "right",
            color: "var(--text-muted)",
            fontSize: "0.8125rem",
            lineHeight: "1.6",
            userSelect: "none",
            borderRight: "1px solid var(--border)",
            background: "var(--surface-muted)",
            minWidth: "44px",
          }}
        >
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i + 1}>{i + 1}</div>
          ))}
        </div>

        <label htmlFor="assessment-code-editor" className="visually-hidden">
          Code Editor
        </label>
        <textarea
          ref={textareaRef}
          id="assessment-code-editor"
          name="code"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          disabled={disabled}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          aria-label="Assessment code editor"
          className="mono"
          style={{
            flex: 1,
            width: "100%",
            border: "none",
            outline: "none",
            resize: "none",
            padding: "14px 16px",
            fontSize: "0.875rem",
            lineHeight: "1.6",
            background: disabled ? "var(--surface-muted)" : "var(--surface)",
            color: "var(--text)",
            tabSize: 2,
          }}
        />
      </div>
    </div>
  );
}
