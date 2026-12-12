/**
 * Continuous client-side face tracking engine for live webcam proctoring.
 *
 * Uses a hybrid strategy with zero external CDN / WASM dependencies:
 * 1. Native browser Shape Detection `FaceDetector` API when available.
 * 2. Fallback YCbCr skin-chrominance + contrast-cluster computer vision
 *    detector running locally on a lightweight downsampled canvas.
 *
 * Only runs in-memory on the client; no images are uploaded unless a rule
 * violation is triggered.
 */

export type FaceTrackingStatus =
  | "initializing"
  | "ok"
  | "no_face"
  | "out_of_frame"
  | "looking_away"
  | "multiple_faces"
  | "mobile_phone_detected"
  | "unavailable";

export interface FaceBoundingBox {
  /** Normalized 0..1 coordinates relative to the video frame */
  x: number;
  y: number;
  width: number;
  height: number;
  label?: "face" | "person" | "device";
}

export interface FaceTrackingFrameResult {
  status: FaceTrackingStatus;
  faceCount: number;
  facingCamera: boolean;
  confidence: number;
  engine: "native_face_detector" | "canvas_presence_cv";
  boxes: FaceBoundingBox[];
  detail: string;
}

export interface FaceViolationTrigger {
  anomaly: "no_face" | "multiple_faces" | "mobile_phone_detected";
  reason:
    | "no_face"
    | "out_of_frame"
    | "looking_away"
    | "multiple_faces"
    | "mobile_phone_detected";
  confidence: number;
  detail: string;
  consecutiveTicks: number;
}

interface NativeDetectedFace {
  boundingBox: DOMRectReadOnly;
}

interface NativeFaceDetectorInstance {
  detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<NativeDetectedFace[]>;
}

interface WindowWithFaceDetector extends Window {
  FaceDetector?: new (options?: {
    fastMode?: boolean;
    maxDetectedFaces?: number;
  }) => NativeFaceDetectorInstance;
}

// Stricter safe window boundaries (normalized 0..1) inside which the candidate's face must remain
export const SAFE_FRAME_BOUNDS = {
  minCenterX: 0.22,
  maxCenterX: 0.78,
  minCenterY: 0.18,
  maxCenterY: 0.82,
} as const;

export function isBoxOutOfFrame(box: FaceBoundingBox): boolean {
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;

  if (
    centerX < SAFE_FRAME_BOUNDS.minCenterX ||
    centerX > SAFE_FRAME_BOUNDS.maxCenterX ||
    centerY < SAFE_FRAME_BOUNDS.minCenterY ||
    centerY > SAFE_FRAME_BOUNDS.maxCenterY
  ) {
    return true;
  }

  // Flag if the face is pushed against/clipped by the camera window border
  const touchesSide = box.x <= 0.025 || box.x + box.width >= 0.975;
  const touchesTopOrBottom = box.y <= 0.015 || box.y + box.height >= 0.985;
  const visibleArea = box.width * box.height;
  if ((touchesSide || touchesTopOrBottom) && visibleArea < 0.06) {
    return true;
  }

  return false;
}

/**
 * Checks whether the candidate is facing toward the camera by measuring
 * horizontal skin-coverage symmetry and dark-feature (eyes/brows/mouth)
 * balance inside the detected face bounding box.
 */
