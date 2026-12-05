// Follows city/godot/tests/test_pixel_pack.gd.
//
// The pixel pack v2 draws the district from the pre-rendered kit
// (city/tools/styles/pixel, conventions in assets/kit.json): façades a
// metre at a time, corners, roofs and the dome, blocks in their lots,
// baked ground with a shimmering river, a sliced tram from the projection,
// and night twins.
//
// Godot's 2D nodes are canvas.ts's; a texture's resource path is its path
// under the pack's folder ("assets/..."). Godot builds the pack on the
// district's manifest; here it is built, as every ported test builds a
// pack, on the layout of a world started on the district (suite.ts).

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import * as CityGeometry from "../src/core/city_geometry";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2, isEqualApprox, posmod, roundi, snappedf } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { SceneModel } from "../src/core/scene_model";
import type { StyleHost } from "../src/core/style_host";
import { KitTown } from "../src/styles/kit_town";
import { PixelArtPack } from "../src/styles/pixel_art/pack";
import type { AnimatedSprite2D, AtlasTexture, Texture2D } from "../src/styles/pixel_art/canvas";
import { IndexImage, Node2D, Sprite2D } from "../src/styles/pixel_art/canvas";
import { pixelFiles } from "../src/styles/pixel_art/files";
import { hasNightTwin } from "../src/styles/pixel_art/pixel_kit";
import type { Picture } from "../src/styles/pixel_art/png";
import { decodePng, inflate } from "../src/styles/pixel_art/png";
import { Townscape } from "../src/styles/pixel_art/townscape";
import { StylePack } from "../src/styles/style_pack";
import { STYLES, districtLayout, pixelHost, pixelPack, styleJson } from "./suite";

const DIR = join(STYLES, "pixel_art");

/** The pack built on the district, at noon (pack.gd's `built`). */
async function built(): Promise<PixelArtPack> {
  return (await pixelPack()).pack;
}

/** The resource paths of the sprites among `nodes` that have a texture. */
function paths(nodes: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    if (n instanceof Sprite2D && n.texture !== null) {
      out.push(n.texture.resourcePath);
    }
  }
  return out;
}

/** A path's file name (String.get_file). */
function fileOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** A path's file name without its extension (get_file().get_basename()). */
function baseOf(path: string): string {
  const f = fileOf(path);
  const dot = f.lastIndexOf(".");
  return dot < 0 ? f : f.slice(0, dot);
}

function world(pack: PixelArtPack): Node2D {
  return pack.world as Node2D;
}

function town(pack: PixelArtPack): Townscape {
  return pack.town as Townscape;
}

/** The pack built with three people standing in the square (pack.gd's `with_people`). */
async function withPeople(): Promise<{ host: StyleHost; pack: PixelArtPack }> {
  const host = await pixelHost();
  const views: Dict[] = [];
  for (let k = 0; k < 3; k++) {
    views.push({
      id: `p:${k}`,
      kind: { type: ["Human", "GuildAgent", "SimCitizen"][k], tier: "Registered" },
      display_name: `P${k}`,
      role: "",
      badge: null,
      appearance: { palette: String(k) },
      seat: null,
      presence: { headline: "Working" },
      pos: { x: 0, z: 600 },
      task_summary: null,
    });
  }
  const model = new SceneModel();
  model.apply({ rooms: [{ id: "room:plaza", occupants: views, waiting: [] }], in_transit: [], time_of_day: 720 });
  if (!host.activate("pixel_art", await districtLayout(), model, new Motion(), 0)) {
    throw new Error("the pixel-art pack was not shown: " + host.lastError);
  }
  return { host, pack: host.pack as PixelArtPack };
}

function bodyOf(pack: PixelArtPack, id: string): AnimatedSprite2D {
  return (pack.nodes.get(id) as Node2D).getNode<AnimatedSprite2D>("Body") as AnimatedSprite2D;
}

