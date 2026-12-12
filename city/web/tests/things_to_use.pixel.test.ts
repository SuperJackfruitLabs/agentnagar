// @vitest-environment happy-dom
// Follows city/godot/tests/test_things_to_use.gd: its pixel-art tests.
//
// Pixel art draws the noticeboard, plaque, kiosk, steps, low wall,
// fountain and meadow from its kit; a perch has a seat stone at each sit
// anchor and its sitters are drawn on them; the fountain's two halves sort
// either side of its sitters; a meadow is planted inside its lot as clumps
// carrying their three rustle frames; and an occupant's name tag draws
// above every world sprite, hidden while the building it is in is closed
// or keeps its roof; and a display's chip or compact label stands on a
// plate over its face, above the world, hidden in a closed building, and
// in focus says at most two lines. Godot asks a label's font resource; here
// the label's CSS face is the style's display face (UiTheme), and without a
// page that draws, its text is measured by surfaces.ts's rule of thumb.

import { Interact } from "../src/core/interact";
import { expect, test } from "vitest";
import * as CityGeometry from "../src/core/city_geometry";
import type { Dict } from "../src/core/gd";
import { Vec2, Xform2, degToRad, posmod, roundi } from "../src/core/gd";
import type { NavQuery } from "../src/core/nav_query";
import type { Main } from "../src/main";
import type { AnimatedSprite2D } from "../src/styles/pixel_art/canvas";
import { Node2D, Sprite2D } from "../src/styles/pixel_art/canvas";
import type { Label2D, Polygon2D } from "../src/styles/pixel_art/canvas";
import { LABEL_MAX_PX, PixelArtPack } from "../src/styles/pixel_art/pack";
import * as Surfaces from "../src/styles/surfaces";
import { UiTheme } from "../src/core/ui/ui_theme";
import { point } from "../src/core/motion";
import { StylePack } from "../src/styles/style_pack";
import { bootedPixelMain, bootedStyle } from "./suite";

const PIXEL = "pixel_art";
const DISPLAYS = ["placement:square-noticeboard", "placement:guild-hall-plaque", "placement:library-kiosk"];
const PERCHES = ["placement:library-steps", "placement:park-wall-1", "placement:park-wall-2", "placement:square-fountain"];
// The tram shelters, whose benches are perches too (spec section 1,
// criterion 2): one on each platform.
const SHELTERS = [
  "placement:shelter-square-north-1",
  "placement:shelter-square-north-2",
  "placement:shelter-square-south-1",
  "placement:shelter-avenue-north-1",
  "placement:shelter-avenue-south-1",
];
const MEADOWS = ["placement:park-meadow-1", "placement:park-meadow-2", "placement:park-meadow-3"];
const NEW_KINDS = ["noticeboard", "plaque", "kiosk", "steps", "low-wall", "fountain-rim", "meadow"];

async function booted(): Promise<{ main: Main; pack: PixelArtPack }> {
  const main = await bootedPixelMain(["--crowd=0", "--as=none", "--style=" + PIXEL]);
  return { main, pack: main.host.pack as PixelArtPack };
}

function placementOf(main: Main, id: string): CityGeometry.Placement {
  const found = CityGeometry.placements(main.manifest).find((p) => p.id === id);
  if (found === undefined) {
    throw new Error("no placement " + id);
  }
  return found;
}

/** Anchor `a` of placement `p` in the world: its place (metres) and its facing (degrees). */
function anchorAt(p: CityGeometry.Placement, a: Dict): { at: Vec2; facing: number } {
  const turn = new Xform2(degToRad(p.facing), p.pos);
  return { at: turn.apply(new Vec2(a.at.x / 100, a.at.z / 100)), facing: p.facing + Number(a.facing ?? 0) };
}

