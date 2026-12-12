// Follows city/godot/tests/test_bridge.gd.
//
// The Rust core as the client reaches it: the world loads and steps, hands
// out a projection, a layout with the core's grid, a display's sample panel
// and the catalogue, and refuses the operator's view without the flag.
//
// Godot reaches the core through a GDExtension class; here it is the
// browser module (wasm/city_web.wasm) behind `CityWorld`.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { CityModule, CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { DISTRICT, cityModule, districtFeed, districtManifest } from "./suite";

/** A world with the district loaded (seed 7, no crowd), as every test here but the first two makes one. */
async function loaded(): Promise<CityWorld> {
  const w = new CityWorld(await cityModule());
  w.load(districtManifest(), districtFeed(), 7, 0);
  return w;
}

describe("bridge", () => {
  test("extension loads", async () => {
    // Godot asks ClassDB whether CityWorld is registered; here the module
    // is instantiated from its file, and a world can be made from it.
    const module = await cityModule();
    expect(module, "CityWorld's module loads; run city/scripts/build-web.sh").toBeInstanceOf(CityModule);
    expect(typeof module.wasm.city_world_new, "the module makes worlds").toBe("function");
  });

  test("load and project", async () => {
    const w = new CityWorld(await cityModule());
    const result: Dict = JSON.parse(w.load(districtManifest(), districtFeed(), 7, 0));
    expect(result.ok, "district loads").toBe(true);
    for (let i = 0; i < 5; i++) {
      w.step();
    }
    expect(w.tick(), "ticks advance").toBe(5);
    const p: Dict = JSON.parse(w.projectJson("public"));
    expect("rooms" in p && "time_of_day" in p, "projection has rooms and time").toBe(true);
    w.free();
  });

  test("a display shows its sample panel read beside the manifest", async () => {
    const w = await loaded();
    // Godot gives the world the folder the manifest was read from
    // (set_fixture_dir). A page has no folder: each file beside the
    // manifest is handed over under its name there (setFixtureFile).
    for (const name of readdirSync(join(DISTRICT, "panels"))) {
      w.setFixtureFile(`panels/${name}`, readFileSync(join(DISTRICT, "panels", name), "utf8"));
    }
    const notices: Dict = JSON.parse(w.panelJson("placement:square-noticeboard"));
    expect(notices.type, `the Square's noticeboard: ${JSON.stringify(notices)}`).toBe("Notices");
    expect(notices.sample, "marked Sample").toBe(true);
    expect((notices.items ?? []).length, "three releases").toBe(3);
    const unbound: Dict = JSON.parse(w.panelJson("placement:commons-bookshelf"));
    expect(unbound.error?.code, "an unbound shelf shows nothing").toBe("unbound");
    w.free();
  });

  test("operator is refused without the flag", async () => {
    const w = await loaded();
    const p: Dict = JSON.parse(w.projectJson("operator"));
    expect(p.error?.code, "operator refused").toBe("operator-flag-required");
    w.free();
  });

  test("the layout carries facility categories", async () => {
    const w = await loaded();
    const layout: Dict = JSON.parse(w.layoutJson());
    const cats: Record<string, string> = {};
    for (const d of layout.city.districts) {
      for (const f of d.facilities) {
        if ("category" in f) {
          cats[f.id] = f.category;
        }
      }
    }
    // The boulevard tram's Avenue stop is a second transit place.
    expect(cats, "the four categories").toStrictEqual({
      "facility:guild-hall": "workshop",
      "facility:library": "library",
      "facility:tram-stop": "transit",
      "facility:avenue-stop": "transit",
      "facility:park": "park",
    });
    w.free();
  });

  test("the layout carries the core's grid and the catalogue is exposed", async () => {
    const w = await loaded();
    const grid: Dict = JSON.parse(w.layoutJson()).grid ?? {};
    expect("origin" in grid && grid.cols > 0 && grid.rows > 0, "the grid's origin and size").toBe(true);
    expect(grid.levels.length, "the ground level only").toBe(1);
    expect(grid.levels[0].level, "level 0").toBe(0);
    let cells = 0;
    for (const run of grid.levels[0].rooms) {
      cells += Math.trunc(run[1]);
    }
    expect(cells, "the runs cover every cell").toBe(Math.trunc(grid.cols) * Math.trunc(grid.rows));
    expect(grid.rooms.length === grid.outdoor.length && grid.spans.length > 0 && grid.seats.length > 0, "rooms, open ground, door spans and seats").toBe(true);
    const catalogue: Dict = JSON.parse(w.catalogueJson());
    expect(catalogue.version, "catalogue version 1").toBe(1);
    expect(
      (catalogue.kinds as Dict[]).some((k) => k.id === "planter"),
      "its kinds",
    ).toBe(true);
    w.free();
  });
});