/** Color.html: a "#rrggbb" colour as its three bytes. */
function rgbOf(hex: string): [number, number, number] {
  const v = parseInt(hex.replace("#", "").slice(0, 6), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function palette(): Record<string, [string, string]> {
  return JSON.parse(readFileSync(join(DIR, "assets", "palette.json"), "utf8"));
}

describe("pixel pack", () => {
  test("the kit covers every key with no placeholders", async () => {
    const style = styleJson("pixel_art");
    expect(style.declared_placeholders ?? [], "nothing left to declare").toEqual([]);
    const pack = await built();
    expect(pack.missing, "every key the district asks for is mapped").toEqual([]);
    expect(pack.placeholders, "no sprite fell back to a placeholder").toBe(0);
  });

  test("buildings are sliced a metre at a time with low twins", async () => {
    const pack = await built();
    for (const b of CityGeometry.buildings(pack.manifest, StylePack.kinds())) {
      const fp = b.footprint;
      const shell = pack.shells.get(b.id);
      expect(shell, `${b.id} has a shell`).toBeDefined();
      if (shell === undefined) {
        continue;
      }
      const nearSlices = paths(shell.near).filter((p) => p.includes("/s_") || p.includes("/e_"));
      expect(nearSlices.length, `${b.id} near façade: one slice per metre`).toBe(Math.trunc(fp.w + fp.h));
      const openings = paths(shell.near).filter((p) => p.includes("_door_m"));
      expect(shell.low.length, `${b.id} a low twin for every near piece but a doorway's opening`).toBe(shell.near.length - openings.length);
      for (const n of shell.low) {
        expect(!n.visible, "low twins hidden while closed").toBe(true);
      }
      expect(shell.roof.children.length > 0, `${b.id} has a roof`).toBe(true);
      const far = paths(shell.far);
      expect(far.length, `${b.id} far walls and the back corner`).toBe(Math.trunc(fp.w + fp.h) + 1);
    }
    const hall = pack.shells.get("facility:guild-hall");
    const teeth = paths(hall?.roof.children ?? []).filter((p) => p.includes("/roof_"));
    expect(teeth.length, "four sawtooth teeth over 24 m").toBe(4 * 24);
    const lib = paths(pack.shells.get("facility:library")?.roof.children ?? []);
    expect(
      lib.some((p) => p.endsWith("library/dome.png")),
      "the library wears its dome",
    ).toBe(true);
  });

  test("doors open where the manifest has them", async () => {
    const pack = await built();
    const hall = pack.shells.get("facility:guild-hall");
    // The hall's two doors onto the square are on its east face: each a
    // metre of opening a metre of its width, between its two reveals.
    const openings = paths(hall?.near ?? []).filter((p) => p.includes("/e_door_m"));
    expect(openings.length, "two 2 m doors on the hall's east face").toBe(4);
    const reveals = paths(hall?.near ?? []).filter((p) => p.includes("/e_door_l") || p.includes("/e_door_r"));
    expect(reveals.length, "their leaves folded in a reveal either side").toBe(4);
    const lib = pack.shells.get("facility:library");
    const libDoors = paths(lib?.far ?? []).filter((p) => p.includes("/e_door_m"));
    expect(libDoors.length, "the library's door is on its west face (seen from inside)").toBe(2);
  });

  // Each doorway's opening is exactly as wide as its door and centred on
  // it: the metres a doorway's plan opens run from the door less half its
  // width to the door plus half, and a 3 m door opens three.
  test("a doorways opening is as wide as its door", () => {
    const fp = new Rect2(0, 0, 12, 8);
    let side: Dict = { side: "north", openings: [6.0], widths: [2.0] };
    let plan = Townscape.facadePlan(12, Townscape.doorStarts(side, fp), false);
    expect(plan.slice(4, 8), `a 2 m door opens metres 5 and 6: ${JSON.stringify(plan)}`).toEqual(["door_l", "door_m", "door_m", "door_r"]);
    side = { side: "south", openings: [4.0], widths: [3.0] };
    plan = Townscape.facadePlan(12, Townscape.doorStarts(side, fp), false);
    // South runs from its far end: 4 m from x = 12 is x = 8, so metres 6.5 to 9.5 round to 7..9.
    expect(plan.filter((n) => n === "door_m").length, `a 3 m door opens three metres: ${JSON.stringify(plan)}`).toBe(3);
  });

  // Partitions leave each interior door open exactly its width (1 m), the
  // walls either side running up to it.
  test("a partition leaves its door open as wide as the door", async () => {
    const pack = await built();
    const parent = new Node2D();
    world(pack).add(parent);
    town(pack).partition(parent, "assets/buildings/hall", new Vec2(-34, 2), new Vec2(-18, 2), [[new Vec2(-26, 2), 1.0]], "x");
    const spans: [number, number][] = [];
    for (const s of parent.children as Node2D[]) {
      const g = pack.groundOf(s);
      expect(isEqualApprox(g.y, 2.125), `a slice straddles the shared edge: its outer line at ${g.y}`).toBe(true);
      spans.push([g.x - 1.0, g.x]);
    }
    const open = (x: number): boolean => spans.every((sp) => x <= sp[0] + 1e-3 || x >= sp[1] - 1e-3);
    expect(open(-26.45) && open(-25.55), "the doorway is open").toBe(true);
    expect(!open(-26.55) && !open(-25.45), "and walled right up to its width").toBe(true);
    expect(!open(-33.9) && !open(-18.1), "the wall runs to both ends").toBe(true);
  });

  test("cutaway hides roof and dome and drops the near walls", async () => {
    const pack = await built();
    for (const [id, shell] of pack.shells) {
      pack.setOpen(id, true);
      expect(!shell.roof.visible, id + " roof off").toBe(true);
      expect(
        shell.near.every((n) => !n.visible),
        id + " near walls down",
      ).toBe(true);
      expect(
        shell.low.every((n) => n.visible),
        id + " low twins up",
      ).toBe(true);
      expect(
        shell.far.every((n) => n.visible),
        id + " far walls stay",
      ).toBe(true);
      pack.setOpen(id, false);
      expect(shell.roof.visible && shell.near.every((n) => n.visible), id + " closed again").toBe(true);
      expect(
        shell.low.every((n) => !n.visible),
        id + " low twins hidden again",
      ).toBe(true);
    }
  });

  test("night swaps every sprite and the ground to its twin and lights lamps", async () => {
    const pack = await built();
    pack.setTimeOfDay(1260);
    let dayLeft = 0;
    for (const [s, path] of pack.swappable) {
      // is_instance_valid: a sprite still in the tree.
      if (s.parent !== null && s.texture !== null && pack.kit.exists(pack.asset(String(path)).replace(/\.png$/, "") + "_night.png")) {
        if (!s.texture.resourcePath.endsWith("_night.png")) {
          dayLeft += 1;
        }
      }
    }
    expect(dayLeft, "every sprite with a night twin shows it").toBe(0);
    for (const b of pack.baked) {
      expect(b.sprite.material?.night, "baked ground is at night").toBe(true);
    }
    expect(
      pack.lamps.length >= 6 && pack.lamps.every((l) => l.energy > 0.0),
      "lamps glow",
    ).toBe(true);
    pack.setTimeOfDay(720);
    for (const b of pack.baked) {
      expect(b.sprite.material?.night, "and back by day").toBe(false);
    }
  });

  test("the river shimmers in two frames", async () => {
    const pack = await built();
    const water = pack.baked.filter((b) => b.day.length === 2);
    expect(water.length > 0, "the river is baked in two frames").toBe(true);
    const before = water[0].sprite.texture;
    pack.process(PixelArtPack.SHIMMER_S + 0.01);
    expect(water[0].sprite.texture !== before, "and flips between them").toBe(true);
  });

  // A tram from the projection: its back and front halves in 1 m slices
  // (21 of each for the line's 20.5 m tram) that sort one by one with the
  // world and keep their metre as it runs along its track, and a leaf for
  // each half of each door on both sides.
  test("the tram is sliced and moves as one along its line", async () => {
    const { host, pack } = await pixelPack();
    const model = new SceneModel();
    const motion = new Motion();
    const at = (along: number, trail: number[]): Dict => ({
      rooms: [],
      in_transit: [],
      aboard: [],
      vehicles: [
        {
          id: "vehicle:boulevard:east:1",
          line: "line:boulevard",
          direction: "east",
          pos: { x: -1800 + along, z: 1900 },
          heading: 90,
          along,
          trail,
          status: "running",
          doors_open: false,
        },
      ],
    });
    host.applyChanges(model.apply(at(3000, [])), motion);
    expect(pack.vehicleNodes.size, "one tram").toBe(1);
    const tram = pack.vehicleNodes.get("vehicle:boulevard:east:1") as Node2D;
    const halves: Record<string, Node2D[]> = { Back: [], Front: [] };
    for (const c of tram.children as Node2D[]) {
      for (const half of Object.keys(halves)) {
        if (c.name.startsWith(half + "_")) {
          halves[half].push(c);
        }
      }
    }
    for (const half of Object.keys(halves)) {
      expect(halves[half].length, `21 1 m slices in the ${half} half`).toBe(21);
    }
    expect(pack.doorLeaves("vehicle:boulevard:east:1").length, "two leaves a door, three doors a side").toBe(12);
    expect(tram.ySortEnabled, "slices sort with the world one by one").toBe(true);
    for (let step = 0; step < 3; step++) {
      host.applyChanges(model.apply(at(3700 + 700 * step, [3000 + 700 * step, 3700 + 700 * step])), motion);
      host.tickFrame(0.5, motion);
      for (const half of Object.keys(halves)) {
        const slices = halves[half];
        for (let i = 0; i < slices.length; i++) {
          const d = slices[i].globalPosition().sub(slices[0].globalPosition());
          expect(d, `${half} slice ${i} keeps its metre`).toEqual(new Vec2(16, 8).mul(i));
        }
      }
    }
  });

  test("blocks fill their lots with houses shops and towers", async () => {
    const pack = await built();
    // Blocks are the sized block placements, each drawn on its lot.
    const blocks: Node2D[] = [];
    const lots: Rect2[] = [];
    for (const p of CityGeometry.placements(pack.manifest)) {
      if (String(p.kind).startsWith("block-")) {
        blocks.push(pack.placementNodes.get(p.id) as Node2D);
        lots.push(CityGeometry.lot(p));
      }
    }
    // 27: the house across the avenue where the boulevard tram runs out of
    // the district is gone.
    expect(blocks.length, "every block drawn").toBe(27);
    const kinds = new Set<string>();
    for (let k = 0; k < blocks.length; k++) {
      const r = lots[k].grow(0.01);
      expect(blocks[k].children.length > 0, `block ${k} has buildings`).toBe(true);
      for (const s of blocks[k].children as Sprite2D[]) {
        const ground = pack.groundOf(s);
        const path = s.texture?.resourcePath ?? "";
        expect(r.hasPoint(ground), `block ${k}: ${path} stands inside its rect`).toBe(true);
        kinds.add(fileOf(path).split("_")[0]);
      }
    }
    for (const want of ["house", "shop", "tower"]) {
      expect(kinds.has(want), "the city has " + want + "s").toBe(true);
    }
  });

  test("outdoor rooms are paved and the park has lawn and paths", async () => {
    const pack = await built();
    const plaza = CityGeometry.rectM(pack.roomRects.get("room:plaza")?.rect);
    const park = CityGeometry.rectM(pack.roomRects.get("room:park")?.rect);
    let paved = 0;
    let pathCells = 0;
    let lawn = 0;
    for (const [c, tile] of pack.cells) {
      const [x, z] = c.split(",").map(Number);
      const p = new Vec2(x + 0.5, z + 0.5);
      if (plaza.hasPoint(p)) {
        expect(tile.includes("paving"), "the square is paved: " + tile).toBe(true);
        paved += 1;
      } else if (park.hasPoint(p)) {
        if (tile.includes("path")) {
          pathCells += 1;
        } else if (tile.includes("grass")) {
          lawn += 1;
        }
      }
    }
    expect(paved, "every metre of the square").toBe(Math.trunc(plaza.w * plaza.h));
    expect(pathCells >= 10 && lawn > pathCells, "a lawn with paths from its doors").toBe(true);
  });

  test("streets have kerbs dashes crossings and the track", async () => {
    const pack = await built();
    const tiles = new Set<string>();
    for (const tile of pack.cells.values()) {
      tiles.add(baseOf(tile));
    }
    for (const want of [
      "street",
      "kerb_n",
      "kerb_s",
      "kerb_e",
      "kerb_w",
      "street_dash_x",
      "street_dash_z",
      "crossing_x",
      "crossing_z",
      "track_x_n",
      "track_x_s",
      "water_0",
      "quay_w",
      "quay_e",
    ]) {
      // The district's tracks run along cell edges (z 19 and 22 m), so
      // they are laid in halves either side (they were whole tiles).
      expect(tiles.has(want), "the ground has " + want).toBe(true);
    }
  });

  test("people walk in eight directions from the rendered sheets", async () => {
    const { pack } = await withPeople();
    const body = bodyOf(pack, "p:0");
    const frame = body.spriteFrames?.getFrameTexture("walk_0", 0) as AtlasTexture;
    expect(new Vec2(frame.region.w, frame.region.h), "32 x 40 frames").toEqual(new Vec2(32, 40));
    expect(body.spriteFrames?.getFrameCount("walk_0"), "six walking frames").toBe(6);
    for (const anim of ["sit_0", "idle_0", "typing_0"]) {
      expect(body.spriteFrames?.hasAnimation(anim), "has " + anim).toBe(true);
    }
    pack.setPose("p:0", "walking");
    // Facing is measured clockwise from north; rows go 0, 45, ... 315.
    const cases: [Vec2, number][] = [
      [new Vec2(0, -1), 0],
      [new Vec2(1, 0), 2],
      [new Vec2(1, 1), 3],
      [new Vec2(0, 1), 4],
      [new Vec2(-1, 1), 5],
      [new Vec2(-1, 0), 6],
      [new Vec2(-1, -1), 7],
    ];
    for (const [dir, row] of cases) {
      pack.place("p:0", new Vec2(0, 600), dir);
      expect(body.animation, `walking toward (${dir.x}, ${dir.y})`).toBe(`walk_${row}`);
      expect(!body.flipH, "directions are drawn, never mirrored").toBe(true);
    }
    expect(body.offset, "standing frames put the feet on the ground point").toEqual(new Vec2(0, -14));
  });

  test("seated people type while working and sit otherwise", async () => {
    const { pack } = await withPeople();
    const body = bodyOf(pack, "p:0");
    pack.place("p:0", new Vec2(0, 600), new Vec2(1, 0));
    pack.setPose("p:0", "sitting");
    pack.setPresence("p:0", "Working");
    expect(body.animation, "working at a seat types").toBe("typing_2");
    pack.setPresence("p:0", "Idle");
    expect(body.animation, "otherwise sits").toBe("sit_2");
    expect(body.offset, "seated frames put the seat on the ground point").toEqual(new Vec2(0, -12));
  });

  test("the ground is palette indices and night needs no second bake", async () => {
    const pack = await built();
    let bytes = 0;
    for (const b of pack.baked) {
      for (const tex of b.day) {
        const img = tex.image;
        // Image.FORMAT_R8: one byte a pixel.
        expect(img instanceof IndexImage && img.data instanceof Uint8Array && img.data.length === img.width * img.height, "one byte a pixel").toBe(true);
        bytes += img.data.length;
      }
    }
    expect(bytes < 32 * 1024 * 1024, `the ground fits in ${Math.trunc(bytes / 1048576)} MB`).toBe(true);
    const textures = pack.baked.map((b) => b.sprite.texture);
    const t0 = performance.now();
    pack.setTimeOfDay(1260);
    const nightfallMs = performance.now() - t0;
    // Godot's 50 ms times machine_factor(), as a plain generous budget.
    const stallBudget = 250;
    expect(nightfallMs < stallBudget, `nightfall does not stall: ${Math.round(nightfallMs)} ms (budget ${stallBudget} ms)`).toBe(true);
    expect(
      pack.baked.map((b) => b.sprite.texture),
      "night bakes nothing new",
    ).toEqual(textures);
    // An index decodes to the tile's own colour, by day and by night.
    const pal = palette();
    const names = Object.keys(pal).sort();
    const entry = pack.baked[0];
    const [c, tilePath] = [...entry.tiles][0];
    const [cx, cz] = c.split(",").map(Number);
    const at = pack.iso(cx + 0.5, cz + 0.5).sub(entry.origin).sub(entry.crop);
    const idx = (entry.day[0] as Texture2D).index(at.x, at.y);
    const tile = pack.tileImage(String(tilePath), false) as Picture;
    const want = pixelOf(tile, 16, 8);
    expect(idx > 0, "an opaque pixel").toBe(true);
    expect(rgbOf(pal[names[idx - 1]][0]), `index ${idx} is the tile's colour`).toEqual(want);
    const nightTile = pack.tileImage(String(tilePath), true) as Picture;
    const nw = pixelOf(nightTile, 16, 8);
    expect(rgbOf(pal[names[idx - 1]][1]), "and its night twin").toEqual(nw);
  });

  test("bookshelves are pre rendered and face the room", async () => {
    const style = styleJson("pixel_art");
    const entry: Dict = style.props.bookshelf;
    expect("facings" in entry, "a sprite per facing").toBe(true);
    for (const f of ["0", "90", "180", "270"]) {
      expect(String(entry.facings[f]).startsWith("assets/scenery/"), `facing ${f} is from the kit`).toBe(true);
      expect(existsSync(join(DIR, entry.facings[f])), f).toBe(true);
    }
    const pack = await built();
    const drawn: string[] = [];
    for (const [s, path] of pack.swappable) {
      if (s.parent !== null && String(path).includes("bookshelf")) {
        drawn.push(String(path));
      }
    }
    expect(drawn.includes(entry.facings["270"]), `the reading room's shelves face west: ${JSON.stringify(drawn)}`).toBe(true);
    expect(drawn.includes(entry.facings["90"]), `the commons' shelf faces east: ${JSON.stringify(drawn)}`).toBe(true);
  });

  // A fence runs along the edge of the walkable ground, so each railing
  // slice and post stands off it on the side no room covers, on the pixel
  // lattice where its ground point is exact.
  test("railings stand just off the floor they edge", async () => {
    const pack = await built();
    let rails = 0;
    for (const s of world(pack).findChildren(Sprite2D)) {
      if (!String(s.texture?.resourcePath ?? "").includes("railing")) {
        continue;
      }
      rails += 1;
      const g = pack.groundOf(s);
      expect(!town(pack).onAFloor(g), `a railing at (${g.x}, ${g.y}) stands off every floor`).toBe(true);
      expect(g, "on the lattice").toEqual(new Vec2(snappedf(g.x, 0.125), snappedf(g.y, 0.125)));
    }
    expect(rails > 100, `the district is fenced: ${rails}`).toBe(true);
  });

  // Props whose footprint turns (tram shelters, flowerbeds) are drawn from
  // the sprite rendered at their facing, so a shelter opens toward its
  // stand whichever way it is placed. (A shelter's bench is a perch: its
  // node holds its body, first, and a seat stone per sit anchor.)
  test("shelters and beds are drawn at their facing", async () => {
    const pack = await built();
    let seen = 0;
    for (const p of CityGeometry.placements(pack.manifest)) {
      if (!["tram-shelter", "flowerbed"].includes(String(p.kind))) {
        continue;
      }
      seen += 1;
      const drawn = pack.placementNodes.get(p.id) as Node2D;
      const node = (drawn instanceof Sprite2D ? drawn : drawn.children[0]) as Sprite2D;
      let f = posmod(roundi(Number(p.facing) / 90.0) * 90, 360);
      if (p.kind === "flowerbed") {
        f = f % 180;
      }
      const path = node.texture?.resourcePath ?? "";
      expect(path.endsWith(`_${f}.png`), `${p.id} at ${f}: ${path}`).toBe(true);
    }
    expect(seen >= 8, `the district's shelters and beds: ${seen}`).toBe(true);
  });

  // Every block's lot is walled along the inside of its edges, with one
  // closed gate in the side facing its nearest street, and its buildings
  // stand inside the wall.
  test("every block is walled with a gate toward its street", async () => {
    const pack = await built();
    let seen = 0;
    for (const p of CityGeometry.placements(pack.manifest)) {
      if (!String(p.kind).startsWith("block-")) {
        continue;
      }
      seen += 1;
      const lot = CityGeometry.lot(p);
      const street = CityGeometry.nearestStreet(pack.manifest, lot.center());
      const gates: Vec2[] = [];
      let walls = 0;
      for (const s of (pack.placementNodes.get(p.id) as Node2D).children as Sprite2D[]) {
        const path = s.texture?.resourcePath ?? "";
        const g = pack.groundOf(s);
        if (path.includes("garden_gate")) {
          gates.push(g);
        } else if (path.includes("garden_wall")) {
          walls += 1;
          expect(lot.hasPoint(g) && !lot.grow(-0.25).hasPoint(g), `${p.id}: a wall slice runs along the lot's edge at (${g.x}, ${g.y})`).toBe(true);
        } else {
          expect(lot.grow(-0.2).hasPoint(g), `${p.id}: ${fileOf(path)} stands inside the wall`).toBe(true);
        }
      }
      expect(gates.length, `${p.id} has one gate: ${JSON.stringify(gates)} in ${JSON.stringify(lot)}`).toBe(1);
      expect(walls, `${p.id} is walled all round but its gate`).toBe(Math.trunc(2 * (lot.w + lot.h)) - 2);
      if (gates.length === 1) {
        const side = KitTown.sideToward(lot, street);
        const edge = [lot.y, lot.endY, lot.x, lot.endX][side];
        const across = side < 2 ? gates[0].y : gates[0].x;
        expect(Math.abs(across - edge) < 0.2, `${p.id}: the gate is in the side facing its street`).toBe(true);
      }
    }
    expect(seen >= 20, `the district's blocks: ${seen}`).toBe(true);
  });

  // A seat is drawn from the sprite rendered at its own facing where the kit
  // has one (the square's ring of benches, 36 degrees apart), else the
  // nearest eighth.
  test("seats are drawn at their own facing", async () => {
    const pack = await built();
    let checked = 0;
    for (const d of pack.manifest.city.districts) {
      for (const f of d.facilities) {
        for (const r of f.rooms) {
          for (const s of r.seats ?? []) {
            const node = pack.placementNodes.get(String(s.id)) as Sprite2D;
            const facing = posmod(roundi(Number(s.facing ?? 0)), 360);
            const want = s.kind === "bench" ? facing : posmod(roundi(facing / 45.0) * 45, 360);
            // The sprite the style maps to the kind at that facing: a
            // workstation reuses the desk's until its own art.
            const sprite = String(pack.style.seats[s.kind].facings[String(want)]);
            expect(sprite.endsWith(`_${want}.png`), `${s.id}: its ${want} sprite is a ${want} one: ${sprite}`).toBe(true);
            const path = node.texture?.resourcePath ?? "";
            expect(path.endsWith(sprite), `${s.id} at ${facing}: ${path}`).toBe(true);
            checked += 1;
          }
        }
      }
    }
    expect(checked >= 40, `the district's seats: ${checked}`).toBe(true);
  });
});

// ---- The kit's pictures ----
//
// These follow no Godot test: they hold the drawing choices this client
// makes on its own (pixel_kit.ts and png.ts), where Godot leaves the
// pictures to its importer.

/** A picture's RGB at (x, y). */
function pixelOf(p: Picture, x: number, y: number): [number, number, number] {
  const s = (y * p.width + x) * 4;
  return [p.data[s], p.data[s + 1], p.data[s + 2]];
}

/** Every PNG under `dir`, as paths relative to it. */
function pngsUnder(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix === "" ? e.name : `${prefix}/${e.name}`;
    if (e.isDirectory()) {
      out.push(...pngsUnder(dir, rel));
    } else if (e.name.endsWith(".png")) {
      out.push(rel);
    }
  }
  return out.sort();
}

function readPicture(path: string): Picture {
  return decodePng(new Uint8Array(readFileSync(path)));
}

/** A PNG's header and its IDAT chunks joined: what a decoder inflates. */
function chunksOf(file: Buffer): { width: number; height: number; depth: number; colour: number; interlace: number; plte: Buffer | null; trns: Buffer | null; idat: Buffer } {
  let at = 8;
  let header = { width: 0, height: 0, depth: 0, colour: 0, interlace: 0 };
  let plte: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (at < file.length) {
    const length = file.readUInt32BE(at);
    const type = file.toString("latin1", at + 4, at + 8);
    const body = file.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], colour: body[9], interlace: body[12] };
    } else if (type === "PLTE") {
      plte = body;
    } else if (type === "tRNS") {
      trns = body;
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }
    at += 12 + length;
  }
  return { ...header, plte, trns, idat: Buffer.concat(idat) };
}

