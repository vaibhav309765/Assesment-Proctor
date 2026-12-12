"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileJson,
  RotateCcw,
  Upload,
} from "lucide-react";
import type { AssessmentQuestion } from "@/lib/assessment-prompt";

const SAMPLE_TEMPLATE = {
  questions: [
    {
      id: "q-two-sum-01",
      title: "Two Sum",
      difficulty: "Easy",
      timeLimitMinutes: 15,
      language: "JavaScript / TypeScript / Python / Java / C++",
      prompt:
        "Given an array of integers `nums` and an integer `target`, return indices of the two numbers such that they add up to `target`.",
      examples: [
        {
          input: "nums = [2, 7, 11, 15], target = 9",
          output: "[0, 1]",
          explanation: "Because nums[0] + nums[1] == 9, we return [0, 1].",
        },
      ],
      constraints: [
        "2 <= nums.length <= 10^4",
        "-10^9 <= nums[i] <= 10^9",
        "Only one valid answer exists.",
      ],
      entryFunction: {
        js: "twoSum",
        python: "two_sum",
      },
      starterCode: {
        javascript:
          "function twoSum(nums, target) {\n  // TODO: Return [i, j]\n  return [];\n}\n",
        typescript:
          "function twoSum(nums: number[], target: number): number[] {\n  // TODO: Return [i, j]\n  return [];\n}\n",
        python:
          "def two_sum(nums, target):\n    # TODO: Return [i, j]\n    return []\n",
      },
      testCases: [
        {
          id: "tc-1",
          name: "Basic pair at start",
          args: [[2, 7, 11, 15], 9],
          expected: [0, 1],
        },
        {
          id: "tc-2",
          name: "Pair in middle",
          args: [[3, 2, 4], 6],
          expected: [1, 2],
        },
        {
          id: "tc-3",
          name: "Duplicate numbers",
          args: [[3, 3], 6],
          expected: [0, 1],
        },
      ],
    },
  ],
};

