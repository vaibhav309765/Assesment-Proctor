"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getWebcamAnomalyDetector } from "@/lib/anomaly-detector";
import {
  FaceBoundingBox,
  FaceTrackingStatus,
  FaceViolationStateMachine,
  LiveFaceTracker,
} from "@/lib/face-tracker";
import {
  DEFAULT_ESCALATION_POLICY,
  defaultSeverityForEventType,
  evaluateStrikePolicy,
} from "@/lib/proctoring-logic";
import { EventSeverity, TelemetryEventInput, TelemetryEventType } from "@/lib/types";
import { isDocumentFullscreen } from "@/lib/fullscreen";
import { ProctoringStreams } from "@/components/SystemCheckGate";

interface UseProctoringTelemetryOptions {
  sessionId: string | null;
  sessionToken: string | null;
  referencePhotoUrl?: string | null;
  streams: ProctoringStreams | null;
  active: boolean;
  onStrikeLimitExceeded?: () => void;
}

export interface StreamHealth {
  camera: boolean;
  mic: boolean;
  screen: boolean;
  fullscreen: boolean;
}

export interface LiveFaceTrackingState {
  enabled: boolean;
  status: FaceTrackingStatus;
  faceCount: number;
  facingCamera: boolean;
  confidence: number;
  engine: "native_face_detector" | "canvas_presence_cv";
  boxes: FaceBoundingBox[];
  detail: string;
  lastCheckedAt: number | null;
  violationCaptureCount: number;
}

const FACE_TRACK_INTERVAL_MS = 600;
const FACE_CONSECUTIVE_VIOLATION_TICKS = 2; // ~1.2s sustained absence / looking away / out of frame
const FACE_VIOLATION_COOLDOWN_MS = 8_000;

function captureStreamFrameDataUrl(
  videoEl: HTMLVideoElement,
  maxWidth: number = 480,
  quality: number = 0.6
): string | null {
  if (!videoEl || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = maxWidth;
    canvas.height = Math.round((videoEl.videoHeight / videoEl.videoWidth) * maxWidth) || 270;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", quality);
  } catch {
    return null;
  }
}