export function evaluateFacingCamera(
  imageData: ImageData,
  width: number,
  height: number,
  box: FaceBoundingBox
): { facing: boolean; confidence: number; detail: string } {
  const data = imageData.data;
  if (!data || width <= 0 || height <= 0) {
    return { facing: true, confidence: 0.5, detail: "" };
  }

  const x0 = Math.max(0, Math.floor(box.x * width));
  const x1 = Math.min(width, Math.ceil((box.x + box.width) * width));
  const y0 = Math.max(0, Math.floor(box.y * height));
  const y1 = Math.min(height, Math.ceil((box.y + box.height) * height));
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (bw < 10 || bh < 10) {
    return { facing: true, confidence: 0.5, detail: "" };
  }

  const midX = x0 + bw / 2;
  const eyeBandY0 = y0 + Math.floor(bh * 0.18);
  const eyeBandY1 = y0 + Math.floor(bh * 0.55);

  let leftSkin = 0;
  let rightSkin = 0;
  let leftTotal = 0;
  let rightTotal = 0;
  let leftDark = 0;
  let rightDark = 0;
  let eyeLumaSum = 0;
  let eyeCount = 0;
  let totalLumaSum = 0;
  let totalCount = 0;

  for (let y = y0; y < y1; y++) {
    const inEyeBand = y >= eyeBandY0 && y <= eyeBandY1;
    for (let x = x0; x < x1; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      const isSkin =
        luma > 35 && luma < 245 && cb >= 77 && cb <= 129 && cr >= 132 && cr <= 176;

      totalLumaSum += luma;
      totalCount += 1;

      if (x < midX) {
        leftTotal += 1;
        if (isSkin) leftSkin += 1;
      } else {
        rightTotal += 1;
        if (isSkin) rightSkin += 1;
      }

      if (inEyeBand) {
        eyeLumaSum += luma;
        eyeCount += 1;
        if (luma < 105) {
          if (x < midX) leftDark += 1;
          else rightDark += 1;
        }
      }
    }
  }

  const leftSkinRatio = leftTotal > 0 ? leftSkin / leftTotal : 0;
  const rightSkinRatio = rightTotal > 0 ? rightSkin / rightTotal : 0;
  const skinAsymmetry = Math.abs(leftSkinRatio - rightSkinRatio);

  const totalDark = leftDark + rightDark;
  const darkBalance = totalDark >= 8 ? Math.abs(leftDark - rightDark) / totalDark : 0;

  // Strongly turned head creates large left/right skin or eye-region asymmetry
  if (skinAsymmetry > 0.32 || (totalDark >= 12 && darkBalance > 0.62)) {
    return {
      facing: false,
      confidence: Number(Math.min(0.92, 0.58 + Math.max(skinAsymmetry, darkBalance * 0.6)).toFixed(2)),
      detail: "Candidate is not facing the camera (head turned away).",
    };
  }

  // Deeply tilted downward face: upper eye band becomes significantly darker/covered
  const avgLuma = totalCount > 0 ? totalLumaSum / totalCount : 128;
  const avgEyeLuma = eyeCount > 0 ? eyeLumaSum / eyeCount : avgLuma;
  if (box.y + box.height > 0.88 && avgEyeLuma < avgLuma * 0.62) {
    return {
      facing: false,
      confidence: 0.78,
      detail: "Candidate appears to be looking down away from the camera.",
    };
  }

  return {
    facing: true,
    confidence: Number(Math.max(0.6, 1 - skinAsymmetry).toFixed(2)),
    detail: "Candidate facing camera.",
  };
}

/**
 * Heuristic detector for a handheld mobile phone / secondary screen inside the
 * webcam frame (compact rectangular backlit screen glow or dark sharp-edged
 * handheld device held outside the face box).
 *
 * Complements pluggable neural CV models (e.g., MediaPipe / YOLO) with zero
 * external CDN or WASM requirements.
 */
