// Follows city/godot/tests/test_style_pack.gd.
//
// Every style draws the catalogue's placements: each kind mapped in its
// style.json, each placement of the district drawn once and tagged with its
// ID, and any scatter a pack adds of its own kept off walkable ground.
//
// Godot runs each of these for every pack it discovers. Here `discover()`
// gives the five 3D packs; the pixel-art pack is not in this client yet.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Object3D } from "three";
import { afterEach, describe, expect, test, vi } from "vitest";
import * as CityGeometry from "../src/core/city_geometry";
import type { Dict } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { NavQuery } from "../src/core/nav_query";
import { SceneModel } from "../src/core/scene_model";
import { isMultimesh } from "../src/styles/kit_town";
import { StylePack } from "../src/styles/style_pack";
import { CITY, STYLES_3D, cityModule, districtLayout, districtManifest, hostWith, styleJson } from "./suite";

function manifest(): Dict {
  return JSON.parse(districtManifest());
}

function catalogueIds(): string[] {
  const text = readFileSync(join(CITY, "catalogue", "catalogue.json"), "utf8");
  return (JSON.parse(text).kinds as Dict[]).map((k) => String(k.id));
}

/**
 * The placement IDs a node is tagged with: its own, or those of a
 * multimesh's instances.
 */
function tags(n: Object3D): string[] {
  if (n.userData.placementId !== undefined) {
    return [String(n.userData.placementId)];
  }
  if (n.userData.placementIds !== undefined) {
    return [...(n.userData.placementIds as string[])];
  }
  return [];
}

/**
 * How many times each placement ID is drawn under `root`: once per
 * outermost tagged node (a tagged node's own tagged pieces are part of it),
 * a far twin of tiled planting not counted.
 */
function drawn(root: Object3D): Map<string, number> {
  const out = new Map<string, number>();
  const stack: Object3D[] = [root];
  while (stack.length > 0) {
    const n = stack.pop() as Object3D;
    const ids = tags(n);
    if (ids.length > 0) {
      if (n.userData.farOf === undefined) {
        for (const id of ids) {
          out.set(id, (out.get(id) ?? 0) + 1);
        }
      }
      continue;
    }
    stack.push(...n.children);
  }
  return out;
}

function isAncestorOf(root: Object3D, node: Object3D): boolean {
  for (let p = node.parent; p !== null; p = p.parent) {
    if (p === root) {
      return true;
    }
  }
  return false;
}

/** Every node under `root` whose name begins with `prefix` (Godot's find_children("Prefix*")). */
function named(root: Object3D, prefix: string): Object3D[] {
  const out: Object3D[] = [];
  root.traverse((n) => {
    if (n !== root && n.name.startsWith(prefix)) {
      out.push(n);
    }
  });
  return out;
}

