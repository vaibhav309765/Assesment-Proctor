"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Maximize2,
  Mic,
  Monitor,
  RefreshCw,
  Upload,
} from "lucide-react";
import type { AssessmentQuestion } from "@/lib/assessment-prompt";
import { requestDocumentFullscreen } from "@/lib/fullscreen";

export interface ProctoringStreams {
  webcamStream: MediaStream;
  micStream: MediaStream;
  screenStream: MediaStream;
}

interface SystemCheckGateProps {
  onLaunch: (params: {
    candidateName: string;
    candidateEmail: string;
    consentAccepted: boolean;
    referencePhotoDataUrl: string;
    questionId?: string;
    streams: ProctoringStreams;
  }) => Promise<void>;
  isStarting: boolean;
  externalError: string | null;
}

type CheckStatus = "pending" | "checking" | "passed" | "failed";

export function SystemCheckGate({
  onLaunch,
  isStarting,
  externalError,
}: SystemCheckGateProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);
  const [availableQuestions, setAvailableQuestions] = useState<AssessmentQuestion[]>([]);
  const [selectedQuestionId, setSelectedQuestionId] = useState<string>("");

  // 1. Single-Monitor Check
  const [monitorStatus, setMonitorStatus] = useState<CheckStatus>("pending");
  const [monitorDetail, setMonitorDetail] = useState<string>("Not checked yet");

  // 2. Webcam & Reference Photo
  const [webcamStatus, setWebcamStatus] = useState<CheckStatus>("pending");
  const [webcamWarming, setWebcamWarming] = useState(false);
  const [hasWebcamPreview, setHasWebcamPreview] = useState(false);
  const [referencePhoto, setReferencePhoto] = useState<string | null>(null);
  const [webcamError, setWebcamError] = useState<string | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);

  // 3. Microphone & Live Audio Meter
  const [micStatus, setMicStatus] = useState<CheckStatus>("pending");
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  // 4. Entire-Screen Share
  const [screenStatus, setScreenStatus] = useState<CheckStatus>("pending");
  const [screenDetail, setScreenDetail] = useState<string>("Not shared yet");
  const [screenError, setScreenError] = useState<string | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);

  const launchedRef = useRef(false);

  // Cleanup streams if user leaves before launching
  useEffect(() => {
    return () => {
      if (rafRef.current && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafRef.current);
      }
      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        void audioContextRef.current.close();
      }
      if (!launchedRef.current) {
        webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
        micStreamRef.current?.getTracks().forEach((t) => t.stop());
        screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const checkSingleMonitor = useCallback(async () => {
    setMonitorStatus("checking");
    try {
      const screenAny = window.screen as Screen & { isExtended?: boolean };
      if (screenAny.isExtended === true) {
        setMonitorStatus("failed");
        setMonitorDetail("Multiple displays detected (screen.isExtended = true). Disconnect extra monitors.");
        return;
      }

      const winAny = window as Window & {
        getScreenDetails?: () => Promise<{ screens: unknown[] }>;
      };
      if (typeof winAny.getScreenDetails === "function") {
        try {
          const details = await winAny.getScreenDetails();
          if (Array.isArray(details?.screens) && details.screens.length > 1) {
            setMonitorStatus("failed");
            setMonitorDetail(
              `Detected ${details.screens.length} active displays. Only 1 display is permitted.`
            );
            return;
          }
        } catch {
          // Permission denied for Window Management API; fall back to screen.isExtended
        }
      }

      setMonitorStatus("passed");
      setMonitorDetail("Single display verified.");
    } catch {
      setMonitorStatus("passed");
      setMonitorDetail("Single display check completed.");
    }
  }, []);

  useEffect(() => {
    void checkSingleMonitor();
  }, [checkSingleMonitor]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/questions", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || !Array.isArray(data.questions)) return;
        setAvailableQuestions(data.questions);
        if (data.questions.length > 0) {
          setSelectedQuestionId(data.questions[0].id);
        }
      })
      .catch(() => {
        // Fallback to server default question
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const captureReferenceFromVideo = useCallback(() => {
    const video = videoPreviewRef.current;
    if (!video || video.videoWidth === 0) return;
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = Math.round((video.videoHeight / video.videoWidth) * 480) || 270;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.75);
    setReferencePhoto(dataUrl);
    setWebcamStatus("passed");
  }, []);

  const enableWebcam = async () => {
    setWebcamError(null);
    setWebcamStatus("checking");
    try {
      webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 } },
      });
      webcamStreamRef.current = stream;
      setHasWebcamPreview(true);

      if (videoPreviewRef.current) {
        videoPreviewRef.current.srcObject = stream;
        await videoPreviewRef.current.play().catch(() => {});
      }

      // Camera exposure warm-up before capturing reference photo ID
      setWebcamWarming(true);
      setTimeout(() => {
        setWebcamWarming(false);
        captureReferenceFromVideo();
      }, 750);
    } catch (err) {
      setWebcamStatus("failed");
      setHasWebcamPreview(false);
      setWebcamError(
        err instanceof Error
          ? `Camera access denied: ${err.message}`
          : "Unable to access webcam."
      );
    }
  };

  const enableMicrophone = async () => {
    setMicError(null);
    setMicStatus("checking");
    try {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        await audioContextRef.current.close();
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const track = stream.getAudioTracks()[0];
      if (!track || track.muted || !track.enabled) {
        stream.getTracks().forEach((t) => t.stop());
        setMicStatus("failed");
        setMicError("Microphone appears muted or unavailable.");
        return;
      }

      micStreamRef.current = stream;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioContextRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const updateMeter = () => {
        analyser.getByteTimeDomainData(dataArray);
        let sumSquares = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const norm = (dataArray[i] - 128) / 128;
          sumSquares += norm * norm;
        }
        const rms = Math.sqrt(sumSquares / dataArray.length);
        setMicLevel(Math.min(100, Math.round(rms * 320)));
        rafRef.current = requestAnimationFrame(updateMeter);
      };
      updateMeter();
      setMicStatus("passed");
    } catch (err) {
      setMicStatus("failed");
      setMicError(
        err instanceof Error
          ? `Microphone access denied: ${err.message}`
          : "Unable to access microphone."
      );
    }
  };

  const enableScreenShare = async () => {
    setScreenError(null);
    setScreenStatus("checking");
    try {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: "monitor" } as MediaTrackConstraints,
        audio: false,
      });

      const videoTrack = stream.getVideoTracks()[0];
      const settings = videoTrack?.getSettings?.() as
        | (MediaTrackSettings & { displaySurface?: string })
        | undefined;
      const surface = settings?.displaySurface;

      if (surface && surface !== "monitor") {
        stream.getTracks().forEach((t) => t.stop());
        setScreenStatus("failed");
        setScreenDetail("Rejected non-monitor share");
        setScreenError(
          `Entire screen sharing is required. You selected "${surface}". Please share your Entire Screen.`
        );
        return;
      }

      videoTrack.addEventListener("ended", () => {
        setScreenStatus("failed");
        setScreenDetail("Screen share ended");
        screenStreamRef.current = null;
      });

      screenStreamRef.current = stream;
      setScreenStatus("passed");
      setScreenDetail(
        surface === "monitor"
          ? "Entire screen verified."
          : "Screen share active."
      );
    } catch (err) {
      setScreenStatus("failed");
      setScreenError(
        err instanceof Error
          ? `Screen share cancelled or denied: ${err.message}`
          : "Entire screen sharing is required."
      );
    }
  };

  const identityValid =
    name.trim().length >= 2 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) &&
    consent;

  const allChecksPassed =
    identityValid &&
    monitorStatus === "passed" &&
    webcamStatus === "passed" &&
    Boolean(referencePhoto) &&
    micStatus === "passed" &&
    screenStatus === "passed" &&
    Boolean(webcamStreamRef.current) &&
    Boolean(micStreamRef.current) &&
    Boolean(screenStreamRef.current);

  const handleLaunchClick = async (e: React.FormEvent) => {
    e.preventDefault();
    setGateError(null);

    if (!identityValid) {
      setGateError("Please enter your full name, valid email, and accept proctoring consent.");
      return;
    }
    if (!allChecksPassed) {
      setGateError("Complete all system checks above before starting the assessment.");
      return;
    }

    const fsResult = await requestDocumentFullscreen();
    if (!fsResult.ok) {
      setGateError(fsResult.error);
      return;
    }

    launchedRef.current = true;
    await onLaunch({
      candidateName: name.trim(),
      candidateEmail: email.trim(),
      consentAccepted: true,
      referencePhotoDataUrl: referencePhoto!,
      questionId: selectedQuestionId || undefined,
      streams: {
        webcamStream: webcamStreamRef.current!,
        micStream: micStreamRef.current!,
        screenStream: screenStreamRef.current!,
      },
    });
  };

  return (
    <div style={{ maxWidth: "740px", margin: "40px auto 64px", padding: "0 20px" }}>
      <form
        onSubmit={handleLaunchClick}
        noValidate
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: "10px",
          padding: "28px 32px",
        }}
      >
        <div style={{ marginBottom: "24px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", marginBottom: "8px" }}>
            <span className="badge">
              {(() => {
                const active = availableQuestions.find((q) => q.id === selectedQuestionId);
                return `${active?.timeLimitMinutes ?? 15}-Minute Proctored Assessment`;
              })()}
            </span>
            <Link
              href="/questions"
              className="btn btn-secondary"
              style={{ minHeight: "30px", padding: "3px 10px", fontSize: "0.75rem" }}
            >
              <Upload size={12} aria-hidden="true" />
              Upload Questions
            </Link>
          </div>
          <h1
            style={{
              margin: "4px 0 6px",
              fontSize: "1.375rem",
              fontWeight: 600,
              letterSpacing: "-0.02em",
            }}
          >
            Pre-Exam Onboarding &amp; System Check
          </h1>
          <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--text-secondary)" }}>
            All hardware, display, and consent checks must pass before the assessment timer starts.
          </p>

          {availableQuestions.length > 0 && (
            <div style={{ marginTop: "14px" }}>
              {availableQuestions.length === 1 ? (
                <div style={{ fontSize: "0.8125rem", color: "var(--text-secondary)" }}>
                  Selected question: <strong>{availableQuestions[0].title}</strong>{" "}
                  <span className="badge">{availableQuestions[0].difficulty}</span>
                </div>
              ) : (
                <div className="field" style={{ marginBlockEnd: 0 }}>
                  <label htmlFor="question-select">Exam Question</label>
                  <select
                    id="question-select"
                    className="input"
                    value={selectedQuestionId}
                    onChange={(e) => setSelectedQuestionId(e.target.value)}
                  >
                    {availableQuestions.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.title} ({q.difficulty} · {q.timeLimitMinutes} min)
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Step 1: Identity & Consent */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: "14px",
          }}
        >
          <div className="field" style={{ marginBlockEnd: "12px" }}>
            <label htmlFor="candidate-name">
              Full Name <span aria-hidden="true">*</span>
            </label>
            <input
              id="candidate-name"
              name="candidateName"
              type="text"
              required
              minLength={2}
              autoComplete="name"
              className="input"
              placeholder="Ada Lovelace"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="field" style={{ marginBlockEnd: "12px" }}>
            <label htmlFor="candidate-email">
              Email Address <span aria-hidden="true">*</span>
            </label>
            <input
              id="candidate-email"
              name="candidateEmail"
              type="email"
              required
              autoComplete="email"
              className="input"
              placeholder="ada@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
        </div>

        <fieldset
          style={{
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "12px 16px",
            margin: "0 0 20px",
            background: "var(--surface-muted)",
          }}
        >
          <legend style={{ fontSize: "0.8125rem", fontWeight: 600, padding: "0 6px" }}>
            Proctoring Disclosure &amp; Consent
          </legend>
          <label
            htmlFor="consent-checkbox"
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "10px",
              fontSize: "0.85rem",
              cursor: "pointer",
            }}
          >
            <input
              id="consent-checkbox"
              name="consentAccepted"
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              style={{ marginTop: "3px", width: "16px", height: "16px", accentColor: "#18181b" }}
            />
            <span>
              I consent to continuous camera, microphone, entire-screen, fullscreen, and browser
              activity monitoring for the duration of this 15-minute assessment.
            </span>
          </label>
        </fieldset>

        {/* Step 2: System Checks Grid */}
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginBottom: "24px" }}>
          {/* Single Monitor */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
              padding: "12px 14px",
              border: "1px solid var(--border)",
              borderRadius: "8px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <Monitor size={18} aria-hidden="true" />
              <div>
                <div style={{ fontSize: "0.875rem", fontWeight: 500 }}>1. Single-Monitor Check</div>
                <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                  {monitorDetail}
                </div>
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span
                className={`badge ${
                  monitorStatus === "passed"
                    ? "badge-success"
                    : monitorStatus === "failed"
                      ? "badge-danger"
                      : ""
                }`}
              >
                {monitorStatus === "passed" && <CheckCircle2 size={12} aria-hidden="true" />}
                {monitorStatus}
              </span>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ minHeight: "32px", padding: "4px 10px", fontSize: "0.75rem" }}
                onClick={() => void checkSingleMonitor()}
              >
                <RefreshCw size={12} aria-hidden="true" />
                Re-check
              </button>
            </div>
          </div>

          {/* Webcam & Reference Photo */}
          <div
            style={{
              padding: "12px 14px",
              border: "1px solid var(--border)",
              borderRadius: "8px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "12px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <Camera size={18} aria-hidden="true" />
                <div>
                  <div style={{ fontSize: "0.875rem", fontWeight: 500 }}>
                    2. Webcam &amp; Reference Photo ID
                  </div>
                  <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                    {webcamWarming
                      ? "Warming up camera exposure…"
                      : referencePhoto
                        ? "Reference photo captured."
                        : "Grant camera access to capture reference photo."}
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span
                  className={`badge ${
                    webcamStatus === "passed"
                      ? "badge-success"
                      : webcamStatus === "failed"
                        ? "badge-danger"
                        : ""
                  }`}
                >
                  {webcamStatus}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ minHeight: "32px", padding: "4px 10px", fontSize: "0.75rem" }}
                  onClick={() => void enableWebcam()}
                >
                  {webcamStatus === "passed" ? "Retake" : "Enable Camera"}
                </button>
              </div>
            </div>

            {webcamError && (
              <p className="error-msg" style={{ marginTop: "8px", marginBottom: 0 }}>
                {webcamError}
              </p>
            )}

            <div style={{ display: "flex", gap: "12px", marginTop: "10px", alignItems: "center" }}>
              <video
                ref={videoPreviewRef}
                autoPlay
                muted
                playsInline
                style={{
                  width: "160px",
                  height: "90px",
                  borderRadius: "6px",
                  background: "#18181b",
                  objectFit: "cover",
                  transform: "scaleX(-1)",
                  display: hasWebcamPreview ? "block" : "none",
                }}
              />
              {referencePhoto && (
                <div>
                  <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", marginBottom: "4px" }}>
                    Reference Snapshot
                  </div>
                  <img
                    src={referencePhoto}
                    alt="Candidate reference snapshot"
                    style={{
                      width: "144px",
                      height: "81px",
                      borderRadius: "6px",
                      objectFit: "cover",
                      border: "1px solid var(--border)",
                    }}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Microphone & Audio Meter */}
          <div
            style={{
              padding: "12px 14px",
              border: "1px solid var(--border)",
              borderRadius: "8px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "12px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <Mic size={18} aria-hidden="true" />
                <div>
                  <div style={{ fontSize: "0.875rem", fontWeight: 500 }}>
                    3. Microphone &amp; Live Audio Check
                  </div>
                  <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                    Verifies active, unmuted microphone input via Web Audio API.
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span
                  className={`badge ${
                    micStatus === "passed"
                      ? "badge-success"
                      : micStatus === "failed"
                        ? "badge-danger"
                        : ""
                  }`}
                >
                  {micStatus}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ minHeight: "32px", padding: "4px 10px", fontSize: "0.75rem" }}
                  onClick={() => void enableMicrophone()}
                >
                  {micStatus === "passed" ? "Re-test Mic" : "Enable Mic"}
                </button>
              </div>
            </div>

            {micStatus === "passed" && (
              <div style={{ marginTop: "10px" }}>
                <div
                  style={{
                    height: "6px",
                    width: "100%",
                    background: "var(--surface-muted)",
                    borderRadius: "9999px",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      height: "100%",
                      width: `${micLevel}%`,
                      background: "#18181b",
                      transition: "width 80ms linear",
                    }}
                  />
                </div>
              </div>
            )}
            {micError && (
              <p className="error-msg" style={{ marginTop: "8px", marginBottom: 0 }}>
                {micError}
              </p>
            )}
          </div>

          {/* Entire-Screen Share */}
          <div
            style={{
              padding: "12px 14px",
              border: "1px solid var(--border)",
              borderRadius: "8px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "12px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <Monitor size={18} aria-hidden="true" />
                <div>
                  <div style={{ fontSize: "0.875rem", fontWeight: 500 }}>
                    4. Entire-Screen Share Verification
                  </div>
                  <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                    {screenDetail}
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span
                  className={`badge ${
                    screenStatus === "passed"
                      ? "badge-success"
                      : screenStatus === "failed"
                        ? "badge-danger"
                        : ""
                  }`}
                >
                  {screenStatus}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ minHeight: "32px", padding: "4px 10px", fontSize: "0.75rem" }}
                  onClick={() => void enableScreenShare()}
                >
                  Share Entire Screen
                </button>
              </div>
            </div>
            {screenError && (
              <p className="error-msg" style={{ marginTop: "8px", marginBottom: 0 }}>
                {screenError}
              </p>
            )}
          </div>
        </div>

        {(gateError || externalError) && (
          <div
            role="alert"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              padding: "10px 12px",
              marginBottom: "16px",
              borderRadius: "6px",
              border: "1px solid var(--danger-border)",
              background: "var(--danger-bg)",
              color: "var(--danger)",
              fontSize: "0.875rem",
            }}
          >
            <AlertCircle size={16} aria-hidden="true" />
            <span>{gateError ?? externalError}</span>
          </div>
        )}

        <button
          type="submit"
          className="btn btn-primary"
          disabled={!allChecksPassed || isStarting}
          style={{ width: "100%" }}
        >
          <Maximize2 size={15} aria-hidden="true" />
          {isStarting
            ? "Launching Proctored Session…"
            : "Enter Fullscreen & Start 15-Minute Test"}
        </button>
      </form>
    </div>
  );
}
