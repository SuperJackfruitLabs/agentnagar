// Follows city/godot/tests/test_weather.gd.
//
// Rain in the world: the projection's rain reaches every style, eased so it
// never jumps, and every style shows it.
//
// Godot's last test runs for every pack it discovers; only the voxel pack
// exists here, so it runs for voxel alone.
//
// One test more than test_weather.gd has closes the file: the weather the
// HUD shows, which Godot holds in test_play_hud.gd. The HUD itself needs a
// page, so it is held through the function that chooses its icon.

import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { findChild } from "../src/core/nodes";
import { SceneModel } from "../src/core/scene_model";
import { StyleHost } from "../src/core/style_host";
import { PlayHud } from "../src/core/ui/play_hud";
import { StylePack } from "../src/styles/style_pack";
import { districtManifest, voxelHost } from "./suite";

function manifest(): Dict {
  return JSON.parse(districtManifest());
}

function projection(rain: number | null): Dict {
  const p: Dict = { rooms: [], in_transit: [], time_of_day: 1200 };
  if (rain !== null) {
    p.rain = rain;
  }
  return p;
}

/**
 * A pack that draws nothing: what Godot's tests/fixtures/fake_pack is to
 * its host, registered here by name as every pack of this client is.
 */
class FakePack extends StylePack {
  built = false;

  override buildWorld(m: Dict): boolean {
    this.built = "city" in m;
    return this.built;
  }
}

describe("weather", () => {
  test("the scene model reports rain changes", () => {
    const m = new SceneModel();
    const first = m.apply(projection(60));
    expect(
      first.some((c) => c.type === "rain" && c.percent === 60),
      `rain arrives: ${JSON.stringify(first)}`,
    ).toBe(true);
    expect(
      m.apply(projection(60)).some((c) => c.type === "rain"),
      "no change, no news",
    ).toBe(false);
    const gone = m.apply(projection(null));
    expect(
      gone.some((c) => c.type === "rain" && c.percent === 0),
      "no rain reported as none",
    ).toBe(true);
  });

  test("rain eases and never jumps", () => {
    const h = new StyleHost();
    h.register("fake_pack", () => new FakePack());
    h.setStyle("fake_pack", { name: "Fake", order: 1, day_night: {} });
    const model = new SceneModel();
    const motion = new Motion();
    h.activate("fake_pack", manifest(), model, motion, 0.0);
    h.applyChanges(model.apply(projection(60)), motion);
    let last = h.rain;
    for (let f = 0; f < 240; f++) {
      h.tickFrame(0.5, motion, 1.0, 1.0 / 60.0);
      expect(Math.abs(h.rain - last) <= 0.05, `frame ${f} moves the rain ${(h.rain - last).toFixed(3)}`).toBe(true);
      last = h.rain;
    }
    expect(Math.abs(h.rain - 0.6) < 0.001, `it settles at 60%: ${h.rain.toFixed(3)}`).toBe(true);
    expect(h.pack?.rain, "and the pack is told").toBe(h.rain);
  });

  test("every style shows rain", async () => {
    const h = await voxelHost();
    for (const dir of h.discover()) {
      expect(h.activate(dir, manifest(), new SceneModel(), new Motion(), 0.0), dir + " builds").toBe(true);
      const pack = h.pack as StylePack;
      pack.setRain(0.8);
      const rain = findChild(pack, "Rain");
      expect(rain !== null && rain.visible, dir + " shows rain").toBe(true);
      pack.setRain(0.0);
      expect(rain === null || !rain.visible, dir + " stops showing it").toBe(true);
    }
  });

  // Follows test_play_hud.gd's test_clock_and_weather, as far as the
  // weather goes: the icon beside the clock is a sun by day, a moon by
  // night and rain when it rains. (Its clock text is the HUD's own, on a
  // page.)
  test("the HUD's weather follows the clock and the rain", () => {
    expect(PlayHud.weatherKind(516, 0.0), "day").toBe("sun");
    expect(PlayHud.weatherKind(1300, 0.0), "night").toBe("moon");
    expect(PlayHud.weatherKind(1300, 0.5), "rain").toBe("rain");
  });
});
