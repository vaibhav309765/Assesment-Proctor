// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { CodeEditor } from "@/components/CodeEditor";
import { SystemCheckGate } from "@/components/SystemCheckGate";

function createMockTrack(kind: "video" | "audio", displaySurface?: string) {
  return {
    kind,
    readyState: "live",
    enabled: true,
    muted: false,
    stop: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getSettings: () => (displaySurface ? { displaySurface } : {}),
  } as unknown as MediaStreamTrack;
}

function createMockStream(kind: "video" | "audio", displaySurface?: string) {
  const track = createMockTrack(kind, displaySurface);
  return {
    getTracks: () => [track],
    getVideoTracks: () => (kind === "video" ? [track] : []),
    getAudioTracks: () => (kind === "audio" ? [track] : []),
  } as unknown as MediaStream;
}

describe("UI Features: Dark Mode, Language Switcher, System Access & Fullscreen Gate", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("toggles dark mode and persists preference", () => {
    render(<ThemeToggle />);
    const btn = screen.getByRole("button", { name: /switch to dark mode/i });
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");

    fireEvent.click(btn);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(localStorage.getItem("proctor_theme")).toBe("dark");

    fireEvent.click(screen.getByRole("button", { name: /switch to light mode/i }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(localStorage.getItem("proctor_theme")).toBe("light");
  });

  it("allows changing coding language in CodeEditor", () => {
    const onLanguageChange = vi.fn();
    render(
      <CodeEditor
        value="function createRateLimiter() {}"
        onChange={vi.fn()}
        onPasteTelemetry={vi.fn()}
        language="javascript"
        onLanguageChange={onLanguageChange}
      />
    );

    expect(screen.getByText("solution.js")).toBeTruthy();
    const select = screen.getByLabelText(/coding language/i) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "python" } });
    expect(onLanguageChange).toHaveBeenCalledWith("python");
  });

  it("blocks launch on multi-monitor or non-monitor share, and launches in fullscreen when all checks pass", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    // Mock AudioContext for Mic check
    class MockAudioContext {
      state = "running";
      createMediaStreamSource() {
        return { connect: vi.fn() };
      }
      createAnalyser() {
        return {
          fftSize: 256,
          frequencyBinCount: 128,
          getByteTimeDomainData: (arr: Uint8Array) => arr.fill(140),
        };
      }
      close = vi.fn().mockResolvedValue(undefined);
    }
    vi.stubGlobal("AudioContext", MockAudioContext);

    // Mock Canvas & Video element dimensions for reference photo capture
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
      "data:image/jpeg;base64,MOCKREF"
    );
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", {
      configurable: true,
      get: () => 640,
    });
    Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", {
      configurable: true,
      get: () => 360,
    });
    vi.spyOn(HTMLVideoElement.prototype, "play").mockResolvedValue(undefined);

    // Mock requestAnimationFrame
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    // Mock requestFullscreen
    const requestFullscreenMock = vi.fn().mockResolvedValue(undefined);
    document.documentElement.requestFullscreen = requestFullscreenMock;

    // 1. Start with single monitor = false (multi-monitor detected)
    Object.defineProperty(window.screen, "isExtended", {
      configurable: true,
      get: () => true,
    });

    const getUserMediaMock = vi.fn(async (constraints: MediaStreamConstraints) => {
      return constraints.video ? createMockStream("video") : createMockStream("audio");
    });
    const getDisplayMediaMock = vi
      .fn()
      // First attempt: user shares a browser tab -> must be rejected!
      .mockResolvedValueOnce(createMockStream("video", "browser"))
      // Second attempt: user shares entire screen ("monitor") -> accepted!
      .mockResolvedValueOnce(createMockStream("video", "monitor"));

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: getUserMediaMock,
        getDisplayMedia: getDisplayMediaMock,
      },
    });

    const onLaunch = vi.fn().mockResolvedValue(undefined);
    render(
      <SystemCheckGate
        onLaunch={onLaunch}
        isStarting={false}
        externalError={null}
      />
    );

    const launchBtn = screen.getByRole("button", {
      name: /enter fullscreen & start 15-minute test/i,
    }) as HTMLButtonElement;
    expect(launchBtn.disabled).toBe(true);

    // Multi-monitor failure visible
    await waitFor(() => {
      expect(screen.getByText(/multiple displays detected/i)).toBeTruthy();
    });

    // Disconnect extra monitor and re-check
    Object.defineProperty(window.screen, "isExtended", {
      configurable: true,
      get: () => false,
    });
    fireEvent.click(screen.getByRole("button", { name: /re-check/i }));
    await waitFor(() => {
      expect(screen.getByText(/single display verified/i)).toBeTruthy();
    });

    // Fill identity & consent
    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: "Ada Lovelace" },
    });
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "ada@example.com" },
    });
    fireEvent.click(screen.getByLabelText(/i consent to continuous camera/i));

    // Enable Camera & wait for warm-up snapshot
    fireEvent.click(screen.getByRole("button", { name: /enable camera/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    await waitFor(() => {
      expect(screen.getByText(/reference photo captured/i)).toBeTruthy();
    });

    // Enable Mic
    fireEvent.click(screen.getByRole("button", { name: /enable mic/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /re-test mic/i })).toBeTruthy();
    });

    // First Screen Share attempt ("browser" tab) -> rejected
    fireEvent.click(screen.getByRole("button", { name: /share entire screen/i }));
    await waitFor(() => {
      expect(screen.getByText(/entire screen sharing is required/i)).toBeTruthy();
    });
    expect(launchBtn.disabled).toBe(true);

    // Second Screen Share attempt ("monitor") -> accepted & launch button unlocks
    fireEvent.click(screen.getByRole("button", { name: /share entire screen/i }));
    await waitFor(() => {
      expect(screen.getByText(/entire screen verified/i)).toBeTruthy();
      expect(launchBtn.disabled).toBe(false);
    });

    // Click launch -> triggers fullscreen & calls onLaunch
    fireEvent.click(launchBtn);
    await waitFor(() => {
      expect(requestFullscreenMock).toHaveBeenCalledTimes(1);
      expect(onLaunch).toHaveBeenCalledTimes(1);
    });

    vi.useRealTimers();
  });
});
