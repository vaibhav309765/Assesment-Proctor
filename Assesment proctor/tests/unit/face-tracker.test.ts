import { describe, expect, it } from "vitest";
import {
  FaceViolationStateMachine,
  analyzeImageDataForFaces,
  detectMobilePhoneRegion,
  evaluateFacingCamera,
  isBoxOutOfFrame,
} from "@/lib/face-tracker";

function makeSolidImageData(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number
): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { data, width, height, colorSpace: "srgb" } as ImageData;
}

function paintTexturedFaceRegion(
  img: ImageData,
  rx: number,
  ry: number,
  rw: number,
  rh: number
) {
  const { width, data } = img;
  for (let y = ry; y < ry + rh; y++) {
    for (let x = rx; x < rx + rw; x++) {
      const idx = (y * width + x) * 4;
      // Skin-tone RGB with mild facial contrast variance (eyes/shadow pattern)
      const isEyeBand = y > ry + rh * 0.28 && y < ry + rh * 0.42;
      const isLeftEye = x > rx + rw * 0.2 && x < rx + rw * 0.4;
      const isRightEye = x > rx + rw * 0.6 && x < rx + rw * 0.8;
      if (isEyeBand && (isLeftEye || isRightEye)) {
        data[idx] = 85;
        data[idx + 1] = 60;
        data[idx + 2] = 48;
      } else {
        const shade = (x + y) % 2 === 0 ? 10 : -10;
        data[idx] = Math.min(255, Math.max(0, 210 + shade));
        data[idx + 1] = Math.min(255, Math.max(0, 165 + shade));
        data[idx + 2] = Math.min(255, Math.max(0, 135 + shade));
      }
      data[idx + 3] = 255;
    }
  }
}