export function detectMobilePhoneRegion(
  imageData: ImageData,
  width: number,
  height: number,
  faceBoxes: FaceBoundingBox[] = []
): { detected: boolean; box: FaceBoundingBox | null; confidence: number; detail: string } {
  const data = imageData.data;
  if (!data || width <= 0 || height <= 0) {
    return { detected: false, box: null, confidence: 0, detail: "" };
  }

  const gridCols = 32;
  const gridRows = 24;
  const totalCells = gridCols * gridRows;
  const cellBrightGlow = new Int32Array(totalCells);
  const cellDarkFlat = new Int32Array(totalCells);
  const cellCounts = new Int32Array(totalCells);

  for (let y = 0; y < height; y++) {
    const gy = Math.min(gridRows - 1, Math.floor((y / height) * gridRows));
    for (let x = 0; x < width; x++) {
      const gx = Math.min(gridCols - 1, Math.floor((x / width) * gridCols));
      const cIdx = gy * gridCols + gx;
      const pIdx = (y * width + x) * 4;
      const r = data[pIdx];
      const g = data[pIdx + 1];
      const b = data[pIdx + 2];

      const maxCh = Math.max(r, g, b);
      const minCh = Math.min(r, g, b);
      const sat = maxCh > 0 ? (maxCh - minCh) / maxCh : 0;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;

      cellCounts[cIdx] += 1;

      // Backlit phone/tablet screen glow (cool-white OR bright neutral-warm app screens)
      if (luma >= 198 && sat <= 0.34 && b >= r - 28) {
        cellBrightGlow[cIdx] += 1;
      }

      // Dark low-saturation matte phone/screen body held in hand or beside ear
      if (luma <= 56 && sat <= 0.24) {
        cellDarkFlat[cIdx] += 1;
      }
    }
  }

  const isInsideFace = (gx: number, gy: number): boolean => {
    const nx = (gx + 0.5) / gridCols;
    const ny = (gy + 0.5) / gridRows;
    return faceBoxes.some(
      (f) =>
        nx >= f.x - 0.02 &&
        nx <= f.x + f.width + 0.02 &&
        ny >= f.y - 0.02 &&
        ny <= f.y + f.height + 0.02
    );
  };

  const scanMode = (
    counts: Int32Array,
    label: "bright_screen" | "dark_handheld"
  ): { box: FaceBoundingBox; confidence: number; fill: number } | null => {
    const active = new Uint8Array(totalCells);
    for (let gy = 0; gy < gridRows; gy++) {
      for (let gx = 0; gx < gridCols; gx++) {
        const idx = gy * gridCols + gx;
        const c = cellCounts[idx];
        if (c === 0 || isInsideFace(gx, gy)) continue;
        if (counts[idx] / c >= 0.72) {
          active[idx] = 1;
        }
      }
    }

    const visited = new Uint8Array(totalCells);
    const dirs = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ];

    let best: { box: FaceBoundingBox; confidence: number; fill: number } | null = null;

    for (let gy = 0; gy < gridRows; gy++) {
      for (let gx = 0; gx < gridCols; gx++) {
        const start = gy * gridCols + gx;
        if (!active[start] || visited[start]) continue;

        const q = [start];
        visited[start] = 1;
        let minX = gx;
        let maxX = gx;
        let minY = gy;
        let maxY = gy;
        let areaCells = 0;

        while (q.length > 0) {
          const curr = q.pop()!;
          const cx = curr % gridCols;
          const cy = Math.floor(curr / gridCols);
          areaCells += 1;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          for (const [dx, dy] of dirs) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || nx >= gridCols || ny < 0 || ny >= gridRows) continue;
            const nIdx = ny * gridCols + nx;
            if (active[nIdx] && !visited[nIdx]) {
              visited[nIdx] = 1;
              q.push(nIdx);
            }
          }
        }

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const bboxArea = bw * bh;
        const fill = areaCells / Math.max(1, bboxArea);
        const areaRatio = areaCells / totalCells;
        const aspect = bw / Math.max(1, bh);

        // Phone/tablet handheld silhouette: compact rectangle (catches smaller phones held further back)
        const areaOk =
          label === "bright_screen"
            ? areaRatio >= 0.014 && areaRatio <= 0.28
            : areaRatio >= 0.018 && areaRatio <= 0.22;
        const aspectOk = aspect >= 0.32 && aspect <= 2.3;
        const rectangular = fill >= 0.7;

        // Avoid flagging dark shoulders/shirt touching the very bottom across a wide area
        const touchesBottom = maxY >= gridRows - 1;
        if (!areaOk || !aspectOk || !rectangular) continue;
        if (label === "dark_handheld" && touchesBottom && areaRatio > 0.1) continue;

        const conf =
          label === "bright_screen"
            ? Math.min(0.88, 0.58 + fill * 0.25)
            : Math.min(0.76, 0.5 + fill * 0.2);

        if (!best || conf > best.confidence) {
          best = {
            box: {
              x: minX / gridCols,
              y: minY / gridRows,
              width: bw / gridCols,
              height: bh / gridRows,
              label: "device",
            },
            confidence: Number(conf.toFixed(2)),
            fill,
          };
        }
      }
    }

    return best;
  };

  // Prefer bright screen glow detection first
  const bright = scanMode(cellBrightGlow, "bright_screen");
  if (bright) {
    return {
      detected: true,
      box: bright.box,
      confidence: bright.confidence,
      detail: "Unauthorized mobile phone or bright secondary screen detected in camera view.",
    };
  }

  // Only fall back to dark handheld object check if a candidate face is present in frame
  if (faceBoxes.length > 0) {
    const dark = scanMode(cellDarkFlat, "dark_handheld");
    if (dark) {
      return {
        detected: true,
        box: dark.box,
        confidence: dark.confidence,
        detail: "Suspicious handheld device / mobile phone object detected near candidate.",
      };
    }
  }

  return { detected: false, box: null, confidence: 0, detail: "" };
}

