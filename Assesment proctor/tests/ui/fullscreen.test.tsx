// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  exitDocumentFullscreen,
  isDocumentFullscreen,
  requestDocumentFullscreen,
} from "@/lib/fullscreen";
import { useProctoringTelemetry } from "@/hooks/useProctoringTelemetry";

describe("Fullscreen Browser Integration", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: null,
    });
    Object.defineProperty(document, "webkitFullscreenElement", {
      configurable: true,
      value: undefined,
    });
  });

  it("handles standard requestFullscreen, webkit fallback, and browser rejection", async () => {
    const reqMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document.documentElement, "requestFullscreen", {
      configurable: true,
      value: reqMock,
    });

    const okRes = await requestDocumentFullscreen();
    expect(okRes).toEqual({ ok: true });
    expect(reqMock).toHaveBeenCalledTimes(1);

    // Rejection returns descriptive error instead of silently swallowing
    reqMock.mockRejectedValueOnce(new Error("Permissions check failed"));
    const failRes = await requestDocumentFullscreen();
    expect(failRes.ok).toBe(false);
    if (!failRes.ok) {
      expect(failRes.error).toContain("Permissions check failed");
    }

    // Webkit fallback
    Object.defineProperty(document.documentElement, "requestFullscreen", {
      configurable: true,
      value: undefined,
    });
    const webkitMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document.documentElement, "webkitRequestFullscreen", {
      configurable: true,
      value: webkitMock,
    });
    const wkRes = await requestDocumentFullscreen();
    expect(wkRes).toEqual({ ok: true });
    expect(webkitMock).toHaveBeenCalledTimes(1);
  });

  it("detects fullscreenElement and safely exits only when active", async () => {
    const exitMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document, "exitFullscreen", {
      configurable: true,
      value: exitMock,
    });

    expect(isDocumentFullscreen()).toBe(false);
    await exitDocumentFullscreen();
    expect(exitMock).not.toHaveBeenCalled();

    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: document.documentElement,
    });
    expect(isDocumentFullscreen()).toBe(true);
    await exitDocumentFullscreen();
    expect(exitMock).toHaveBeenCalledTimes(1);
  });

  it("syncs fullscreen health immediately on activation and handles exit/return transitions", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    vi.stubGlobal("fetch", fetchMock);

    // Initially NOT in fullscreen when hook mounts (before SystemCheckGate finishes)
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: null,
    });

    const { result, rerender } = renderHook(
      ({ active }) =>
        useProctoringTelemetry({
          sessionId: "sess-fs",
          sessionToken: "tok-fs",
          streams: null,
          active,
        }),
      { initialProps: { active: false } }
    );

    expect(result.current.health.fullscreen).toBe(false);

    // Simulate SystemCheckGate entering fullscreen BEFORE activating telemetry
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: document.documentElement,
    });
    rerender({ active: true });

    // Must sync immediately without waiting for another fullscreenchange event
    expect(result.current.health.fullscreen).toBe(true);

    // Candidate exits fullscreen
    act(() => {
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        value: null,
      });
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(result.current.health.fullscreen).toBe(false);
    expect(result.current.highViolationCount).toBe(1);

    // Candidate clicks Return to Fullscreen and syncFullscreenState runs
    act(() => {
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        value: document.documentElement,
      });
      result.current.syncFullscreenState();
    });
    expect(result.current.health.fullscreen).toBe(true);

    vi.unstubAllGlobals();
  });
});
