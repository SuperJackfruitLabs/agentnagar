// Follows city/godot/tests/test_neon_pack.gd.
//
// 10 Neon noir: the lit styles' contract (lit_pack_suite.ts), plus neon
// that lights at dusk and goes dark by day, lamp lights that fade with
// distance and cast no shadow, and reflections on wet ground.
//
// Godot's lamps are OmniLight3Ds. Here they are records the pack keeps
// (Pack3D.lamps) of lamps in a grid every lit material reads (LampGrid,
// core/lit.ts): a lamp's energy and reach are the grid's, where it starts
// to fade with distance is the record's `fadeBegin`, a lamp under hanging
// lights (Godot's meta `lights_of`) is one of kind "lights", and no lamp is
// a light of the scene's, so none can cast a shadow.

import type { Object3D } from "three";
import { describe, expect, test } from "vitest";
import type { LampGrid } from "../src/core/lit";
import { findChild, surfacesOf } from "../src/core/nodes";
import type { KitTown } from "../src/styles/kit_town";
import { host, lit, litPackSuite, modelOf, person } from "./lit_pack_suite";

const DIR = "neon_noir";

describe("neon pack", () => {
  litPackSuite(DIR);

  test("neon is lit at night and dark by day", async () => {
    const h = await host(DIR, [], 1320);
    const pack = lit(h);
    const neon = (pack.town as KitTown).neonMaterials;
    expect(neon.length > 0, "the city has neon").toBe(true);
    expect(
      neon.every((m) => m.emissiveIntensity > 1.0),
      "all lit at night",
    ).toBe(true);
    pack.setTimeOfDay(720);
    expect(
      neon.every((m) => m.emissiveIntensity === 0.0),
      "dark glass by day",
    ).toBe(true);
  });

  test("lamps are cheap warm lights", async () => {
    const h = await host(DIR, [], 1320);
    const pack = lit(h);
    expect(pack.lamps.length > 10, `many lamps (${pack.lamps.length})`).toBe(true);
    // No lamp is a light of the scene's: the sun alone is, and it alone
    // may cast a shadow.
    const lights: Object3D[] = [];
    pack.traverse((n) => {
      if ((n as { isLight?: boolean }).isLight === true && n.castShadow) {
        lights.push(n);
      }
    });
    expect(
      lights.every((n) => n === pack.sun),
      "no lamp casts shadows",
    ).toBe(true);
    for (const lamp of pack.lamps) {
      expect(lamp.fadeBegin > 0.0, `far lamps fade out: ${lamp.of}`).toBe(true);
    }
  });

  test("wet ground reflects in rain", async () => {
    const h = await host(DIR, [], 1320);
    const pack = lit(h);
    expect(pack.env.ssr_enabled, "no reflections while dry").toBe(false);
    pack.setRain(0.8);
    expect(pack.env.ssr_enabled, "screen-space reflections on the wet ground").toBe(true);
    pack.setRain(0.0);
    expect(pack.env.ssr_enabled, "off again").toBe(false);
  });

  test("a jacket shows on the far body too", async () => {
    const h = await host(DIR, [person("person:j", { type: "Human", tier: "Registered" }, 0, 0, "0")]);
    const model = modelOf(lit(h), "person:j");
    const jacket = findChild(model, "jacket");
    expect(jacket !== null && jacket.visible, "outfit 0 wears the jacket").toBe(true);
    const far = findChild(model, "far") as Object3D;
    // The far body's surfaces keep the kit's names for them as their role.
    const top = surfacesOf(far).find((s) => String(s.userData.role ?? "") === "top");
    expect(top !== undefined, "the far body has a top").toBe(true);
    expect(
      jacket !== null && jacket.userData.override === true && top !== undefined && top.material === surfacesOf(jacket)[0].material,
      "from afar, the jacket's colour",
    ).toBe(true);
  });

  test("a hood never fights a ponytail or a backpack", async () => {
    const views = [];
    for (let k = 0; k < 8; k++) {
      views.push(person(`person:${k}`, { type: "Human", tier: "Registered" }, k * 150, 0, String(k)));
    }
    // Godot's eight people all wear hair style 2, the ponytail, which hides
    // every hood before the test looks: as written it finds no one hooded.
    // So the same is asked of every outfit in each of the other hair styles
    // too, where the hoods do show.
    for (let k = 0; k < 8; k++) {
      for (const hair of [0, 1, 3]) {
        const view = person(`person:${k}-${hair}`, { type: "Human", tier: "Registered" }, k * 150, 200 + hair * 150, String(k));
        view.appearance = { palette: String(k), hair: String(hair) };
        views.push(view);
      }
    }
    const h = await host(DIR, views);
    let hooded = 0;
    for (const view of views) {
      const model = modelOf(lit(h), String(view.id));
      const hood = findChild(model, "hood");
      if (hood === null || !hood.visible) {
        continue;
      }
      hooded += 1;
      const k = String(view.appearance.palette);
      const tail = findChild(model, "hair_2");
      const backpack = findChild(model, "backpack");
      expect(tail === null || !tail.visible, `no ponytail through the hood (outfit ${k})`).toBe(true);
      expect(backpack === null || !backpack.visible, `no backpack over the hood (outfit ${k})`).toBe(true);
    }
    expect(hooded > 0, `some of them are hooded (${hooded})`).toBe(true);
  });

  test("the great tree glows from below at night", async () => {
    const h = await host(DIR, [], 1320);
    const pack = lit(h);
    const grid = pack.lampGrid as LampGrid;
    const glows = pack.lamps.filter((l) => l.kind === "lights");
    expect(glows.length, "one warm light, under the great tree's lights (not every bench's strip)").toBe(1);
    expect(grid.energyOf(glows[0].index) > 1.0, "lit after dark").toBe(true);
    pack.setTimeOfDay(720);
    expect(grid.energyOf(glows[0].index), "off by day").toBe(0.0);
  });

  test("low lights wash less than lamp posts", async () => {
    const h = await host(DIR, [], 1320);
    const pack = lit(h);
    const grid = pack.lampGrid as LampGrid;
    const low = pack.lamps.filter((l) => l.at.y < 1.5 && l.kind !== "lights");
    const high = pack.lamps.filter((l) => l.at.y >= 3.0);
    expect(low.length > 0 && high.length > 0, "both kinds of light").toBe(true);
    const lowEnergy = grid.energyOf(low[0].index);
    const highEnergy = grid.energyOf(high[0].index);
    expect(lowEnergy < highEnergy * 0.5, `a ground light is dimmer: ${lowEnergy} vs ${highEnergy}`).toBe(true);
    expect(
      low.every((l) => l.range <= 4.0 && grid.rangeOf(l.index) <= 4.0),
      "and washes only the paving round it (a light's cost is its reach)",
    ).toBe(true);
  });
});
