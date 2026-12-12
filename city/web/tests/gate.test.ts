// Follows city/godot/tests/test_gate.gd.
//
// The style-pack gate: one district, live, switched through every style
// pack across a whole day.
//
// Godot boots main.gd; src/main.ts needs a page and a canvas, so the driver,
// the model and the host are wired here as it wires them. The styles to
// switch through are the five 3D packs (the pixel-art pack is not in this
// client yet), each built afresh from the model, and there is no player to
// join.

import { expect, test, vi } from "vitest";
import type { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { idiv } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { SceneModel } from "../src/core/scene_model";
import type { WorldDriver } from "../src/core/world_driver";
import type { StylePack } from "../src/styles/style_pack";
import { STYLES_3D, driver, hostWith } from "./suite";

// The day is run through five packs, each built three times over: more time
// than a test is given by default, on a busy machine.
vi.setConfig({ testTimeout: 180_000 });

function publicProjection(d: WorldDriver): Dict {
  return JSON.parse((d.world as CityWorld).projectJson("public"));
}

function publicIds(d: WorldDriver): string[] {
  const p = publicProjection(d);
  const ids: string[] = [];
  for (const room of p.rooms) {
    for (const v of [...room.occupants, ...room.waiting]) {
      ids.push(v.id);
    }
  }
  for (const v of p.in_transit) {
    ids.push(v.id);
  }
  // Riders are drawn too, inside their trams.
  for (const v of p.aboard ?? []) {
    ids.push(v.id);
  }
  return ids.sort();
}

function publicVehicles(d: WorldDriver): string[] {
  return (publicProjection(d).vehicles ?? []).map((v: Dict) => String(v.id)).sort();
}

test("one day through every style", async () => {
  const host = await hostWith();
  const { d } = await driver(false, 60);
  const model = new SceneModel();
  const motion = new Motion();
  // The projection's path into the scene, as main.ts lands it.
  d.projected.length = 0;
  d.projected.push((p) => {
    host.applyChanges(model.apply(p), motion);
    host.refreshViews(model);
  });
  d.project();
  const layout: Dict = JSON.parse((d.world as CityWorld).layoutJson());
  const activate = (dir: string): boolean => host.activate(dir, layout, model, motion, d.tickTime);
  const styles = host.discover();
  expect(styles.length, `every style pack: ${styles.length}`).toBeGreaterThanOrEqual(4);
  expect(styles, "the five 3D packs, in their order").toEqual(STYLES_3D);
  expect(activate(styles[0]), "booted: " + host.lastError).toBe(true);
  const hours = new Set<number>();
  for (let tick = 1; tick <= 600; tick++) {
    d.stepOnce();
    hours.add(idiv(model.time, 60));
    if ([100, 300, 500].includes(tick)) {
      const reference = [...model.occupants.keys()].sort();
      expect(reference, `tick ${tick}: the model holds exactly the public projection`).toEqual(publicIds(d));
      for (const id of reference) {
        const kind: Dict = model.occupants.get(id)?.view.kind ?? {};
        expect(kind.type, `tick ${tick}: no private agent in public (${id})`).not.toBe("PersonalAgent");
        expect(kind.type === "Human" && kind.tier === "Observer", `tick ${tick}: no observer in public (${id})`).toBe(false);
      }
      for (const dir of styles) {
        expect(activate(dir), `tick ${tick}: ${dir} is shown: ${host.lastError}`).toBe(true);
        const pack = host.pack as StylePack;
        const ids = [...pack.nodes.keys()].sort();
        expect(ids, `tick ${tick}: ${dir} shows the same occupants`).toEqual(reference);
        const trams = [...pack.vehicleNodes.keys()].sort();
        expect(trams, `tick ${tick}: ${dir} shows the same trams`).toEqual(publicVehicles(d));
        expect(pack.minutes, `tick ${tick}: ${dir} shows the same time`).toBe(model.time);
        for (const label of pack.labels.values()) {
          expect(label.visible, "names hidden by default in " + dir).toBe(false);
        }
        // Godot also checks the fixture banner stays on screen: the HUD is
        // the page's, and is not made here.
      }
    }
  }
  expect(hours.has(12) && hours.has(20), "the day passes noon and evening").toBe(true);
});