/**
 * Pure pixel-buffer face/presence detector using YCbCr skin-chrominance
 * segmentation and coarse connected-component clustering.
 */
export function analyzeImageDataForFaces(
  imageData: ImageData,
  width: number,
  height: number
): FaceTrackingFrameResult {
  const data = imageData.data;
  if (!data || width <= 0 || height <= 0) {
    return {
      status: "unavailable",
      faceCount: 0,
      facingCamera: false,
      confidence: 0,
      engine: "canvas_presence_cv",
      boxes: [],
      detail: "Camera frame unavailable.",
    };
  }

  const totalPixels = width * height;
  let lumaSum = 0;
  let lumaSqSum = 0;

  // Coarse grid for fast connected-component grouping
  const gridCols = 20;
  const gridRows = 15;
  const cellSkinCounts = new Int32Array(gridCols * gridRows);
  const cellTotalCounts = new Int32Array(gridCols * gridRows);
  const cellLumaSum = new Float32Array(gridCols * gridRows);
  const cellLumaSqSum = new Float32Array(gridCols * gridRows);

  for (let y = 0; y < height; y++) {
    const gy = Math.min(gridRows - 1, Math.floor((y / height) * gridRows));
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      // Standard BT.601 YCbCr conversion
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

      lumaSum += luma;
      lumaSqSum += luma * luma;

      const gx = Math.min(gridCols - 1, Math.floor((x / width) * gridCols));
      const cellIdx = gy * gridCols + gx;
      cellTotalCounts[cellIdx] += 1;
      cellLumaSum[cellIdx] += luma;
      cellLumaSqSum[cellIdx] += luma * luma;

      // Inclusive YCbCr skin-tone chrominance envelope across diverse skin tones
      const isSkin =
        luma > 35 &&
        luma < 245 &&
        cb >= 77 &&
        cb <= 129 &&
        cr >= 132 &&
        cr <= 176;

      if (isSkin) {
        cellSkinCounts[cellIdx] += 1;
      }
    }
  }

  const meanLuma = lumaSum / totalPixels;
  const frameVariance = Math.max(0, lumaSqSum / totalPixels - meanLuma * meanLuma);

  // Detect completely blocked, covered, or black/uniform camera
  if (meanLuma < 14 || frameVariance < 35) {
    return {
      status: "no_face",
      faceCount: 0,
      facingCamera: false,
      confidence: 0.92,
      engine: "canvas_presence_cv",
      boxes: [],
      detail: "Camera appears covered, dark, or no candidate is visible.",
    };
  }

  // Mark cells with meaningful skin-tone presence
  const activeCell = new Uint8Array(gridCols * gridRows);
  for (let i = 0; i < gridCols * gridRows; i++) {
    const count = cellTotalCounts[i];
    if (count === 0) continue;
    const ratio = cellSkinCounts[i] / count;
    if (ratio >= 0.3) {
      activeCell[i] = 1;
    }
  }

  // Connected-component labeling (4-connectivity + diagonal)
  const visited = new Uint8Array(gridCols * gridRows);
  const clusters: Array<{
    box: FaceBoundingBox;
    areaCells: number;
    skinScore: number;
    contrastStd: number;
  }> = [];

  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];

  for (let gy = 0; gy < gridRows; gy++) {
    for (let gx = 0; gx < gridCols; gx++) {
      const start = gy * gridCols + gx;
      if (!activeCell[start] || visited[start]) continue;

      const queue: number[] = [start];
      visited[start] = 1;
      let minX = gx;
      let maxX = gx;
      let minY = gy;
      let maxY = gy;
      let areaCells = 0;
      let skinPixels = 0;
      let totalPixelsInCluster = 0;
      let lSum = 0;
      let lSqSum = 0;

      while (queue.length > 0) {
        const curr = queue.pop()!;
        const cx = curr % gridCols;
        const cy = Math.floor(curr / gridCols);
        areaCells += 1;
        skinPixels += cellSkinCounts[curr];
        totalPixelsInCluster += cellTotalCounts[curr];
        lSum += cellLumaSum[curr];
        lSqSum += cellLumaSqSum[curr];

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (const [dx, dy] of dirs) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || nx >= gridCols || ny < 0 || ny >= gridRows) continue;
          const nIdx = ny * gridCols + nx;
          if (activeCell[nIdx] && !visited[nIdx]) {
            visited[nIdx] = 1;
            queue.push(nIdx);
          }
        }
      }

      const avgL = totalPixelsInCluster > 0 ? lSum / totalPixelsInCluster : 0;
      const variance =
        totalPixelsInCluster > 0 ? Math.max(0, lSqSum / totalPixelsInCluster - avgL * avgL) : 0;
      const contrastStd = Math.sqrt(variance);

      // Filter tiny noise blobs and flat uniform walls
      if (areaCells >= 5 && contrastStd >= 10) {
        clusters.push({
          box: {
            x: minX / gridCols,
            y: minY / gridRows,
            width: (maxX - minX + 1) / gridCols,
            height: (maxY - minY + 1) / gridRows,
          },
          areaCells,
          skinScore: totalPixelsInCluster > 0 ? skinPixels / totalPixelsInCluster : 0,
          contrastStd,
        });
      }
    }
  }

  clusters.sort((a, b) => b.areaCells - a.areaCells);

  if (clusters.length === 0) {
    return {
      status: "no_face",
      faceCount: 0,
      facingCamera: false,
      confidence: 0.8,
      engine: "canvas_presence_cv",
      boxes: [],
      detail: "Candidate moved out of the camera window or face is not visible.",
    };
  }

  // Only count secondary cluster as a second person if it is meaningfully sized
  const significantFaces = clusters.filter(
    (c, idx) => idx === 0 || c.areaCells >= Math.max(6, clusters[0].areaCells * 0.35)
  );

  if (significantFaces.length > 1) {
    return {
      status: "multiple_faces",
      faceCount: significantFaces.length,
      facingCamera: true,
      confidence: 0.82,
      engine: "canvas_presence_cv",
      boxes: significantFaces.map((f, idx) => ({
        ...f.box,
        label: idx === 0 ? "face" : "person",
      })),
      detail: `Multi-person detected: ${significantFaces.length} faces visible in the camera window.`,
    };
  }

  const primary = significantFaces[0];
  const phoneCheck = detectMobilePhoneRegion(imageData, width, height, [primary.box]);
  if (phoneCheck.detected && phoneCheck.box) {
    return {
      status: "mobile_phone_detected",
      faceCount: 1,
      facingCamera: true,
      confidence: phoneCheck.confidence,
      engine: "canvas_presence_cv",
      boxes: [{ ...primary.box, label: "face" }, phoneCheck.box],
      detail: phoneCheck.detail,
    };
  }

  if (isBoxOutOfFrame(primary.box)) {
    return {
      status: "out_of_frame",
      faceCount: 1,
      facingCamera: false,
      confidence: 0.85,
      engine: "canvas_presence_cv",
      boxes: [{ ...primary.box, label: "face" }],
      detail: "Candidate moved out of the camera window.",
    };
  }

  const poseCheck = evaluateFacingCamera(imageData, width, height, primary.box);
  if (!poseCheck.facing) {
    return {
      status: "looking_away",
      faceCount: 1,
      facingCamera: false,
      confidence: poseCheck.confidence,
      engine: "canvas_presence_cv",
      boxes: [{ ...primary.box, label: "face" }],
      detail: poseCheck.detail,
    };
  }

  return {
    status: "ok",
    faceCount: 1,
    facingCamera: true,
    confidence: Math.min(0.95, 0.55 + primary.skinScore * 0.4),
    engine: "canvas_presence_cv",
    boxes: [{ ...primary.box, label: "face" }],
    detail: "Candidate facing camera inside safe window.",
  };
}

