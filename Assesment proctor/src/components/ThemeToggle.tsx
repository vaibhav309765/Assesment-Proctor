"use client";

import React, { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

const THEME_STORAGE_KEY = "proctor_theme";

export function ThemeToggle() {
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      const initial =
        saved === "dark" ||
        (!saved && window.matchMedia?.("(prefers-color-scheme: dark)").matches)
          ? "dark"
          : "light";
      setTheme(initial);
      document.documentElement.setAttribute("data-theme", initial);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore
    }
  };

  return (
    <button
      type="button"
      onClick={toggleTheme}
      className="btn btn-secondary"
      aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      style={{ minHeight: "34px", padding: "4px 10px", fontSize: "0.8125rem" }}
    >
      {theme === "dark" ? (
        <>
          <Sun size={14} aria-hidden="true" />
          <span>Light</span>
        </>
      ) : (
        <>
          <Moon size={14} aria-hidden="true" />
          <span>Dark</span>
        </>
      )}
    </button>
  );
}