describe("style pack", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("the required props are the catalogue's kinds", async () => {
    // In Godot StylePack.kinds() asks a world for its catalogue when first
    // called; here the module's catalogue is read once it has loaded.
    await cityModule();
    const ids = catalogueIds();
    expect(ids.length > 20, `the catalogue has its kinds (${ids.length})`).toBe(true);
    expect(StylePack.required().props, "every kind, in the catalogue's order").toStrictEqual(ids);
    expect(Object.keys(StylePack.kinds()), "the kinds by ID").toStrictEqual(ids);
  });

  // A kind drawn from another section of style.json (a seat's furniture, a
  // building's exterior) names an entry that section has.
  test("every style maps every kind", async () => {
    const h = await hostWith();
    const dirs = h.discover();
    expect(dirs, "the packs this client has").toStrictEqual(["lowpoly_tropical", "voxel", "anime_cel", "solarpunk", "neon_noir"]);
    expect(dirs, "which are the 3D packs").toStrictEqual([...STYLES_3D]);
    for (const dir of dirs) {
      const style = styleJson(dir);
      expect(StylePack.unmapped(style), dir + " maps every kind").toStrictEqual([]);
      for (const kind of StylePack.required().props) {
        const entry: Dict = style.props[kind] ?? {};
        if ("seat" in entry) {
          expect(entry.seat in style.seats, `${dir} draws ${kind} as seat ${entry.seat}`).toBe(true);
        }
        if ("building" in entry) {
          expect(entry.building in style.exteriors, `${dir} draws ${kind} as exterior ${entry.building}`).toBe(true);
        }
      }
    }
  });

  test("every pack draws each placement once, tagged with its ID", async () => {
    const h = await hostWith();
    const m = manifest();
    const want = CityGeometry.placements(m).map((p) => p.id);
    expect(want.length, "the district's placements").toBe(843);
    const soft = new Set<string>();
    for (const p of CityGeometry.placements(m)) {
      const kind: Dict = StylePack.kinds()[p.kind] ?? {};
      if ((kind.footprint ?? []).length === 0 && (kind.soft ?? []).length > 0) {
        soft.add(p.id);
      }
    }
    expect(soft.size, "the district's meadows").toBe(3);
    for (const dir of h.discover()) {
      expect(h.activate(dir, m, new SceneModel(), new Motion(), 0.0), dir + " builds: " + h.lastError).toBe(true);
      const pack = h.pack as StylePack;
      const seen = drawn(pack);
      const missing = want.filter((id) => !seen.has(id));
      // Soft ground (a meadow) is planted clump by clump, each clump an
      // instance carrying its ID; everything else is drawn once.
      const twice = want.filter((id) => (seen.get(id) ?? 0) > 1 && !soft.has(id));
      expect(missing, dir + " draws every placement").toStrictEqual([]);
      expect(twice, dir + " draws each once").toStrictEqual([]);
      const unknown: string[] = [];
      for (const id of want) {
        const node = pack.placementNodes.get(id);
        if (node === undefined || !tags(node).includes(id) || !isAncestorOf(pack, node)) {
          unknown.push(id);
        }
      }
      expect(unknown, dir + " keys each drawn node by its placement's ID").toStrictEqual([]);
    }
  });

  // What a pack scatters of its own (planting between placements, moored
  // boats, clutter) stands where no walkable cell lies within 10 cm, and no
  // planting is drawn but the placements'.
  test("a pack's own scatter lies clear of walkable cells", async () => {
    const h = await hostWith();
    // The district as the client gets it from the core: its places, with
    // the walkable grid.
    const l = await districtLayout();
    const nav = NavQuery.fromLayout(l);
    expect(nav.cols > 0, "the layout carries the grid").toBe(true);
    for (const dir of h.discover()) {
      expect(h.activate(dir, l, new SceneModel(), new Motion(), 0.0), dir + " builds: " + h.lastError).toBe(true);
      const pack = h.pack as StylePack;
      if ("boat" in pack.style) {
        expect(pack.decor.length > 0, dir + " moors its boats as scatter of its own").toBe(true);
      }
      for (const d of pack.decor) {
        expect(CityGeometry.clearOfWalkable(nav, d.rectCm), `${dir} scatters ${d.node.name} at ${JSON.stringify(d.rectCm)} clear of walkable cells`).toBe(true);
      }
      const untagged: string[] = [];
      for (const n of named(pack, "Planting")) {
        if (isMultimesh(n) && tags(n).length !== n.userData.instanceCount) {
          untagged.push(n.name);
        }
      }
      expect(untagged, dir + " plants only placements").toStrictEqual([]);
      expect(named(pack, "Grove").length, dir + " plants no grove of its own").toBe(0);
    }
  });

  // A building or a vehicle stands as a facility or runs on a line, never
  // as a district placement: a pack given one says so, naming the kind and
  // the section its art is in, and still marks the spot.
  //
  // Godot collects the warnings pushed to its log; here they go to the
  // console, which the test listens to while the pack builds.
  test("a building or vehicle placed as a placement is warned of", async () => {
    const h = await hostWith();
    const m = manifest();
    m.city.districts[0].placements = [
      { id: "placement:odd-hall", kind: "guild-hall", at: { x: 0, z: 600 } },
      { id: "placement:odd-tram", kind: "tram", at: { x: 400, z: 600 } },
    ];
    for (const dir of h.discover()) {
      const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
      const built = h.activate(dir, m, new SceneModel(), new Motion(), 0.0);
      const said = warnings.mock.calls.map((call) => call.map(String).join(" ")).join(" | ");
      warnings.mockRestore();
      expect(built, dir + " builds: " + h.lastError).toBe(true);
      expect(said.includes("guild-hall") && said.includes("exteriors"), dir + " warns of the placed hall: " + said).toBe(true);
      expect(said.includes("tram") && said.includes("vehicle"), dir + " warns of the placed tram: " + said).toBe(true);
      expect((h.pack as StylePack).placementNodes.has("placement:odd-hall"), dir + " still marks where it stands").toBe(true);
    }
  });
});
