// Follows city/godot/tests/test_frame_pacing.gd.
//
// Frame pacing: the client presents at the display's own rate with vsync,
// high refresh included; `--fps` sets a cap instead. Only the policy is
// held here: a browser paces its own frames, and nothing in the web client
// applies the policy (src/core/frame_pacing.ts says why).

import { describe, expect, test } from "vitest";
import { parse } from "../src/core/args";
import { policy } from "../src/core/frame_pacing";

describe("frame pacing", () => {
  test("ordinary displays keep vsync", () => {
    expect(policy(60, -1), "60 Hz").toStrictEqual({ vsync: true, max_fps: 0 });
    expect(policy(165, -1), "165 Hz").toStrictEqual({ vsync: true, max_fps: 0 });
  });

  test("very high refresh keeps vsync at its own rate", () => {
    expect(policy(360, -1), "360 Hz").toStrictEqual({ vsync: true, max_fps: 0 });
    expect(policy(240, -1), "240 Hz").toStrictEqual({ vsync: true, max_fps: 0 });
  });

  test("an unknown refresh rate keeps vsync", () => {
    expect(policy(-1, -1), "unknown").toStrictEqual({ vsync: true, max_fps: 0 });
  });

  test("fps option overrides", () => {
    // CityArgs.parse is `parse` of src/core/args.ts, which takes the same
    // arguments (the page makes them from its query string).
    expect(parse(["--fps=90"]).fps, "--fps").toBe(90);
    expect(parse([]).fps, "unset by default").toBe(-1);
    expect(policy(360, 90), "a cap of 90").toStrictEqual({ vsync: false, max_fps: 90 });
    expect(policy(60, 0), "0: the display's own rate").toStrictEqual({ vsync: true, max_fps: 0 });
  });
});
