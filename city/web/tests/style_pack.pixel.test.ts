// Follows city/godot/tests/test_style_pack.gd: its every-style tests, run
// for pixel art.
//
// The pixel-art style draws the catalogue's placements: each kind mapped in
// its style.json, each placement of the district drawn once and tagged with
// its ID, and any scatter of its own kept off walkable ground. The host
// here has the pixel-art pack alone, so `discover()` gives it alone. Godot
// reads the tree under the pack node; the pixel-art pack's tree is its
// canvas, which it draws itself rather than adding to the three.js scene,
// so the tests read under the canvas too.

import type { Object3D } from "three";
import { afterEach, describe, expect, test, vi } from "vitest";
import * as CityGeometry from "../src/core/city_geometry";
import type { Dict } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { NavQuery } from "../src/core/nav_query";
import { SceneModel } from "../src/core/scene_model";
import { isMultimesh } from "../src/styles/kit_town";
import type { PixelArtPack } from "../src/styles/pixel_art/pack";
import { StylePack } from "../src/styles/style_pack";
import { districtLayout, districtManifest, pixelHost, styleJson } from "./suite";

function manifest(): Dict {
  return JSON.parse(districtManifest());
}

/**
 * The placement IDs a node is tagged with: its own, or those of a
 * multimesh's instances (or a baked ground chunk's placements).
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
 * How many times each placement ID is drawn under `roots`: once per
 * outermost tagged node (a tagged node's own tagged pieces are part of it),
 * a far twin of tiled planting not counted.
 */
function drawn(roots: Object3D[]): Map<string, number> {
  const out = new Map<string, number>();
  const stack: Object3D[] = [...roots];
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

/** Every node under `roots` whose name begins with `prefix` (Godot's find_children("Prefix*")). */
function named(roots: Object3D[], prefix: string): Object3D[] {
  const out: Object3D[] = [];
  for (const root of roots) {
    root.traverse((n) => {
      if (n !== root && n.name.startsWith(prefix)) {
        out.push(n);
      }
    });
  }
  return out;
}

/** What the pack draws: its own children and its canvas. */
function treeOf(pack: PixelArtPack): Object3D[] {
  return [pack, pack.canvas];
}

describe("style pack (pixel art)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // A kind drawn from another section of style.json (a seat's furniture, a
  // building's exterior) names an entry that section has.
  test("every style maps every kind", async () => {
    const h = await pixelHost();
    const dirs = h.discover();
    expect(dirs, "the packs this host has").toStrictEqual(["pixel_art"]);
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
    const h = await pixelHost();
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
      const pack = h.pack as PixelArtPack;
      const seen = drawn(treeOf(pack));
      const missing = want.filter((id) => !seen.has(id));
      // Soft ground (a meadow) is planted clump by clump, each clump an
      // instance carrying its ID; everything else is drawn once.
      const twice = want.filter((id) => (seen.get(id) ?? 0) > 1 && !soft.has(id));
      expect(missing, dir + " draws every placement").toStrictEqual([]);
      expect(twice, dir + " draws each once").toStrictEqual([]);
      const unknown: string[] = [];
      for (const id of want) {
        const node = pack.placementNodes.get(id);
        if (node === undefined || !tags(node).includes(id) || !treeOf(pack).some((root) => isAncestorOf(root, node))) {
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
    const h = await pixelHost();
    // The district as the client gets it from the core: its places, with
    // the walkable grid.
    const l = await districtLayout();
    const nav = NavQuery.fromLayout(l);
    expect(nav.cols > 0, "the layout carries the grid").toBe(true);
    for (const dir of h.discover()) {
      expect(h.activate(dir, l, new SceneModel(), new Motion(), 0.0), dir + " builds: " + h.lastError).toBe(true);
      const pack = h.pack as PixelArtPack;
      if ("boat" in pack.style) {
        expect(pack.decor.length > 0, dir + " moors its boats as scatter of its own").toBe(true);
      }
      for (const d of pack.decor) {
        expect(CityGeometry.clearOfWalkable(nav, d.rectCm), `${dir} scatters ${d.node.name} at ${JSON.stringify(d.rectCm)} clear of walkable cells`).toBe(true);
      }
      const untagged: string[] = [];
      for (const n of named(treeOf(pack), "Planting")) {
        if (isMultimesh(n) && tags(n).length !== n.userData.instanceCount) {
          untagged.push(n.name);
        }
      }
      expect(untagged, dir + " plants only placements").toStrictEqual([]);
      expect(named(treeOf(pack), "Grove").length, dir + " plants no grove of its own").toBe(0);
    }
  });

  // A building or a vehicle stands as a facility or runs on a line, never
  // as a district placement: a pack given one says so, naming the kind and
  // the section its art is in, and still marks the spot. Godot collects the
  // warnings pushed to its log; here they go to the console.
  test("a building or vehicle placed as a placement is warned of", async () => {
    const h = await pixelHost();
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
