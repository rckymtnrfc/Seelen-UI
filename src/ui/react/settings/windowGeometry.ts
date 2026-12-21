import { LogicalPosition, LogicalSize } from "@seelen-ui/lib/tauri";
import { availableMonitors, type Window } from "@tauri-apps/api/window";

/**
 * Remembers the settings window size, position and maximized state between openings.
 * Stored in logical (DPI-independent) units, in the settings webview's localStorage.
 */

const STORAGE_KEY = "settings-window-geometry";
const DEFAULT_SIZE = { width: 800, height: 500 };
const MIN_SIZE = { width: 600, height: 400 };

interface Geometry {
  width: number;
  height: number;
  x: number;
  y: number;
  maximized: boolean;
}

function load(): Geometry | null {
  try {
    const raw = globalThis.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Geometry>;
    const numbers = [parsed.width, parsed.height, parsed.x, parsed.y];
    if (numbers.some((n) => typeof n !== "number" || !Number.isFinite(n))) return null;
    return {
      width: Math.max(parsed.width!, MIN_SIZE.width),
      height: Math.max(parsed.height!, MIN_SIZE.height),
      x: parsed.x!,
      y: parsed.y!,
      maximized: parsed.maximized === true,
    };
  } catch {
    return null;
  }
}

function save(geometry: Geometry) {
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(geometry));
  } catch {
    // storage unavailable, the window just opens with the default size next time
  }
}

/** Whether the window's title area would land on a connected monitor. */
async function isOnScreen(geometry: Geometry): Promise<boolean> {
  const monitors = await availableMonitors();
  // a point a bit inside the top edge, where the user can grab the window
  const px = geometry.x + Math.min(100, geometry.width / 2);
  const py = geometry.y + 20;
  return monitors.some((monitor) => {
    const pos = monitor.position.toLogical(monitor.scaleFactor);
    const size = monitor.size.toLogical(monitor.scaleFactor);
    return px >= pos.x && px < pos.x + size.width && py >= pos.y && py < pos.y + size.height;
  });
}

/** Applies the stored geometry, or the default size centered if there is none or it's off-screen. */
export async function restoreWindowGeometry(window: Window): Promise<void> {
  await window.setSizeConstraints({ minWidth: MIN_SIZE.width, minHeight: MIN_SIZE.height });

  const stored = load();
  if (stored && (await isOnScreen(stored))) {
    await window.setSize(new LogicalSize(stored.width, stored.height));
    await window.setPosition(new LogicalPosition(stored.x, stored.y));
    if (stored.maximized) {
      await window.maximize();
    }
    return;
  }

  const size = stored ?? DEFAULT_SIZE;
  await window.setSize(new LogicalSize(size.width, size.height));
  await window.center();
}

/** Saves the geometry whenever the window is moved, resized, maximized or restored. */
export async function trackWindowGeometry(window: Window): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const persist = async () => {
    // minimized windows report a bogus off-screen position
    if (await window.isMinimized()) return;

    const maximized = await window.isMaximized();
    const previous = load();

    if (maximized) {
      // keep the normal size/position to come back to when unmaximized
      save({ ...(previous ?? { ...DEFAULT_SIZE, x: 0, y: 0 }), maximized: true });
      return;
    }

    const scale = await window.scaleFactor();
    const size = (await window.innerSize()).toLogical(scale);
    const position = (await window.outerPosition()).toLogical(scale);
    save({
      width: Math.round(size.width),
      height: Math.round(size.height),
      x: Math.round(position.x),
      y: Math.round(position.y),
      maximized: false,
    });
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void persist(), 400);
  };

  await window.onResized(schedule);
  await window.onMoved(schedule);
}