export function useProctoringTelemetry({
  sessionId,
  sessionToken,
  referencePhotoUrl = null,
  streams,
  active,
  onStrikeLimitExceeded,
}: UseProctoringTelemetryOptions) {
  const queueRef = useRef<TelemetryEventInput[]>([]);
  const isFocusedRef = useRef<boolean>(true);
  const blurStartedAtRef = useRef<number | null>(null);
  const lastTimestampRef = useRef<number>(0);
  const flushingRef = useRef<boolean>(false);
  const lastScreenViolationAtRef = useRef<number>(0);
  const strikeTriggeredRef = useRef<boolean>(false);

  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);

  const [health, setHealth] = useState<StreamHealth>({
    camera: Boolean(streams?.webcamStream),
    mic: Boolean(streams?.micStream),
    screen: Boolean(streams?.screenStream),
    fullscreen: typeof document !== "undefined" ? Boolean(document.fullscreenElement) : true,
  });

  const [tamperReason, setTamperReason] = useState<string | null>(null);
  const [blurCount, setBlurCount] = useState(0);
  const [warningCount, setWarningCount] = useState(0);
  const [highViolationCount, setHighViolationCount] = useState(0);
  const [snapshotCount, setSnapshotCount] = useState(0);
  const [screenCaptureCount, setScreenCaptureCount] = useState(0);
  const [lastWarningToast, setLastWarningToast] = useState<string | null>(null);
  const [faceTracking, setFaceTracking] = useState<LiveFaceTrackingState>({
    enabled: false,
    status: "initializing",
    faceCount: 0,
    facingCamera: true,
    confidence: 0,
    engine: "canvas_presence_cv",
    boxes: [],
    detail: "Waiting for camera stream…",
    lastCheckedAt: null,
    violationCaptureCount: 0,
  });

  const nextMonotonicIsoTimestamp = useCallback(() => {
    const now = Date.now();
    const next = now > lastTimestampRef.current ? now : lastTimestampRef.current + 1;
    lastTimestampRef.current = next;
    return new Date(next).toISOString();
  }, []);

  const flushQueue = useCallback(async () => {
    if (!sessionToken || flushingRef.current || queueRef.current.length === 0) {
      return;
    }
    const batch = queueRef.current.splice(0, queueRef.current.length);
    flushingRef.current = true;
    try {
      const res = await fetch("/api/sessions/events", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": sessionToken,
        },
        body: JSON.stringify({ events: batch }),
      });
      if (!res.ok && res.status >= 500) {
        queueRef.current.unshift(...batch);
      }
    } catch {
      queueRef.current.unshift(...batch);
    } finally {
      flushingRef.current = false;
    }
  }, [sessionToken]);

  const captureScreenViolationSnapshot = useCallback(
    async (
      triggerType: TelemetryEventType,
      severity: EventSeverity,
      extraMetadata?: Record<string, unknown>
    ) => {
      if (!active || !sessionToken || !screenVideoRef.current) return;
      const now = Date.now();
      // Guard against duplicate back-to-back captures from simultaneous events (e.g., blur + fullscreen exit)
      if (now - lastScreenViolationAtRef.current < 1_500) return;

      const dataUrl = captureStreamFrameDataUrl(screenVideoRef.current, 800, 0.55);
      if (!dataUrl) return;

      lastScreenViolationAtRef.current = now;
      setScreenCaptureCount((c) => c + 1);

      try {
        await fetch("/api/sessions/media", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-session-token": sessionToken,
          },
          body: JSON.stringify({
            kind: "screen",
            dataUrl,
            timestamp: nextMonotonicIsoTimestamp(),
            metadata: {
              kind: "screen",
              trigger: "violation",
              violationType: triggerType,
              severity,
              ...(extraMetadata ?? {}),
            },
          }),
        });
      } catch {
        // Non-fatal network drop on evidence capture
      }
    },
    [active, sessionToken, nextMonotonicIsoTimestamp]
  );

  const enqueueEvent = useCallback(
    (
      type: TelemetryEventType,
      options?: {
        severity?: EventSeverity;
        durationMs?: number | null;
        evidenceUrl?: string | null;
        metadata?: Record<string, unknown>;
        toast?: string;
      }
    ) => {
      if (!active || !sessionToken) return;
      const severity =
        options?.severity ?? defaultSeverityForEventType(type, options?.metadata);

      queueRef.current.push({
        type,
        severity,
        timestamp: nextMonotonicIsoTimestamp(),
        durationMs: options?.durationMs ?? null,
        evidenceUrl: options?.evidenceUrl ?? null,
        metadata: options?.metadata,
      });

      if (severity === "High" || severity === "Medium") {
        // Violation-only screen capture (no periodic background screenshots)
        void captureScreenViolationSnapshot(type, severity, options?.metadata);
        setWarningCount((c) => c + 1);
        if (options?.toast) {
          setLastWarningToast(options.toast);
        }
      }

      if (severity === "High") {
        setHighViolationCount((prev) => {
          const next = prev + 1;
          const policy = evaluateStrikePolicy(next, DEFAULT_ESCALATION_POLICY);
          if (policy.exceeded && !strikeTriggeredRef.current) {
            strikeTriggeredRef.current = true;
            onStrikeLimitExceeded?.();
          }
          return next;
        });
      }

      void flushQueue();
    },
    [
      active,
      sessionToken,
      nextMonotonicIsoTimestamp,
      captureScreenViolationSnapshot,
      flushQueue,
      onStrikeLimitExceeded,
    ]
  );

  // Bind MediaStreams to hidden <video> elements for frame capture
  useEffect(() => {
    if (!active || !streams) return;

    const camVideo = document.createElement("video");
    camVideo.muted = true;
    camVideo.playsInline = true;
    camVideo.srcObject = streams.webcamStream;
    void camVideo.play().catch(() => {});
    webcamVideoRef.current = camVideo;

    const scrVideo = document.createElement("video");
    scrVideo.muted = true;
    scrVideo.playsInline = true;
    scrVideo.srcObject = streams.screenStream;
    void scrVideo.play().catch(() => {});
    screenVideoRef.current = scrVideo;

    setHealth((h) => ({
      ...h,
      camera: streams.webcamStream.getVideoTracks().some((t) => t.readyState === "live"),
      mic: streams.micStream.getAudioTracks().some((t) => t.readyState === "live"),
      screen: streams.screenStream.getVideoTracks().some((t) => t.readyState === "live"),
    }));

    return () => {
      camVideo.srcObject = null;
      scrVideo.srcObject = null;
      webcamVideoRef.current = null;
      screenVideoRef.current = null;
    };
  }, [active, streams]);

  // Stream Tamper Guard (track.onended / track.onmute)
  useEffect(() => {
    if (!active || !streams) return;

    const cleanups: Array<() => void> = [];

    const attachTrackGuard = (
      track: MediaStreamTrack,
      label: "camera" | "mic" | "screen",
      humanName: string
    ) => {
      const handleTamper = (reason: string) => {
        setHealth((h) => ({ ...h, [label]: false }));
        setTamperReason(`${humanName} ${reason}. Re-enable all proctoring streams to continue.`);
        enqueueEvent("stream_tamper", {
          severity: "High",
          metadata: { stream: label, reason },
          toast: `High-severity violation: ${humanName} ${reason}.`,
        });
      };

      const onEnded = () => handleTamper("stopped / permission revoked");
      const onMute = () => handleTamper("muted");
      const onUnmute = () => {
        setHealth((h) => ({ ...h, [label]: true }));
      };

      track.addEventListener("ended", onEnded);
      track.addEventListener("mute", onMute);
      track.addEventListener("unmute", onUnmute);

      cleanups.push(() => {
        track.removeEventListener("ended", onEnded);
        track.removeEventListener("mute", onMute);
        track.removeEventListener("unmute", onUnmute);
      });
    };

    streams.webcamStream.getVideoTracks().forEach((t) => attachTrackGuard(t, "camera", "Webcam"));
    streams.micStream.getAudioTracks().forEach((t) => attachTrackGuard(t, "mic", "Microphone"));
    streams.screenStream
      .getVideoTracks()
      .forEach((t) => attachTrackGuard(t, "screen", "Screen Share"));

    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, [active, streams, enqueueEvent]);

  const uploadViolationSnapshot = useCallback(
    async (
      dataUrl: string,
      timestamp: string,
      metadata: Record<string, unknown>
    ): Promise<string | null> => {
      if (!sessionToken) return null;
      try {
        const res = await fetch("/api/sessions/media", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-session-token": sessionToken,
          },
          body: JSON.stringify({
            kind: "webcam",
            dataUrl,
            timestamp,
            logEvent: false,
            metadata,
          }),
        });
        if (!res.ok) return null;
        const payload = (await res.json().catch(() => null)) as
          | { evidenceUrl?: string }
          | null;
        setSnapshotCount((c) => c + 1);
        setFaceTracking((prev) => ({
          ...prev,
          violationCaptureCount: prev.violationCaptureCount + 1,
        }));
        return typeof payload?.evidenceUrl === "string" ? payload.evidenceUrl : null;
      } catch {
        return null;
      }
    },
    [sessionToken]
  );

  // Continuous Live Face Tracking throughout the exam.
  // Images are NOT uploaded every 5s; snapshots are captured & uploaded ONLY on violation.
  useEffect(() => {
    if (!active || !sessionId || !sessionToken || !streams?.webcamStream) {
      setFaceTracking((prev) => ({
        ...prev,
        enabled: false,
      }));
      return;
    }

    const tracker = new LiveFaceTracker();
    const stateMachine = new FaceViolationStateMachine(
      FACE_CONSECUTIVE_VIOLATION_TICKS,
      FACE_VIOLATION_COOLDOWN_MS
    );
    const detector = getWebcamAnomalyDetector();
    let cancelled = false;
    let inFlight = false;

    setFaceTracking((prev) => ({
      ...prev,
      enabled: true,
      status: "initializing",
      engine: tracker.activeEngine,
      detail: "Live face tracking active…",
    }));

    const tick = async () => {
      if (cancelled || inFlight || !webcamVideoRef.current) return;
      inFlight = true;
      try {
        const frameResult = await tracker.analyzeVideo(webcamVideoRef.current);
        if (cancelled) return;

        setFaceTracking((prev) => ({
          ...prev,
          enabled: true,
          status: frameResult.status,
          faceCount: frameResult.faceCount,
          facingCamera: frameResult.facingCamera,
          confidence: frameResult.confidence,
          engine: frameResult.engine,
          boxes: frameResult.boxes,
          detail: frameResult.detail,
          lastCheckedAt: Date.now(),
        }));

        const violation = stateMachine.evaluate(frameResult, Date.now());
        if (violation) {
          const timestamp = nextMonotonicIsoTimestamp();
          const dataUrl = captureStreamFrameDataUrl(webcamVideoRef.current, 480, 0.7);
          const evidenceUrl = dataUrl
            ? await uploadViolationSnapshot(dataUrl, timestamp, {
                kind: "webcam",
                trigger: "face_violation",
                anomaly: violation.anomaly,
                reason: violation.reason,
                detail: violation.detail,
                engine: frameResult.engine,
              })
            : null;

          if (!cancelled) {
            enqueueEvent("webcam_anomaly", {
              severity: "High",
              evidenceUrl,
              metadata: {
                anomaly: violation.anomaly,
                reason: violation.reason,
                confidence: violation.confidence,
                detail: violation.detail,
                engine: frameResult.engine,
                faceCount: frameResult.faceCount,
                consecutiveTicks: violation.consecutiveTicks,
              },
              toast:
                violation.reason === "multiple_faces"
                  ? `High-severity violation: Multi-person detected in camera window.`
                  : violation.reason === "mobile_phone_detected"
                    ? `High-severity violation: Mobile phone or unauthorized device detected.`
                    : violation.reason === "looking_away"
                      ? `High-severity violation: Candidate must stay facing the camera.`
                      : `High-severity violation: Candidate moved out of the camera window.`,
            });
          }

          // Also invoke pluggable CV detector hook ONLY on violation frame when registered
          if (dataUrl && detector.name !== "default-noop-hook") {
            try {
              const extraAnomalies = await detector.analyzeFrame({
                frameDataUrl: dataUrl,
                referencePhotoUrl,
                timestamp,
              });
              for (const item of extraAnomalies) {
                if (item.anomaly === violation.anomaly) continue;
                enqueueEvent("webcam_anomaly", {
                  severity: "High",
                  evidenceUrl,
                  metadata: {
                    anomaly: item.anomaly,
                    confidence: item.confidence,
                    detail: item.detail,
                    detector: detector.name,
                  },
                  toast: `High-severity webcam violation: ${item.detail}`,
                });
              }
            } catch {
              // Hook errors must not interrupt proctoring
            }
          }
        }
      } catch {
        // Face tracking errors must not crash the assessment
      } finally {
        inFlight = false;
      }
    };

    void tick();
    const interval = setInterval(() => void tick(), FACE_TRACK_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
      stateMachine.reset();
    };
  }, [
    active,
    sessionId,
    sessionToken,
    streams,
    referencePhotoUrl,
    nextMonotonicIsoTimestamp,
    uploadViolationSnapshot,
    enqueueEvent,
  ]);

  // Screen captures are now strictly violation-only (triggered inside enqueueEvent
  // when High/Medium severity malpractice events occur). No periodic polling loop.

  // Microphone / Audio Anomaly Detection (VAD via AnalyserNode)
  useEffect(() => {
    if (!active || !streams?.micStream) return;

    let audioCtx: AudioContext | null = null;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(streams.micStream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const RMS_THRESHOLD = 0.085;
      const SUSTAINED_MS = 2500;
      const COOLDOWN_MS = 15_000;

      let speechStartMs: number | null = null;
      let lastFlaggedMs = 0;

      const interval = setInterval(() => {
        analyser.getByteTimeDomainData(dataArray);
        let sumSq = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const norm = (dataArray[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / dataArray.length);
        const now = Date.now();

        if (rms >= RMS_THRESHOLD) {
          if (speechStartMs === null) {
            speechStartMs = now;
          } else if (
            now - speechStartMs >= SUSTAINED_MS &&
            now - lastFlaggedMs >= COOLDOWN_MS
          ) {
            const durationMs = now - speechStartMs;
            lastFlaggedMs = now;
            speechStartMs = null;
            enqueueEvent("audio_anomaly", {
              severity: "Medium",
              durationMs,
              metadata: { rms: Number(rms.toFixed(3)), threshold: RMS_THRESHOLD },
              toast: "Sustained voice or background audio detected.",
            });
          }
        } else {
          speechStartMs = null;
        }
      }, 150);

      return () => {
        clearInterval(interval);
        if (audioCtx && audioCtx.state !== "closed") {
          void audioCtx.close();
        }
      };
    } catch {
      return undefined;
    }
  }, [active, streams, enqueueEvent]);

  // Tab Switch & Window Blur Tracking (exact exit, return, and duration_ms)
  useEffect(() => {
    if (!active || !sessionToken) return;

    isFocusedRef.current =
      typeof document !== "undefined" ? !document.hidden && document.hasFocus() : true;

    const recordBlur = (source: string) => {
      if (!isFocusedRef.current) return;
      isFocusedRef.current = false;
      blurStartedAtRef.current = Date.now();
      setBlurCount((c) => c + 1);
      enqueueEvent("integrity_blur", {
        severity: "Medium",
        metadata: { source },
        toast: "Tab switch or window focus loss recorded.",
      });
    };

    const recordFocus = (source: string) => {
      if (isFocusedRef.current) return;
      isFocusedRef.current = true;
      const durationMs =
        blurStartedAtRef.current !== null ? Date.now() - blurStartedAtRef.current : 0;
      blurStartedAtRef.current = null;
      enqueueEvent("integrity_focus", {
        severity: "Low",
        durationMs,
        metadata: { source },
      });
    };

    const onBlur = () => recordBlur("window_blur");
    const onFocus = () => recordFocus("window_focus");
    const onVisibilityChange = () => {
      if (document.hidden) recordBlur("visibility_hidden");
      else recordFocus("visibility_visible");
    };

    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [active, sessionToken, enqueueEvent]);

  // Fullscreen Enforcement (sync immediately on activation + handle vendor prefix)
  useEffect(() => {
    if (!active || !sessionToken) return;

    const syncFullscreen = () => {
      const isFs = isDocumentFullscreen();
      setHealth((h) => ({ ...h, fullscreen: isFs }));
      return isFs;
    };

    // Sync immediately because SystemCheckGate enters fullscreen before `active` becomes true
    syncFullscreen();

    const onFullscreenChange = () => {
      const isFs = syncFullscreen();
      if (!isFs) {
        enqueueEvent("fullscreen_exit", {
          severity: "High",
          metadata: { source: "fullscreenchange" },
          toast: "High-severity violation: Exited fullscreen mode.",
        });
      } else {
        enqueueEvent("fullscreen_enter", {
          severity: "Low",
          metadata: { source: "fullscreenchange" },
        });
      }
    };

    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
    };
  }, [active, sessionToken, enqueueEvent]);

  // Clipboard & DevTools Shortcut Lockdown
  useEffect(() => {
    if (!active || !sessionToken) return;

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      enqueueEvent("clipboard_blocked", {
        severity: "Low",
        metadata: { action: "contextmenu" },
      });
    };

    const onCopyOrCut = (e: ClipboardEvent) => {
      e.preventDefault();
      enqueueEvent("clipboard_blocked", {
        severity: "Medium",
        metadata: { action: e.type },
        toast: `${e.type === "copy" ? "Copy" : "Cut"} is disabled during the assessment.`,
      });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toUpperCase();
      const isDevTools =
        e.key === "F12" ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && ["I", "J", "C"].includes(key)) ||
        (e.metaKey && e.altKey && ["I", "J", "C"].includes(key));

      if (isDevTools) {
        e.preventDefault();
        e.stopPropagation();
        enqueueEvent("devtools_shortcut", {
          severity: "Medium",
          metadata: { key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, meta: e.metaKey },
          toast: "Developer Tools shortcuts are blocked during the assessment.",
        });
      }
    };

    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("copy", onCopyOrCut);
    document.addEventListener("cut", onCopyOrCut);
    document.addEventListener("keydown", onKeyDown, true);

    return () => {
      document.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("copy", onCopyOrCut);
      document.removeEventListener("cut", onCopyOrCut);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [active, sessionToken, enqueueEvent]);

  // Paste Telemetry & Lockdown
  const recordPasteAttempt = useCallback(
    (payloadLength: number, preview: string) => {
      enqueueEvent("clipboard_paste", {
        metadata: {
          payloadLength: Math.max(0, payloadLength),
          preview,
          blocked: true,
        },
        toast: "External paste was intercepted and logged.",
      });
    },
    [enqueueEvent]
  );

  const clearTamper = useCallback(() => {
    setTamperReason(null);
  }, []);

  const dismissToast = useCallback(() => {
    setLastWarningToast(null);
  }, []);

  const syncFullscreenState = useCallback(() => {
    const isFs = isDocumentFullscreen();
    setHealth((h) => ({ ...h, fullscreen: isFs }));
    return isFs;
  }, []);

  return {
    health,
    tamperReason,
    clearTamper,
    blurCount,
    warningCount,
    highViolationCount,
    maxHighViolations: DEFAULT_ESCALATION_POLICY.maxHighViolations,
    snapshotCount,
    screenCaptureCount,
    faceTracking,
    lastWarningToast,
    dismissToast,
    syncFullscreenState,
    recordPasteAttempt,
    flushQueue,
  };
}
