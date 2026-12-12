interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export function getFullscreenElement(): Element | null {
  if (typeof document === "undefined") return null;
  const doc = document as FullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export function isDocumentFullscreen(): boolean {
  return Boolean(getFullscreenElement());
}

export async function requestDocumentFullscreen(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  if (typeof document === "undefined") {
    return { ok: false, error: "Fullscreen is not available in this environment." };
  }

  if (isDocumentFullscreen()) {
    return { ok: true };
  }

  const el = document.documentElement as FullscreenElement;
  try {
    if (typeof el.requestFullscreen === "function") {
      await el.requestFullscreen();
      return { ok: true };
    }
    if (typeof el.webkitRequestFullscreen === "function") {
      await el.webkitRequestFullscreen();
      return { ok: true };
    }
    return { ok: false, error: "Your browser does not support the Fullscreen API." };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Fullscreen request was blocked: ${err.message}`
          : "Fullscreen request was blocked by the browser. Click again to allow fullscreen.",
    };
  }
}

export async function exitDocumentFullscreen(): Promise<void> {
  if (typeof document === "undefined" || !getFullscreenElement()) return;
  const doc = document as FullscreenDocument;
  try {
    if (typeof doc.exitFullscreen === "function") {
      await doc.exitFullscreen();
    } else if (typeof doc.webkitExitFullscreen === "function") {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // Ignore errors when exiting fullscreen
  }
}
