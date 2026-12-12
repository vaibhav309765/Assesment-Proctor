"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Eye,
  GripHorizontal,
  Maximize2,
  Minus,
  ShieldAlert,
} from "lucide-react";
import type { LiveFaceTrackingState } from "@/hooks/useProctoringTelemetry";

interface LiveCameraProctorProps {
  webcamStream: MediaStream | null;
  faceTracking: LiveFaceTrackingState;
  cameraHealthy: boolean;
}

function MiniCheckPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "3px",
        padding: "2px 6px",
        borderRadius: "9999px",
        fontSize: "0.62rem",
        fontWeight: 600,
        background: ok ? "var(--success-bg)" : "var(--danger-bg)",
        color: ok ? "var(--success)" : "var(--danger)",
        border: `1px solid ${ok ? "var(--success-border)" : "var(--danger-border)"}`,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: "5px",
          height: "5px",
          borderRadius: "9999px",
          background: ok ? "#16a34a" : "#dc2626",
        }}
      />
      {label}
    </span>
  );
}

const EXPANDED_WIDTH = 260;
const MINIMIZED_WIDTH = 216;
const VIEWPORT_MARGIN = 8;

export function LiveCameraProctor({
  webcamStream,
  faceTracking,
  cameraHealthy,
}: LiveCameraProctorProps) {
  const containerRef = useRef<HTMLElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);

  const [minimized, setMinimized] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);

  const clampToViewport = (x: number, y: number) => {
    const el = containerRef.current;
    const width = el?.offsetWidth ?? (minimized ? MINIMIZED_WIDTH : EXPANDED_WIDTH);
    const height = el?.offsetHeight ?? (minimized ? 36 : 220);
    const maxX = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN);
    const maxY = Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN);
    return {
      x: Math.min(Math.max(VIEWPORT_MARGIN, x), maxX),
      y: Math.min(Math.max(VIEWPORT_MARGIN, y), maxY),
    };
  };

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (webcamStream) {
      if (el.srcObject !== webcamStream) {
        el.srcObject = webcamStream;
      }
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
    return () => {
      if (el) el.srcObject = null;
    };
  }, [webcamStream, cameraHealthy]);

  // Keep dragged widget inside viewport on resize or expand/collapse
  useEffect(() => {
    if (!position) return;
    const reclamp = () => {
      setPosition((prev) => (prev ? clampToViewport(prev.x, prev.y) : prev));
    };
    window.addEventListener("resize", reclamp);
    reclamp();
    return () => window.removeEventListener("resize", reclamp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minimized]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    dragRef.current = {
      pointerId: e.pointerId,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    };
    setDragging(true);
    setPosition({ x: rect.left, y: rect.top });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const next = clampToViewport(e.clientX - drag.offsetX, e.clientY - drag.offsetY);
    setPosition(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture already released
    }
  };

  const isAlert =
    !cameraHealthy ||
    faceTracking.status === "no_face" ||
    faceTracking.status === "out_of_frame" ||
    faceTracking.status === "looking_away" ||
    faceTracking.status === "multiple_faces" ||
    faceTracking.status === "mobile_phone_detected";

  const isOk = cameraHealthy && faceTracking.status === "ok";

  const statusLabel = !cameraHealthy
    ? "Camera Offline"
    : faceTracking.status === "ok"
      ? "Facing Camera"
      : faceTracking.status === "out_of_frame"
        ? "Out of Frame!"
        : faceTracking.status === "looking_away"
          ? "Not Facing Camera!"
          : faceTracking.status === "no_face"
            ? "No Face Detected!"
            : faceTracking.status === "multiple_faces"
              ? `Multi-Person (${faceTracking.faceCount})!`
              : faceTracking.status === "mobile_phone_detected"
                ? "Mobile Phone!"
                : faceTracking.status === "unavailable"
                  ? "Tracker Unavailable"
                  : "Initializing…";

  const alertBannerText =
    faceTracking.status === "multiple_faces"
      ? "Multi-person violation flagged"
      : faceTracking.status === "mobile_phone_detected"
        ? "Unauthorized mobile device flagged"
        : faceTracking.status === "looking_away"
          ? "Face the camera at all times"
          : "Keep your face inside the window";

  const faceInWindow =
    cameraHealthy &&
    faceTracking.faceCount === 1 &&
    faceTracking.status !== "no_face" &&
    faceTracking.status !== "out_of_frame" &&
    faceTracking.status !== "multiple_faces";

  const facingOk =
    cameraHealthy &&
    faceTracking.facingCamera &&
    faceTracking.status !== "looking_away" &&
    faceTracking.status !== "no_face" &&
    faceTracking.status !== "out_of_frame";

  const deviceOk = cameraHealthy && faceTracking.status !== "mobile_phone_detected";

  const borderColor = isAlert
    ? "var(--danger, #dc2626)"
    : isOk
      ? "#16a34a"
      : "var(--border)";

  const positionStyle: React.CSSProperties = position
    ? { left: `${position.x}px`, top: `${position.y}px` }
    : { left: "20px", bottom: "20px" };

  return (
    <aside
      ref={containerRef}
      aria-label="Live camera proctoring feed"
      data-testid="live-camera-proctor"
      style={{
        position: "fixed",
        ...positionStyle,
        width: `${minimized ? MINIMIZED_WIDTH : EXPANDED_WIDTH}px`,
        background: "var(--surface)",
        border: `2px solid ${borderColor}`,
        borderRadius: "10px",
        overflow: "hidden",
        boxShadow: dragging
          ? "0 16px 40px rgba(0, 0, 0, 0.32)"
          : "0 12px 32px rgba(0, 0, 0, 0.25)",
        zIndex: 40,
        transition: dragging ? "border-color 180ms ease" : "border-color 180ms ease, width 150ms ease",
      }}
    >
      {/* Draggable Header Bar */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        title="Drag to move camera feed"
        data-testid="proctor-drag-handle"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "6px",
          padding: "6px 8px",
          background: isAlert ? "var(--danger-bg)" : "var(--surface-muted)",
          borderBottom: minimized ? "none" : "1px solid var(--border)",
          fontSize: "0.7rem",
          fontWeight: 600,
          color: isAlert ? "var(--danger)" : "var(--text-secondary)",
          cursor: dragging ? "grabbing" : "grab",
          userSelect: "none",
          touchAction: "none",
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", minWidth: 0 }}>
          <GripHorizontal size={13} aria-hidden="true" style={{ opacity: 0.7, flexShrink: 0 }} />
          {isAlert ? (
            <ShieldAlert size={13} aria-hidden="true" style={{ flexShrink: 0 }} />
          ) : (
            <Eye size={13} color={isOk ? "#16a34a" : undefined} aria-hidden="true" style={{ flexShrink: 0 }} />
          )}
          <span
            style={{
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {minimized ? statusLabel : "LIVE CAMERA FEED"}
          </span>
        </span>

        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              fontSize: "0.62rem",
              fontWeight: 700,
              color: cameraHealthy ? "#dc2626" : "var(--text-muted)",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: "6px",
                height: "6px",
                borderRadius: "9999px",
                background: cameraHealthy ? "#dc2626" : "#a1a1aa",
              }}
            />
            {cameraHealthy ? "LIVE" : "OFF"}
          </span>

          <button
            type="button"
            aria-label={minimized ? "Expand camera feed" : "Minimize camera feed"}
            title={minimized ? "Expand camera feed" : "Minimize camera feed"}
            data-testid="proctor-minimize-btn"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setMinimized((prev) => !prev)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: "20px",
              height: "20px",
              padding: 0,
              borderRadius: "4px",
              border: "1px solid var(--border)",
              background: "var(--surface)",
              color: "var(--text-secondary)",
              cursor: "pointer",
            }}
          >
            {minimized ? (
              <Maximize2 size={11} aria-hidden="true" />
            ) : (
              <Minus size={12} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Live Video + Safe Window + Bounding Box Overlay (kept mounted when minimized) */}
      <div
        style={
          minimized
            ? {
                position: "absolute",
                width: "1px",
                height: "1px",
                opacity: 0,
                pointerEvents: "none",
                overflow: "hidden",
              }
            : {
                position: "relative",
                width: "100%",
                aspectRatio: "16 / 10",
                background: "#18181b",
                overflow: "hidden",
              }
        }
      >
        {cameraHealthy && webcamStream ? (
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: "scaleX(-1)",
              display: "block",
            }}
          />
        ) : (
          <div
            style={{
              width: "100%",
              height: "100%",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: "4px",
              color: "#a1a1aa",
              fontSize: "0.72rem",
            }}
          >
            <Camera size={20} aria-hidden="true" />
            <span>Camera feed paused</span>
          </div>
        )}

        {/* Strict safe-zone guide frame matching SAFE_FRAME_BOUNDS */}
        {!minimized && cameraHealthy && (
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              left: "16%",
              right: "16%",
              top: "12%",
              bottom: "12%",
              border: `1.5px dashed ${
                isAlert ? "rgba(239, 68, 68, 0.9)" : "rgba(34, 197, 94, 0.55)"
              }`,
              borderRadius: "8px",
              pointerEvents: "none",
            }}
          />
        )}

        {/* Tracked face / person / device bounding boxes */}
        {!minimized &&
          cameraHealthy &&
          faceTracking.boxes.map((box, idx) => {
            const boxColor =
              box.label === "device"
                ? "#f59e0b"
                : box.label === "person"
                  ? "#ef4444"
                  : faceTracking.status === "ok" || faceTracking.status === "mobile_phone_detected"
                    ? "#22c55e"
                    : "#ef4444";
            return (
              <div
                key={idx}
                aria-hidden="true"
                style={{
                  position: "absolute",
                  left: `${(1 - box.x - box.width) * 100}%`,
                  top: `${box.y * 100}%`,
                  width: `${box.width * 100}%`,
                  height: `${box.height * 100}%`,
                  border: `2px solid ${boxColor}`,
                  borderRadius: "4px",
                  boxShadow: "0 0 0 1px rgba(0,0,0,0.45)",
                  pointerEvents: "none",
                  transition: "all 150ms ease-out",
                }}
              >
                {box.label && (
                  <span
                    style={{
                      position: "absolute",
                      top: "-15px",
                      left: "-2px",
                      background: boxColor,
                      color: "#ffffff",
                      fontSize: "0.52rem",
                      fontWeight: 700,
                      padding: "1px 4px",
                      borderRadius: "3px",
                      textTransform: "uppercase",
                      letterSpacing: "0.03em",
                    }}
                  >
                    {box.label === "device" ? "PHONE" : box.label}
                  </span>
                )}
              </div>
            );
          })}

        {/* High-severity alert banner overlay */}
        {!minimized && isAlert && (
          <div
            role="alert"
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              background: "rgba(185, 28, 28, 0.94)",
              color: "#ffffff",
              padding: "4px 6px",
              fontSize: "0.66rem",
              fontWeight: 600,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "4px",
              textAlign: "center",
            }}
          >
            <AlertTriangle size={11} aria-hidden="true" />
            <span>{alertBannerText}</span>
          </div>
        )}
      </div>

      {/* Real-time Check Pills & Footer (hidden when minimized) */}
      {!minimized && (
        <>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "4px",
              padding: "6px 8px 4px",
              background: "var(--surface)",
              borderBottom: "1px solid var(--border)",
            }}
          >
            <MiniCheckPill ok={faceInWindow} label="Face" />
            <MiniCheckPill ok={facingOk} label="Facing" />
            <MiniCheckPill ok={deviceOk} label="No Phone" />
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "6px",
              padding: "5px 9px",
              fontSize: "0.68rem",
              color: isAlert ? "var(--danger)" : "var(--text-secondary)",
              background: "var(--surface)",
            }}
          >
            <span style={{ fontWeight: isAlert ? 700 : 500 }}>{statusLabel}</span>
            <span
              className="mono"
              title="Snapshots are captured only when a rule is violated"
              style={{ color: "var(--text-muted)", fontSize: "0.65rem" }}
            >
              Flags: {faceTracking.violationCaptureCount}
            </span>
          </div>
        </>
      )}
    </aside>
  );
}