/**
 * Stateful debounce + cooldown guard so transient movement (like blinking or
 * scratching) does not trigger false-positive High-severity violations, while
 * leaving the camera window reliably triggers a single evidence snapshot.
 */
export class FaceViolationStateMachine {
  private consecutiveAnomalyTicks = 0;
  private lastAnomalyKey: string | null = null;
  private lastTriggeredAtByKey = new Map<string, number>();

  constructor(
    private readonly consecutiveThreshold: number = 3,
    private readonly cooldownMs: number = 10_000
  ) {}

  evaluate(result: FaceTrackingFrameResult, nowMs: number = Date.now()): FaceViolationTrigger | null {
    if (
      result.status === "ok" ||
      result.status === "initializing" ||
      result.status === "unavailable"
    ) {
      this.consecutiveAnomalyTicks = 0;
      this.lastAnomalyKey = null;
      return null;
    }

    const key = result.status;
    if (this.lastAnomalyKey === key) {
      this.consecutiveAnomalyTicks += 1;
    } else {
      this.lastAnomalyKey = key;
      this.consecutiveAnomalyTicks = 1;
    }

    if (this.consecutiveAnomalyTicks < this.consecutiveThreshold) {
      return null;
    }

    const lastFired = this.lastTriggeredAtByKey.get(key);
    if (lastFired !== undefined && nowMs - lastFired < this.cooldownMs) {
      return null;
    }

    this.lastTriggeredAtByKey.set(key, nowMs);

    const anomaly: FaceViolationTrigger["anomaly"] =
      key === "multiple_faces"
        ? "multiple_faces"
        : key === "mobile_phone_detected"
          ? "mobile_phone_detected"
          : "no_face";

    return {
      anomaly,
      reason: key,
      confidence: Number(result.confidence.toFixed(2)),
      detail: result.detail,
      consecutiveTicks: this.consecutiveAnomalyTicks,
    };
  }

