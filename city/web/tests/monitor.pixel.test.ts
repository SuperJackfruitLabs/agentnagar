// @vitest-environment happy-dom
// Follows city/godot/tests/test_monitor.gd: its pixel-art tests.
//
// Pixel art draws the workstation from its kit, a sprite rendered at each
// of eight facings, each declaring where its screen's face is; over that
// face the pack lays a glow, hidden while the desk is idle, in the style's
// glow colour while in use, lighter at the top of the activity pulse, and
// spilling over the top of a screen seen from behind. The live feed, the
// pulse's source (the player's own desk and its chat) and the station
// computer come with W3 and W6.

import { expect, test } from "vitest";
import * as CityGeometry from "../src/core/city_geometry";
import type { Dict } from "../src/core/gd";
import { Vec2, Xform2, degToRad } from "../src/core/gd";
import { IDLE, IN_USE } from "../src/core/station/monitor";
import type { Main } from "../src/main";
import type { Colour } from "../src/styles/pixel_art/canvas";
import { Polygon2D } from "../src/styles/pixel_art/canvas";
import type { PixelArtPack } from "../src/styles/pixel_art/pack";
import { StylePack } from "../src/styles/style_pack";
import { bootedPixelMain } from "./suite";

/** A desk the sitter faces north at (the workshop's). */
const NORTH_DESK = "seat:w1";
/** A desk the sitter faces south at (the reading room's): its screen is seen from behind. */
const SOUTH_DESK = "seat:rw1";

/** Anchor `a` of a thing at `pos` (metres) facing `facing`, in the world: its place and its facing. */
function anchorAt(p: { pos: Vec2; facing: number }, a: Dict): { at: Vec2; facing: number } {
  const turn = new Xform2(degToRad(p.facing), p.pos);
  return { at: turn.apply(new Vec2(a.at.x / 100, a.at.z / 100)), facing: p.facing + Number(a.facing ?? 0) };
}

function displayAnchor(): Dict {
  for (const a of StylePack.kinds().workstation.anchors as Dict[]) {
    if (a.type === "display") {
      return a;
    }
  }
  return {};
}

/** Each workstation seat of the district: id -> {pos (metres), facing}. */
function seatsOf(main: Main): Map<string, { pos: Vec2; facing: number }> {
  const out = new Map<string, { pos: Vec2; facing: number }>();
  for (const f of main.manifest.city.districts[0].facilities) {
    for (const r of f.rooms ?? []) {
      for (const s of r.seats ?? []) {
        if (s.kind === "workstation") {
          out.set(String(s.id), { pos: CityGeometry.ptM(s.pos), facing: Number(s.facing ?? 0) });
        }
      }
    }
  }
  return out;
}

/** Color(html), as Godot reads "#RRGGBB". */
function html(c: string): Colour {
  const v = Number.parseInt(c.replace("#", "").slice(0, 6), 16);
  return { r: ((v >> 16) & 255) / 255, g: ((v >> 8) & 255) / 255, b: (v & 255) / 255, a: 1 };
}

/** Color.get_luminance(). */
function luminance(c: Colour): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

test("pixel art draws the workstation and its screen states", async () => {
  const main = await bootedPixelMain(["--crowd=0", "--style=pixel_art", "--as=none"]);
  const pack = main.host.pack as PixelArtPack;
  const skin = pack.resolve("seats", "workstation");
  for (const f of [0, 45, 90, 135, 180, 225, 270, 315]) {
    const path = String(skin.facings[String(f)]);
    expect(path.endsWith(`workstation_${f}.png`), `its own sprite at ${f}: ${path}`).toBe(true);
    const info: Dict = pack.kitSprites[path.replace(/^assets\//, "")] ?? {};
    expect("display" in info, `the ${f} sprite declares its screen's face`).toBe(true);
  }
  const anchor = displayAnchor();
  const seats = seatsOf(main);
  for (const [id, seat] of seats) {
    const face = pack.displayFace(id);
    expect(face, `${id}: its sprite draws a face`).not.toBeNull();
    if (face !== null) {
      const want = anchorAt(seat, anchor);
      expect(face.at.distanceTo(want.at), `${id}: its face is by its display anchor (${face.at.distanceTo(want.at).toFixed(3)} m off)`).toBeLessThan(0.1);
    }
    // Godot also holds that the desk has no feed (screen_feed_size is
    // zero): the feed is W6's.
  }
  const glow = pack.screenFace(NORTH_DESK);
  expect(glow instanceof Polygon2D, "an overlay on the screen's face").toBe(true);
  if (glow instanceof Polygon2D) {
    const colour = html(String(skin.screen.glow));
    expect(glow.visible, "idle: the sprite's own dark screen").toBe(false);
    pack.showScreen(NORTH_DESK, IN_USE);
    // Godot holds the glow untextured (no feed on it); a Polygon2D here has
    // no texture to hold.
    expect(glow.visible, "in use: the glow").toBe(true);
    expect(glow.color, "in the style's glow colour").toStrictEqual(colour);
    pack.drawScreenShown(NORTH_DESK, { state: IN_USE, pulse: 1.0 });
    expect(luminance(glow.color) > luminance(colour) + 0.1, "lighter at the top of the pulse").toBe(true);
    pack.showScreen(NORTH_DESK, IDLE);
    expect(glow.visible, "idle again").toBe(false);
  }
  const back = pack.screenFace(SOUTH_DESK);
  pack.showScreen(SOUTH_DESK, IN_USE);
  expect(back instanceof Polygon2D && back.visible, "a screen seen from behind shows its glow too").toBe(true);
});