describe("Live Face Tracker", () => {
  it("detects out-of-frame bounding boxes near edges", () => {
    expect(isBoxOutOfFrame({ x: 0.35, y: 0.25, width: 0.3, height: 0.4 })).toBe(false);
    expect(isBoxOutOfFrame({ x: 0.0, y: 0.25, width: 0.12, height: 0.4 })).toBe(true);
    expect(isBoxOutOfFrame({ x: 0.88, y: 0.25, width: 0.12, height: 0.4 })).toBe(true);
    expect(isBoxOutOfFrame({ x: 0.35, y: 0.0, width: 0.3, height: 0.1 })).toBe(true);
  });

  it("flags dark/covered camera as no_face", () => {
    const img = makeSolidImageData(120, 90, 2, 2, 2);
    const res = analyzeImageDataForFaces(img, 120, 90);
    expect(res.status).toBe("no_face");
    expect(res.faceCount).toBe(0);
  });

  it("flags bright blank background without face as no_face", () => {
    const img = makeSolidImageData(120, 90, 220, 225, 235);
    // Add non-skin contrast noise so frame variance check passes
    for (let y = 0; y < 90; y += 2) {
      for (let x = 0; x < 120; x += 2) {
        const idx = (y * 120 + x) * 4;
        img.data[idx] = 40;
        img.data[idx + 1] = 80;
        img.data[idx + 2] = 140;
      }
    }
    const res = analyzeImageDataForFaces(img, 120, 90);
    expect(res.status).toBe("no_face");
    expect(res.faceCount).toBe(0);
  });

  it("reports ok when a face region is centered in the camera window", () => {
    const img = makeSolidImageData(120, 90, 35, 45, 70);
    paintTexturedFaceRegion(img, 42, 22, 36, 44);
    const res = analyzeImageDataForFaces(img, 120, 90);
    expect(res.status).toBe("ok");
    expect(res.faceCount).toBe(1);
    expect(res.boxes.length).toBe(1);
  });

  it("reports out_of_frame when the candidate moves near the side edge", () => {
    const img = makeSolidImageData(120, 90, 35, 45, 70);
    paintTexturedFaceRegion(img, 0, 24, 18, 42);
    const res = analyzeImageDataForFaces(img, 120, 90);
    expect(res.status).toBe("out_of_frame");
    expect(res.faceCount).toBe(1);
  });

  it("reports multiple_faces when two separate face regions appear", () => {
    const img = makeSolidImageData(120, 90, 35, 45, 70);
    paintTexturedFaceRegion(img, 16, 22, 28, 40);
    paintTexturedFaceRegion(img, 76, 22, 28, 40);
    const res = analyzeImageDataForFaces(img, 120, 90);
    expect(res.status).toBe("multiple_faces");
    expect(res.faceCount).toBe(2);
  });

  it("debounces transient absence and enforces cooldown in FaceViolationStateMachine", () => {
    const sm = new FaceViolationStateMachine(3, 10_000);
    const outFrame = {
      status: "out_of_frame" as const,
      faceCount: 1,
      facingCamera: false,
      confidence: 0.9,
      engine: "canvas_presence_cv" as const,
      boxes: [],
      detail: "Candidate moved out of the camera window.",
    };
    const okFrame = {
      status: "ok" as const,
      faceCount: 1,
      facingCamera: true,
      confidence: 0.95,
      engine: "canvas_presence_cv" as const,
      boxes: [],
      detail: "ok",
    };

    // 1st and 2nd tick do not fire yet
    expect(sm.evaluate(outFrame, 1000)).toBeNull();
    expect(sm.evaluate(outFrame, 1700)).toBeNull();
    // Returning to frame resets counter
    expect(sm.evaluate(okFrame, 2400)).toBeNull();
    // Need 3 consecutive ticks again
    expect(sm.evaluate(outFrame, 3100)).toBeNull();
    expect(sm.evaluate(outFrame, 3800)).toBeNull();
    const trigger = sm.evaluate(outFrame, 4500);
    expect(trigger).not.toBeNull();
    expect(trigger?.anomaly).toBe("no_face");
    expect(trigger?.reason).toBe("out_of_frame");

    // Cooldown suppresses duplicate immediately after
    expect(sm.evaluate(outFrame, 5200)).toBeNull();
    // Fires again after cooldown window elapses
    expect(sm.evaluate(outFrame, 15_000)).not.toBeNull();
  });

  it("detects a bright handheld mobile phone screen outside the face box", () => {
    const img = makeSolidImageData(120, 90, 40, 48, 65);
    paintTexturedFaceRegion(img, 42, 18, 34, 40);
    // Paint a bright cool-white rectangular phone screen on the right side
    for (let y = 42; y < 72; y++) {
      for (let x = 84; x < 102; x++) {
        const idx = (y * 120 + x) * 4;
        img.data[idx] = 225;
        img.data[idx + 1] = 235;
        img.data[idx + 2] = 250;
        img.data[idx + 3] = 255;
      }
    }

    const phone = detectMobilePhoneRegion(img, 120, 90, [
      { x: 42 / 120, y: 18 / 90, width: 34 / 120, height: 40 / 90 },
    ]);
    expect(phone.detected).toBe(true);
    expect(phone.box?.label).toBe("device");

    const full = analyzeImageDataForFaces(img, 120, 90);
    expect(full.status).toBe("mobile_phone_detected");
  });

  it("flags candidate as looking_away when head is strongly turned sideways", () => {
    const img = makeSolidImageData(120, 90, 35, 45, 70);
    // Paint skin only on the left half of a centered bounding box (profile / turned away)
    for (let y = 20; y < 62; y++) {
      for (let x = 42; x < 60; x++) {
        const idx = (y * 120 + x) * 4;
        img.data[idx] = 212;
        img.data[idx + 1] = 165;
        img.data[idx + 2] = 132;
        img.data[idx + 3] = 255;
      }
    }
    const pose = evaluateFacingCamera(img, 120, 90, {
      x: 42 / 120,
      y: 20 / 90,
      width: 36 / 120,
      height: 42 / 90,
    });
    expect(pose.facing).toBe(false);
  });

  it("accepts symmetric frontal face as facing the camera", () => {
    const img = makeSolidImageData(120, 90, 35, 45, 70);
    paintTexturedFaceRegion(img, 42, 22, 36, 44);
    const pose = evaluateFacingCamera(img, 120, 90, {
      x: 42 / 120,
      y: 22 / 90,
      width: 36 / 120,
      height: 44 / 90,
    });
    expect(pose.facing).toBe(true);
  });
});