  reset(): void {
    this.consecutiveAnomalyTicks = 0;
    this.lastAnomalyKey = null;
    this.lastTriggeredAtByKey.clear();
  }
}

/**
 * Reusable live face tracker bound to an HTMLVideoElement.
 */
export class LiveFaceTracker {
  private nativeDetector: NativeFaceDetectorInstance | null = null;
  private nativeDetectorFailed = false;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;

  constructor() {
    if (typeof window !== "undefined") {
      const win = window as WindowWithFaceDetector;
      if (typeof win.FaceDetector === "function") {
        try {
          this.nativeDetector = new win.FaceDetector({
            fastMode: true,
            maxDetectedFaces: 4,
          });
        } catch {
          this.nativeDetector = null;
        }
      }
    }
  }

  private readVideoFrameData(
    videoEl: HTMLVideoElement
  ): { imageData: ImageData; width: number; height: number } | null {
    try {
      const targetW = 120;
      const targetH = Math.max(
        60,
        Math.round((videoEl.videoHeight / videoEl.videoWidth) * targetW)
      );
      if (!this.canvas) {
        this.canvas = document.createElement("canvas");
      }
      if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
      }
      if (!this.ctx) {
        this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
      }
      if (!this.ctx) return null;
      this.ctx.drawImage(videoEl, 0, 0, targetW, targetH);
      const imageData = this.ctx.getImageData(0, 0, targetW, targetH);
      return { imageData, width: targetW, height: targetH };
    } catch {
      return null;
    }
  }

  get activeEngine(): "native_face_detector" | "canvas_presence_cv" {
    return this.nativeDetector && !this.nativeDetectorFailed
      ? "native_face_detector"
      : "canvas_presence_cv";
  }

  async analyzeVideo(videoEl: HTMLVideoElement): Promise<FaceTrackingFrameResult> {
    if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
      return {
        status: "initializing",
        faceCount: 0,
        facingCamera: true,
        confidence: 0,
        engine: this.activeEngine,
        boxes: [],
        detail: "Initializing camera feed…",
      };
    }

    // 1. Try native Shape Detection FaceDetector API if supported
    if (this.nativeDetector && !this.nativeDetectorFailed) {
      try {
        const detected = await this.nativeDetector.detect(videoEl);
        const w = videoEl.videoWidth;
        const h = videoEl.videoHeight;
        const boxes: FaceBoundingBox[] = detected.map((f) => ({
          x: Math.max(0, Math.min(1, f.boundingBox.x / w)),
          y: Math.max(0, Math.min(1, f.boundingBox.y / h)),
          width: Math.max(0, Math.min(1, f.boundingBox.width / w)),
          height: Math.max(0, Math.min(1, f.boundingBox.height / h)),
        }));

        if (boxes.length === 0) {
          return {
            status: "no_face",
            faceCount: 0,
            facingCamera: false,
            confidence: 0.95,
            engine: "native_face_detector",
            boxes: [],
            detail: "Candidate moved out of the camera window or face is not visible.",
          };
        }

        if (boxes.length > 1) {
          return {
            status: "multiple_faces",
            faceCount: boxes.length,
            facingCamera: true,
            confidence: 0.95,
            engine: "native_face_detector",
            boxes: boxes.map((b, idx) => ({ ...b, label: idx === 0 ? "face" : "person" })),
            detail: `Multi-person detected: ${boxes.length} faces visible in the camera window.`,
          };
        }

        // Check for mobile phone / secondary screen even when native FaceDetector finds 1 face
        const frameData = this.readVideoFrameData(videoEl);
        if (frameData) {
          const phoneCheck = detectMobilePhoneRegion(
            frameData.imageData,
            frameData.width,
            frameData.height,
            boxes
          );
          if (phoneCheck.detected && phoneCheck.box) {
            return {
              status: "mobile_phone_detected",
              faceCount: 1,
              facingCamera: true,
              confidence: phoneCheck.confidence,
              engine: "native_face_detector",
              boxes: [{ ...boxes[0], label: "face" }, phoneCheck.box],
              detail: phoneCheck.detail,
            };
          }
        }

        if (isBoxOutOfFrame(boxes[0])) {
          return {
            status: "out_of_frame",
            faceCount: 1,
            facingCamera: false,
            confidence: 0.92,
            engine: "native_face_detector",
            boxes: [{ ...boxes[0], label: "face" }],
            detail: "Candidate moved out of the camera window.",
          };
        }

        if (frameData) {
          const poseCheck = evaluateFacingCamera(
            frameData.imageData,
            frameData.width,
            frameData.height,
            boxes[0]
          );
          if (!poseCheck.facing) {
            return {
              status: "looking_away",
              faceCount: 1,
              facingCamera: false,
              confidence: poseCheck.confidence,
              engine: "native_face_detector",
              boxes: [{ ...boxes[0], label: "face" }],
              detail: poseCheck.detail,
            };
          }
        }

        return {
          status: "ok",
          faceCount: 1,
          facingCamera: true,
          confidence: 0.96,
          engine: "native_face_detector",
          boxes: [{ ...boxes[0], label: "face" }],
          detail: "Candidate facing camera inside safe window.",
        };
      } catch {
        this.nativeDetectorFailed = true;
      }
    }

    // 2. Fallback: local Canvas YCbCr + contrast cluster tracker
    try {
      const frameData = this.readVideoFrameData(videoEl);
      if (!frameData) {
        return {
          status: "unavailable",
          faceCount: 0,
          facingCamera: false,
          confidence: 0,
          engine: "canvas_presence_cv",
          boxes: [],
          detail: "Canvas 2D context unavailable for face tracking.",
        };
      }

      return analyzeImageDataForFaces(frameData.imageData, frameData.width, frameData.height);
    } catch {
      return {
        status: "unavailable",
        faceCount: 0,
        facingCamera: false,
        confidence: 0,
        engine: "canvas_presence_cv",
        boxes: [],
        detail: "Unable to analyze webcam frame.",
      };
    }
  }
}
