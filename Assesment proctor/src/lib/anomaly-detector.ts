/**
 * Modular AI / Computer Vision Anomaly Detection Interface.
 *
 * Plug in any client-side (e.g. MediaPipe / TensorFlow.js / ONNX) or
 * server-backed CV model to detect:
 * - "no_face"
 * - "multiple_faces"
 * - "face_mismatch" (against candidate referencePhotoUrl)
 * - "mobile_phone_detected"
 */

export type WebcamAnomalyType =
  | "no_face"
  | "multiple_faces"
  | "face_mismatch"
  | "mobile_phone_detected";

export interface WebcamAnomalyResult {
  anomaly: WebcamAnomalyType;
  confidence: number; // 0..1
  detail: string;
}

export interface WebcamAnomalyDetector {
  readonly name: string;
  analyzeFrame(params: {
    frameDataUrl: string;
    referencePhotoUrl: string | null;
    timestamp: string;
  }): Promise<WebcamAnomalyResult[]>;
}

export class DefaultNoOpAnomalyDetector implements WebcamAnomalyDetector {
  readonly name = "default-noop-hook";

  async analyzeFrame(): Promise<WebcamAnomalyResult[]> {
    // Hook ready for CV model integration (MediaPipe / FaceAPI / YOLO).
    return [];
  }
}

let activeDetector: WebcamAnomalyDetector = new DefaultNoOpAnomalyDetector();

export function getWebcamAnomalyDetector(): WebcamAnomalyDetector {
  return activeDetector;
}

export function setWebcamAnomalyDetector(detector: WebcamAnomalyDetector): void {
  activeDetector = detector;
}