/** A straightforward PNG decoder on Node's own zlib (8-bit, not interlaced), to RGBA. */
function referencePng(file: Buffer): Picture {
  const png = chunksOf(file);
  const n = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[png.colour];
  if (png.depth !== 8 || png.interlace !== 0 || n === undefined) {
    throw new Error("only 8-bit, non-interlaced pictures are read");
  }
  const { width, height } = png;
  const raw = inflateSync(png.idat);
  const stride = width * n;
  const rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const left = x >= n ? rows[y * stride + x - n] : 0;
      const up = y > 0 ? rows[(y - 1) * stride + x] : 0;
      const corner = x >= n && y > 0 ? rows[(y - 1) * stride + x - n] : 0;
      let predicted = 0;
      if (filter === 1) {
        predicted = left;
      } else if (filter === 2) {
        predicted = up;
      } else if (filter === 3) {
        predicted = Math.floor((left + up) / 2);
      } else if (filter === 4) {
        const p = left + up - corner;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - corner);
        predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
      }
      rows[y * stride + x] = (raw[y * (stride + 1) + 1 + x] + predicted) % 256;
    }
  }
  const data = new Uint8Array(width * height * 4);
  for (let k = 0; k < width * height; k++) {
    const s = k * n;
    let rgba: number[];
    if (png.colour === 3) {
      const i = rows[s];
      const pal = png.plte as Buffer;
      rgba = [pal[i * 3], pal[i * 3 + 1], pal[i * 3 + 2], png.trns !== null && i < png.trns.length ? png.trns[i] : 255];
    } else if (n === 1) {
      rgba = [rows[s], rows[s], rows[s], 255];
    } else if (n === 2) {
      rgba = [rows[s], rows[s], rows[s], rows[s + 1]];
    } else if (n === 3) {
      rgba = [rows[s], rows[s + 1], rows[s + 2], 255];
    } else {
      rgba = [rows[s], rows[s + 1], rows[s + 2], rows[s + 3]];
    }
    data.set(rgba, k * 4);
  }
  return { width, height, data };
}