export function QuestionUploader() {
  const [questions, setQuestions] = useState<AssessmentQuestion[]>([]);
  const [source, setSource] = useState<"uploaded" | "default">("default");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadQuestions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/questions", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setQuestions(Array.isArray(data.questions) ? data.questions : []);
      setSource(data.source === "uploaded" ? "uploaded" : "default");
    } catch {
      setError("Failed to load current question set.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQuestions();
  }, [loadQuestions]);

  const submitJsonPayload = async (rawText: string) => {
    setError(null);
    setSuccess(null);

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      setError("Invalid JSON syntax. Please check your file or pasted JSON.");
      return;
    }

    setUploading(true);
    try {
      const res = await fetch("/api/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `Upload failed (HTTP ${res.status}).`);
        return;
      }
      setQuestions(Array.isArray(data.questions) ? data.questions : []);
      setSource("uploaded");
      setSuccess(
        `Uploaded ${data.count ?? data.questions?.length ?? 0} question(s) successfully.`
      );
      setJsonText("");
    } catch {
      setError("Network error while uploading questions.");
    } finally {
      setUploading(false);
    }
  };

  const handleFile = async (file: File) => {
    setError(null);
    setSuccess(null);
    if (!file.name.toLowerCase().endsWith(".json") && file.type !== "application/json") {
      setError("Please upload a .json question set file.");
      return;
    }
    const text = await file.text();
    setJsonText(text);
    await submitJsonPayload(text);
  };

  const handleReset = async () => {
    setError(null);
    setSuccess(null);
    setUploading(true);
    try {
      const res = await fetch("/api/questions", { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Failed to reset question set.");
        return;
      }
      setQuestions(Array.isArray(data.questions) ? data.questions : []);
      setSource("default");
      setSuccess("Reverted to the default Sliding Window Rate Limiter question.");
    } catch {
      setError("Network error while resetting question set.");
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([JSON.stringify(SAMPLE_TEMPLATE, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "question-set-template.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ maxWidth: "960px", margin: "40px auto 64px", padding: "0 24px" }}>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          marginBottom: "24px",
        }}
      >
        <div>
          <h1
            style={{
              margin: "0 0 4px",
              fontSize: "1.375rem",
              fontWeight: 600,
              letterSpacing: "-0.02em",
            }}
          >
            Exam Question Set
          </h1>
          <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--text-secondary)" }}>
            Upload a JSON file or paste a custom question set to use in proctored exams.
          </p>
        </div>

        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ minHeight: "34px", padding: "4px 12px", fontSize: "0.8125rem" }}
            onClick={handleDownloadTemplate}
          >
            <Download size={14} aria-hidden="true" />
            Download Template
          </button>
          <Link
            href="/"
            className="btn btn-secondary"
            style={{ minHeight: "34px", padding: "4px 12px", fontSize: "0.8125rem" }}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            Back to Exam
          </Link>
        </div>
      </div>

      {/* Upload Dropzone */}
      <section
        aria-label="Upload question set"
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: "10px",
          padding: "24px",
          marginBottom: "20px",
        }}
      >
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleFile(file);
          }}
          style={{
            border: `2px dashed ${isDragging ? "var(--text)" : "var(--border)"}`,
            borderRadius: "8px",
            padding: "28px 20px",
            textAlign: "center",
            background: isDragging ? "var(--surface-muted)" : "transparent",
            transition: "border-color 150ms ease, background 150ms ease",
          }}
        >
          <FileJson
            size={28}
            strokeWidth={1.5}
            aria-hidden="true"
            style={{ marginBottom: "8px", color: "var(--text-secondary)" }}
          />
          <p style={{ margin: "0 0 4px", fontSize: "0.9375rem", fontWeight: 500 }}>
            Drop a <span className="mono">.json</span> question set file here
          </p>
          <p style={{ margin: "0 0 14px", fontSize: "0.8125rem", color: "var(--text-muted)" }}>
            Accepts an array of questions, <code>{`{ "questions": [...] }`}</code>, or a single question object.
          </p>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
              e.target.value = "";
            }}
          />

          <button
            type="button"
            className="btn btn-primary"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={14} aria-hidden="true" />
            {uploading ? "Uploading…" : "Choose JSON File"}
          </button>
        </div>

        {/* Paste JSON option */}
        <div style={{ marginTop: "20px" }}>
          <label
            htmlFor="question-json-input"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontSize: "0.8125rem",
              fontWeight: 600,
              marginBottom: "8px",
            }}
          >
            <span>Or paste JSON directly</span>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: "28px", padding: "2px 10px", fontSize: "0.75rem" }}
              onClick={() => setJsonText(JSON.stringify(SAMPLE_TEMPLATE, null, 2))}
            >
              Load Sample
            </button>
          </label>
          <textarea
            id="question-json-input"
            className="mono"
            rows={8}
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            placeholder='{"questions": [{"title": "...", "prompt": "...", "timeLimitMinutes": 15}]}'
            style={{
              width: "100%",
              padding: "12px",
              fontSize: "0.8125rem",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--surface-muted)",
              color: "var(--text)",
              resize: "vertical",
            }}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "10px" }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={uploading || !jsonText.trim()}
              onClick={() => void submitJsonPayload(jsonText)}
            >
              <Upload size={14} aria-hidden="true" />
              Save Question Set
            </button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              marginTop: "14px",
              padding: "10px 12px",
              borderRadius: "6px",
              border: "1px solid var(--danger-border)",
              background: "var(--danger-bg)",
              color: "var(--danger)",
              fontSize: "0.875rem",
            }}
          >
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div
            role="status"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              marginTop: "14px",
              padding: "10px 12px",
              borderRadius: "6px",
              border: "1px solid var(--success-border, var(--border))",
              background: "var(--surface-muted)",
              color: "var(--success)",
              fontSize: "0.875rem",
            }}
          >
            <CheckCircle2 size={16} aria-hidden="true" />
            <span>{success}</span>
          </div>
        )}
      </section>

      {/* Active Question Bank */}
      <section
        aria-label="Active questions"
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: "10px",
          padding: "20px 24px",
        }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            marginBottom: "14px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <h2 style={{ margin: 0, fontSize: "1rem", fontWeight: 600 }}>
              Active Questions ({questions.length})
            </h2>
            <span className={`badge ${source === "uploaded" ? "badge-success" : ""}`}>
              {source === "uploaded" ? "Uploaded" : "Default"}
            </span>
          </div>

          {source === "uploaded" && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={uploading}
              style={{ minHeight: "32px", padding: "4px 10px", fontSize: "0.75rem" }}
              onClick={() => void handleReset()}
            >
              <RotateCcw size={13} aria-hidden="true" />
              Reset to Default
            </button>
          )}
        </div>

        {loading ? (
          <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--text-muted)" }}>
            Loading questions…
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            {questions.map((q) => (
              <article
                key={q.id}
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: "8px",
                  padding: "14px 16px",
                  background: "var(--bg)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                    marginBottom: "6px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span style={{ fontWeight: 600, fontSize: "0.9375rem" }}>{q.title}</span>
                    <span className="badge">{q.difficulty}</span>
                    <span className="badge">{q.timeLimitMinutes} min</span>
                  </div>
                  <span className="mono" style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                    {q.testCases?.length
                      ? `${q.testCases.length} test cases`
                      : q.id === "q-rate-limiter-01"
                        ? "5 built-in test cases"
                        : "Heuristic scoring"}
                  </span>
                </div>
                <p
                  style={{
                    margin: 0,
                    fontSize: "0.8125rem",
                    color: "var(--text-secondary)",
                    display: "-webkit-box",
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                  }}
                >
                  {q.prompt}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
