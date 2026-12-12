// Follows city/godot/core/frame_pacing.gd.
//
// How the client paces its frames. The Godot client presents with vsync at
// the display's own rate unless `--fps` sets a cap. A browser paces a page
// itself: requestAnimationFrame runs at the display's rate and cannot be
// told otherwise, so only `policy` carries over; nothing here applies it.
// A cap would mean skipping frames by hand, which is left to the phase that
// brings the settings.

/**
 * {vsync, max_fps} for a display of `refreshHz` (negative if unknown) and
 * an `--fps` request: -1 unset, 0 the display's own rate with vsync, N a
 * cap of N frames a second.
 */
export function policy(_refreshHz: number, requested: number): { vsync: boolean; max_fps: number } {
  if (requested === 0) {
    return { vsync: true, max_fps: 0 };
  }
  if (requested > 0) {
    return { vsync: false, max_fps: requested };
  }
  return { vsync: true, max_fps: 0 };
}