describe("pixel kit pictures", () => {
  test("every picture is opaque or clear in the palette's colours and its night twin is it through the night colours", () => {
    const pal = palette();
    const names = Object.keys(pal).sort();
    expect(names.length, "a 32-colour palette").toBe(32);
    // Day colour (0xRRGGBB) -> its night colour.
    const night = new Map<number, [number, number, number]>();
    for (const name of names) {
      const [r, g, b] = rgbOf(pal[name][0]);
      night.set((r << 16) | (g << 8) | b, rgbOf(pal[name][1]));
    }
    const files = pixelFiles(styleJson("pixel_art")).filter((p) => p.endsWith(".png"));
    expect(files.length > 0, "the pack loads pictures").toBe(true);
    let twins = 0;
    let without = 0;
    for (const path of files) {
      const file = join(DIR, path);
      expect(existsSync(file), `${path} is on disk`).toBe(true);
      const day = readPicture(file);
      let partial = 0;
      let offPalette = 0;
      for (let i = 0; i < day.width * day.height; i++) {
        const s = i * 4;
        const a = day.data[s + 3];
        if (a !== 0 && a !== 255) {
          partial += 1;
        } else if (a === 255 && !night.has((day.data[s] << 16) | (day.data[s + 1] << 8) | day.data[s + 2])) {
          offPalette += 1;
        }
      }
      expect(partial, `${path}: every pixel fully opaque or fully clear`).toBe(0);
      expect(offPalette, `${path}: drawn only in the palette's colours`).toBe(0);
      const twinPath = path.replace(/\.png$/, "") + "_night.png";
      if (!hasNightTwin(path)) {
        expect(existsSync(join(DIR, twinPath)), `${path} has no night twin on disk`).toBe(false);
        without += 1;
        continue;
      }
      twins += 1;
      expect(existsSync(join(DIR, twinPath)), `${twinPath} is on disk`).toBe(true);
      const twin = readPicture(join(DIR, twinPath));
      expect([twin.width, twin.height], `${twinPath} is its day picture's size`).toEqual([day.width, day.height]);
      let differ = 0;
      for (let i = 0; i < day.width * day.height; i++) {
        const s = i * 4;
        const a = day.data[s + 3];
        if (twin.data[s + 3] !== a) {
          differ += 1;
          continue;
        }
        if (a === 0) {
          continue;
        }
        const want = night.get((day.data[s] << 16) | (day.data[s + 1] << 8) | day.data[s + 2]);
        if (want === undefined || twin.data[s] !== want[0] || twin.data[s + 1] !== want[1] || twin.data[s + 2] !== want[2]) {
          differ += 1;
        }
      }
      expect(differ, `${twinPath}: its day picture through the night colours, pixel for pixel`).toBe(0);
    }
    expect(twins > 0 && without > 0, `pictures with night twins (${twins}) and without (${without})`).toBe(true);
  });

  test("the decoder gives the same pixels as nodes own zlib for every picture in the kit", () => {
    const root = join(DIR, "assets");
    const all = pngsUnder(root);
    expect(all.length > 0, "the kit has pictures").toBe(true);
    for (const rel of all) {
      const file = readFileSync(join(root, rel));
      const png = chunksOf(file);
      const n = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[png.colour] ?? 0;
      const expected = (png.width * n + 1) * png.height;
      const ours = inflate(new Uint8Array(png.idat), expected);
      const node = new Uint8Array(inflateSync(png.idat));
      expect(Buffer.from(ours).equals(Buffer.from(node)), `${rel}: inflate gives zlib's bytes`).toBe(true);
      const got = decodePng(new Uint8Array(file));
      const want = referencePng(file);
      expect([got.width, got.height], `${rel}: its size`).toEqual([want.width, want.height]);
      expect(Buffer.from(got.data).equals(Buffer.from(want.data)), `${rel}: its pixels`).toBe(true);
    }
  });
});