/** The kit sprite a pixel node draws (its path under the pack's assets). */
function kitPath(node: Node2D): string {
  if (!(node instanceof Sprite2D) || node.texture === null) {
    return "";
  }
  return node.texture.resourcePath.replace(/^assets\//, "").replace("_night.png", ".png");
}

/** A Vector2 as Godot prints one. */
function shown(v: Vec2): string {
  return `(${v.x}, ${v.y})`;
}

function viewOf(id: string, name: string, posCm: Vec2, facing: number, extra: Dict = {}): Dict {
  return {
    id,
    kind: { type: "Human", tier: "Registered" },
    display_name: name,
    appearance: { palette: "1", hair: "1" },
    seat: null,
    presence: { headline: "Present" },
    pos: { x: posCm.x, z: posCm.y },
    facing,
    ...extra,
  };
}

function tagOf(pack: PixelArtPack, who: string): Node2D {
  const tag = pack.tags.get(who);
  expect(tag, `pixel art: ${who}'s name tag exists`).toBeDefined();
  return tag as Node2D;
}

test("pixel art draws the new kinds from its kit", async () => {
  const { pack } = await booted();
  expect(pack.placeholders, "pixel art: no sprite falls back to the magenta placeholder").toBe(0);
  for (const kind of NEW_KINDS) {
    const skin = pack.resolve("props", kind);
    expect("ground" in skin, `pixel art: ${kind} is drawn from the kit, not painted`).toBe(false);
    expect(JSON.stringify(skin).includes("placeholders/"), `pixel art: ${kind} is no placeholder`).toBe(false);
  }
  for (const id of [...DISPLAYS, ...PERCHES, ...MEADOWS]) {
    const node = pack.placementNodes.get(id);
    expect(node instanceof Node2D && pack.canvas.isAncestorOf(node), `pixel art: ${id} is drawn`).toBe(true);
    if (!(node instanceof Node2D)) {
      continue;
    }
    for (const sprite of [...node.findChildren(Sprite2D), ...(node instanceof Sprite2D ? [node] : [])]) {
      const path = kitPath(sprite);
      expect(path in pack.kitSprites, `pixel art: ${id}'s ${path} is a kit sprite`).toBe(true);
      expect("band_shapes" in (pack.kitSprites[path] ?? {}), `pixel art: ${id}'s ${path} declares its band`).toBe(true);
    }
  }
});

// A surface's plate and an occupant's name tag y-sort with the world
// (LABEL_Z), so a wall, a roof or a lamp in front of one in the sort never
// draws over it and clips its "Sample" or its name.
test("a pixel chip or label sorts above every world sprite", async () => {
  const { pack } = await booted();
  const who = "o:labelled";
  const view = viewOf(who, "Labelled", new Vec2(0, 0), 0);
  pack.spawn(view, "standing");
  pack.updateView(view);
  pack.place(who, new Vec2(), new Vec2());
  let highest = 0;
  for (const n of (pack.world as Node2D).findChildren(Sprite2D)) {
    highest = Math.max(highest, n.zIndex);
  }
  expect(pack.surfaces.size > 0, "pixel art: at least one surface to check").toBe(true);
  for (const [id, s] of pack.surfaces) {
    const root = s.node as Node2D;
    expect(root.zIndex > highest, `pixel art: ${id}'s plate sorts above every world sprite (${root.zIndex} > ${highest})`).toBe(true);
  }
  expect(pack.tags.has(who), "pixel art: the occupant's name tag exists").toBe(true);
  const z = tagOf(pack, who).zIndex;
  expect(z > highest, `pixel art: an occupant's name tag sorts above every world sprite (${z} > ${highest})`).toBe(true);
  pack.despawn(who);
});

// A surface inside a closed building is hidden, not merely sorted behind
// its roof: LABEL_Z draws it above the world, so the y-sort can no longer
// hide it the way it hides the room itself.
test("a pixel surface inside a closed building is hidden until it opens", async () => {
  const { pack } = await booted();
  const id = "placement:reading-shelf-1";
  expect(pack.surfaces.has(id), "pixel art: the reading room's shelf is a surface").toBe(true);
  expect(pack.isOpen("facility:library"), "pixel art: the library starts closed").toBe(false);
  const node = (): Node2D => pack.surfaces.get(id)?.node as Node2D;
  expect(node().visible, "pixel art: its chip is hidden while the library is closed").toBe(false);
  pack.setOpen("facility:library", true);
  expect(node().visible, "pixel art: its chip shows once the library opens").toBe(true);
  pack.setOpen("facility:library", false);
  expect(node().visible, "pixel art: hidden again once it closes").toBe(false);
});

// An occupant's name tag inside a closed building is hidden the same way
// as a surface, and refreshed (not scanned every frame) as applyOpen
// toggles the building it stands in.
test("a pixel name tag inside a closed building is hidden until it opens", async () => {
  const { pack } = await booted();
  pack.showNames(true);
  const who = "o:reader";
  const view = viewOf(who, "Reader", new Vec2(2300, -800), 90);
  pack.spawn(view, "sitting");
  pack.updateView(view);
  pack.place(who, new Vec2(2300, -800), new Vec2());
  expect(pack.isOpen("facility:library"), "pixel art: the library starts closed").toBe(false);
  expect(tagOf(pack, who).visible, "pixel art: the reader's name tag is hidden while the library is closed").toBe(false);
  pack.setOpen("facility:library", true);
  expect(tagOf(pack, who).visible, "pixel art: it shows once the library opens").toBe(true);
  pack.setOpen("facility:library", false);
  expect(tagOf(pack, who).visible, "pixel art: hidden again once it closes").toBe(false);
  pack.despawn(who);
});

// A kept roof (roofs on) covers an open building as a closed one's does:
// the chips and name tags inside stay hidden under it, and show when the
// roof lifts, whichever of the two changes last.
test("a pixel chip and name tag inside stay hidden under a kept roof", async () => {
  const { pack } = await booted();
  pack.showNames(true);
  const who = "o:reader";
  const view = viewOf(who, "Reader", new Vec2(2300, -800), 90);
  pack.spawn(view, "sitting");
  pack.updateView(view);
  pack.place(who, new Vec2(2300, -800), new Vec2());
  pack.setKeepRoofs(true);
  pack.setOpen("facility:library", true);
  expect(pack.shellState("facility:library").roof, "pixel art: open with roofs on, the library keeps its roof").toBe(true);
  const shelf = (): Node2D => pack.surfaces.get("placement:reading-shelf-1")?.node as Node2D;
  expect(shelf().visible, "pixel art: the shelf's chip stays hidden under the kept roof").toBe(false);
  expect(tagOf(pack, who).visible, "pixel art: the reader's name tag stays hidden under the kept roof").toBe(false);
  pack.setKeepRoofs(false);
  expect(shelf().visible, "pixel art: the roof lifts: the chip shows").toBe(true);
  expect(tagOf(pack, who).visible, "pixel art: the roof lifts: the name tag shows").toBe(true);
  pack.setKeepRoofs(true);
  expect(!shelf().visible && !tagOf(pack, who).visible, "pixel art: roofs on again: both hidden").toBe(true);
  pack.despawn(who);
});

// pick() (a click or a tap) does not reach an occupant behind a closed
// wall, the same as it never could reach one hidden inside the shell
// before LABEL_Z; open, the same screen position reaches them. Godot reads
// the screen position through the viewport's canvas transform; here it is
// the pack's own (the inverse of screenToCanvas).
test("pick ignores an occupant inside a closed building", async () => {
  const { pack } = await booted();
  const who = "o:reader";
  const view = viewOf(who, "Reader", new Vec2(2300, -800), 90);
  pack.spawn(view, "sitting");
  pack.updateView(view);
  pack.place(who, new Vec2(2300, -800), new Vec2());
  const p = (pack.nodes.get(who) as Node2D).globalPosition().add(new Vec2(0, -16));
  const camera = pack.camera?.position ?? new Vec2();
  const screenPos = p.sub(camera).mul(pack.screenScale()).add(pack.viewSize.div(2));
  expect(pack.screenToCanvas(screenPos).distanceTo(p), "the screen position is the occupant's on the canvas").toBeLessThan(1e-6);
  expect(pack.isOpen("facility:library"), "pixel art: the library starts closed").toBe(false);
  expect(pack.pick(screenPos), "pixel art: a closed wall blocks the pick").toBe("");
  pack.setOpen("facility:library", true);
  expect(pack.pick(screenPos), "pixel art: open, the same screen position reaches them").toBe(who);
  pack.despawn(who);
});

// An outdoor name tag is unaffected by any building's state: it shows
// before anything opens, with every building open, and with every
// building closed again.
test("an outdoor pixel chip and name tag stay visible regardless of any buildings state", async () => {
  const { pack } = await booted();
  pack.showNames(true);
  const who = "o:outdoor";
  const view = viewOf(who, "Outdoor", new Vec2(-1100, 1000), 0);
  pack.spawn(view, "standing");
  pack.updateView(view);
  pack.place(who, new Vec2(-1100, 1000), new Vec2());
  const chip = (): Node2D => pack.surfaces.get("placement:square-noticeboard")?.node as Node2D;
  expect(chip().visible, "pixel art: an outdoor chip shows before anything opens").toBe(true);
  expect(tagOf(pack, who).visible, "pixel art: an outdoor name tag shows before anything opens").toBe(true);
  for (const id of pack.shells.keys()) {
    pack.setOpen(id, true);
  }
  expect(chip().visible, "pixel art: still visible with every building open").toBe(true);
  expect(tagOf(pack, who).visible, "pixel art: still visible with every building open").toBe(true);
  for (const id of pack.shells.keys()) {
    pack.setOpen(id, false);
  }
  expect(chip().visible, "pixel art: still visible with every building closed").toBe(true);
  expect(tagOf(pack, who).visible, "pixel art: still visible with every building closed").toBe(true);
  pack.despawn(who);
});

// A pixel perch has a seat stone at each sit anchor, turned its sitter's
// way, and its sitter is drawn on it: the core keeps a sitter at the
// middle of the anchor's 25 cm cell, up to 15 cm off; sitting after its
// last move, placed again while it sits, and standing up where the core
// has it.
test("a pixel perch sitter is drawn on its seat stone", async () => {
  const { main, pack } = await booted();
  const nav = main.nav as NavQuery;
  for (const id of [...PERCHES, ...SHELTERS]) {
    const p = placementOf(main, id);
    const node = pack.placementNodes.get(id) as Node2D;
    const anchors: Dict[] = StylePack.kinds()[p.kind].anchors;
    const stones = (node.children as Node2D[]).filter((c) => kitPath(c).startsWith("scenery/perch_seat_"));
    const sits = anchors.filter((a) => a.type === "sit");
    expect(sits.length > 0, `pixel art: ${id} has sit anchors`).toBe(true);
    expect(stones.length, `pixel art: ${id} has a seat stone per sit anchor`).toBe(sits.length);
    let k = 0;
    for (let index = 0; index < anchors.length; index++) {
      if (anchors[index].type !== "sit") {
        continue;
      }
      const want = anchorAt(p, anchors[index]);
      const stone = stones[k];
      k += 1;
      const at = pack.groundOf(stone);
      expect(at.distanceTo(want.at), `pixel art: ${id}'s stone ${index} is at its anchor (${at.distanceTo(want.at).toFixed(3)} m off; a pixel's rounding)`).toBeLessThan(0.05);
      const turned = posmod(roundi(want.facing / 45.0) * 45, 360);
      expect(kitPath(stone), `pixel art: ${id}'s stone ${index} faces its sitter's way`).toBe(`scenery/perch_seat_${turned}.png`);
      const core = nav.centre(nav.cellOf(want.at.mul(100.0)));
      const who = "o:sitter";
      const view = viewOf(who, "Sitter", core, posmod(Math.trunc(want.facing), 360), { using: null });
      pack.spawn(view, "standing");
      pack.place(who, core, new Vec2());
      view.using = { target: id, capability: "sit", anchor: index };
      pack.updateView(view);
      pack.setPose(who, "sitting");
      const body = pack.nodes.get(who) as Node2D;
      const seat = pack.groundOf(stone);
      expect(
        pack.groundOf(body).distanceTo(seat),
        `pixel art: ${id}'s sitter ${index} is drawn on its stone (${pack.groundOf(body).distanceTo(seat).toFixed(3)} m off; the core's place is ${core.div(100.0).distanceTo(seat).toFixed(3)} m off)`,
      ).toBeLessThan(0.03);
      expect(posmod(roundi(Number(body.getMeta("facing")) / 45.0) * 45, 360), `pixel art: ${id}'s sitter ${index} faces as its stone`).toBe(turned);
      expect((body.getNode("Body") as AnimatedSprite2D).animation, `pixel art: ${id}'s sitter ${index} sits, facing its way`).toBe(`sit_${Math.trunc(turned / 45)}`);
      pack.place(who, core, new Vec2());
      expect(pack.groundOf(body).distanceTo(seat), `pixel art: ${id}'s sitter ${index} stays on its stone as it is placed again`).toBeLessThan(0.03);
      view.using = null;
      pack.updateView(view);
      expect(pack.groundOf(body).distanceTo(core.div(100.0)), `pixel art: ${id}'s sitter ${index} stands up where the core has it`).toBeLessThan(0.05);
      pack.despawn(who);
    }
  }
});

// The fountain is drawn in two halves sorted apart: the back of its basin
// behind every far-side sitter, so they sit in front of it, and the front
// (with the pedestal) at its middle, behind its near-side sitters, who sit
// on its rim facing out, in front of it, and before its far-side ones.
test("a pixel fountain sorts its back half behind its far sitters", async () => {
  const { main, pack } = await booted();
  const id = "placement:square-fountain";
  const node = pack.placementNodes.get(id) as Node2D;
  const halves = new Map<string, Sprite2D>();
  for (const c of node.children) {
    if (c instanceof Sprite2D && kitPath(c).startsWith("scenery/fountain_")) {
      halves.set(kitPath(c), c);
    }
  }
  expect(halves.size, "pixel art: the fountain is two sprites").toBe(2);
  const back = halves.get("scenery/fountain_back.png");
  const front = halves.get("scenery/fountain_front.png");
  if (back === undefined || front === undefined) {
    return;
  }
  const p = placementOf(main, id);
  const anchors: Dict[] = StylePack.kinds()[p.kind].anchors;
  for (let index = 0; index < anchors.length; index++) {
    const want = anchorAt(p, anchors[index]);
    const who = "o:sitter";
    const view = viewOf(who, "Sitter", want.at.mul(100.0), 0, { using: { target: id, capability: "sit", anchor: index } });
    pack.spawn(view, "sitting");
    pack.updateView(view);
    pack.place(who, want.at.mul(100.0), new Vec2());
    const key = (pack.nodes.get(who) as Node2D).globalPosition().y;
    const depth = want.at.sub(p.pos).x + want.at.sub(p.pos).y;
    if (depth < -0.01) {
      expect(key > back.globalPosition().y, `pixel art: far-side sitter ${index} sorts ahead of the back half (${key.toFixed(0)}, ${back.globalPosition().y.toFixed(0)})`).toBe(true);
      expect(key < front.globalPosition().y, `pixel art: far-side sitter ${index} sorts behind the front half`).toBe(true);
    } else {
      // depth <= 0.01: the front half's own anchors (near-side, or on its
      // edge at depth 0, such as anchors 1 and 5) share its origin's
      // x + z; FRONT_HALF_SORT_NUDGE_PX breaks that tie so the sitter sorts
      // after the front half every time.
      expect(key > front.globalPosition().y, `pixel art: front-half sitter ${index} sorts ahead of the front half (${key.toFixed(4)}, ${front.globalPosition().y.toFixed(4)})`).toBe(true);
    }
    pack.despawn(who);
  }
});

// A pixel meadow is planted clump by clump inside its lot, each clump
// wholly inside it however it rustles (its farthest frame's reach in the
// band), each carrying its three rustle frames, all kit sprites.
test("a pixel meadow is planted inside its lot with rustle frames", async () => {
  const { main, pack } = await booted();
  for (const id of MEADOWS) {
    const p = placementOf(main, id);
    const lot = CityGeometry.lot(p);
    const node = pack.placementNodes.get(id) as Node2D;
    const clumps = node.children;
    // The same bound the meadow plants by: the reach-inset lot's grid of
    // nx * nz cells, not area / spacing^2, which is looser (the lot is
    // rarely a whole number of steps across).
    const spec: Dict = pack.resolve("props", String(p.kind)).meadow ?? {};
    let plantReach = 0.0;
    for (const variant of [...(spec.grass ?? []), ...(spec.flowers ?? [])] as unknown[][]) {
      for (const path of variant) {
        plantReach = Math.max(plantReach, pack.clumpReach(String(path)));
      }
    }
    const inset = lot.grow(-plantReach);
    const spacing = Number(spec.spacing ?? 0.25);
    const nx = Math.max(1, Math.floor(inset.w / spacing));
    const nz = Math.max(1, Math.floor(inset.h / spacing));
    expect(clumps.length >= nx * nz, `pixel art: ${id} is planted (${clumps.length} clumps)`).toBe(true);
    for (const c of clumps) {
      const ok = c instanceof Sprite2D && c.hasMeta("rustle");
      expect(ok, `pixel art: ${id}'s clumps are sprites with their rustle`).toBe(true);
      if (!(c instanceof Sprite2D) || !ok) {
        continue;
      }
      const frames: unknown[] = c.getMeta("rustle");
      expect(frames.length, "pixel art: three rustle frames").toBe(3);
      expect("assets/" + kitPath(c), "pixel art: a clump rests on its first frame").toBe(String(frames[0]));
      const at = pack.groundOf(c);
      for (const f of frames) {
        const reach = pack.clumpReach(String(f));
        expect(reach > 0.1, `pixel art: ${f} declares its reach`).toBe(true);
        expect(lot.grow(-reach + 1e-4).hasPoint(at), `pixel art: ${id}'s clump at ${shown(at)} stands wholly inside its lot as ${f}`).toBe(true);
      }
    }
  }
});

/** Placement `id`'s stand anchor in the world, ground cm. */
function standOf(main: Main, id: string): Vec2 {
  const p = main.manifest.city.districts.flatMap((d: Dict) => d.placements).find((q: Dict) => q.id === id);
  const kind: Dict = StylePack.kinds()[String(p.kind)];
  const a = (kind.anchors as Dict[]).find((x) => x.type === "stand") as Dict;
  return Interact.worldPoint(point(p.at), Math.trunc(Number(p.facing ?? 0)), point(a.at));
}

function drawnLines(pack: PixelArtPack, id: string): string[] {
  return ((pack.surfaces.get(id)?.node as Node2D).getNode("Text") as Label2D).text.split("\n");
}

/**
 * The compact label of surface `id`: at most two lines, each on one row
 * within the label's width at a whole-number scale of the pixel font's
 * grid, "Sample" first for sample content, on a plate that holds it,
 * centred over the drawn face and standing over its top.
 */
function assertCompact(pack: PixelArtPack, id: string, ui: Dict): void {
  const s = pack.surfaces.get(id) as Dict;
  const root = s.node as Node2D;
  const label = root.getNode("Text") as Label2D;
  const lines = label.text.split("\n");
  expect(lines.length <= 2, `pixel art: ${id}'s label is two lines at most (${label.text})`).toBe(true);
  if (s.panel?.sample === true) {
    expect(lines[0], `pixel art: ${id}'s label says Sample first`).toBe("Sample");
  }
  expect(label.font, `pixel art: ${id}'s label is in the pixel font`).toBe(UiTheme.fromStyle(pack.style).displayFont);
  expect(label.fontSize % Math.trunc(Number(ui.pixel_base)), `pixel art: ${id}'s label is a whole-number scale of its grid`).toBe(0);
  for (const line of lines) {
    const w = PixelArtPack.widest(label, [line], label.fontSize);
    expect(w <= LABEL_MAX_PX, `pixel art: ${id}'s line '${line}' fits on one row (${w} px)`).toBe(true);
    expect(w <= label.size.x + 0.5, `pixel art: ${id}'s line '${line}' is within the label`).toBe(true);
  }
  const face = pack.displayFace(id) as { y: number; size: Vec2 };
  const plate = root.getNode("Plate") as Node2D;
  const edge = (plate.getNode("Edge") as Polygon2D).polygon;
  const pw = edge[2].x;
  const ph = edge[2].y;
  const inside = label.pos.x >= plate.pos.x && label.pos.y >= plate.pos.y && label.pos.x + label.size.x <= plate.pos.x + pw && label.pos.y + label.size.y <= plate.pos.y + ph;
  expect(inside, `pixel art: ${id}'s plate holds its label`).toBe(true);
  expect(plate.pos.y + ph <= -Math.round((face.y + face.size.y / 2.0) * 16.0), `pixel art: ${id}'s plate stands over the face's top`).toBe(true);
  expect(Math.abs(plate.pos.x + pw / 2.0) <= 1.0, `pixel art: ${id}'s plate is centred over its face`).toBe(true);
}

// Pixel art draws a display's text only as a compact label: at most two
// lines, "Sample" and the title, or for other content the title and the
// first headline where it fits on a line, in the pixel font on its grid,
// on a plate over the drawn face. Only the display the player targets, or
// else the nearest within reach, shows it; every other display, near or
// far, shows its chip. Bookshelves (no drawn face) show only their chip.
test("a pixel display shows a compact label only when it is the focus", async () => {
  // Its displays show the district's sample panels, as Godot's boot reads them.
  const main = await bootedStyle(PIXEL);
  const pack = main.host.pack as PixelArtPack;
  const ui: Dict = pack.style.ui;
  for (const id of DISPLAYS) {
    const s = pack.surfaces.get(id) as Dict;
    const chip = Surfaces.text(s, Surfaces.FAR, 0);
    const t = degToRad(Number(s.facing));
    const normal = new Vec2(Math.sin(t), -Math.cos(t));
    const at6 = (s.pos as Vec2).add(normal.mul(600.0));
    pack.updateSurfaces(at6);
    expect(s.level, `pixel art: ${id} at 6 m is near`).toBe(Surfaces.NEAR);
    expect(drawnLines(pack, id), `pixel art: ${id} near but not the focus shows its chip`).toEqual([chip]);
    pack.updateSurfaces(standOf(main, id));
    expect(pack.surfaceFocus, `pixel art: ${id} is the nearest display within reach of its stand`).toBe(id);
    assertCompact(pack, id, ui);
    pack.updateSurfaces(at6, "", id);
    expect(pack.surfaceFocus, "pixel art: the targeted display is the focus").toBe(id);
    assertCompact(pack, id, ui);
    const own = s.panel;
    s.panel = pack.surfaces.get("placement:square-noticeboard")?.panel;
    pack.showSurface(id, s.level);
    assertCompact(pack, id, ui);
    expect(drawnLines(pack, id), `pixel art: ${id} shows Sample and the title`).toEqual(["Sample", "Notices from the city"]);
    s.panel = { type: "Notices", title: "Board", items: [{ date: "09-27", headline: "Tram" }] };
    pack.showSurface(id, s.level);
    expect(drawnLines(pack, id), `pixel art: ${id} shows the title and a short headline`).toEqual(["Board", "09-27 · Tram"]);
    s.panel = { type: "Notices", title: "Board", items: [{ date: "2026-09-27", headline: "The boulevard tram runs to the Avenue" }] };
    pack.showSurface(id, s.level);
    expect(drawnLines(pack, id), `pixel art: ${id} leaves out a headline too long for a line`).toEqual(["Board"]);
    s.panel = own;
    pack.showSurface(id, s.level);
  }
  const shelf = "placement:reading-shelf-1";
  const sh = pack.surfaces.get(shelf) as Dict;
  pack.updateSurfaces(sh.pos as Vec2, "", shelf);
  expect(pack.surfaceFocus, "pixel art: the shelf is the focus").toBe(shelf);
  expect(drawnLines(pack, shelf), "pixel art: a bookshelf shows only its chip").toEqual([Surfaces.text(sh, Surfaces.FAR, 0)]);
  pack.updateSurfaces(null);
  expect(pack.surfaceFocus, "pixel art: no focus with no one").toBe("");
  for (const id of DISPLAYS) {
    expect(drawnLines(pack, id), `pixel art: ${id} far shows its chip`).toEqual([Surfaces.text(pack.surfaces.get(id) as Dict, Surfaces.FAR, 0)]);
  }
});
