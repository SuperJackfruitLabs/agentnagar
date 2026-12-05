// Follows city/godot/tests/test_looks.gd: its pixel-art test.
//
// A person's look — outfit k and hair style h — reads the same in every
// style: pixel art draws a sheet per outfit and hair style.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { SceneModel } from "../src/core/scene_model";
import type { PixelArtPack } from "../src/styles/pixel_art/pack";
import { STYLES, districtManifest, pixelHost, styleJson } from "./suite";

function manifest(): Dict {
  return JSON.parse(districtManifest());
}

function person(k: number, h: number): Dict {
  return {
    id: `person:look-${k}-${h}`,
    kind: { type: "Human", tier: "Registered" },
    display_name: "L",
    appearance: { palette: String(k), hair: String(h) },
    pos: { x: 0, z: 0 },
  };
}

describe("looks (pixel art)", () => {
  test("pixel art draws each hair style", async () => {
    const style = styleJson("pixel_art");
    const sheets: string[] = style.occupants.Human.outfits;
    expect(sheets.length, "a sheet per outfit and hair style").toBe(32);
    for (const s of sheets) {
      expect(existsSync(join(STYLES, "pixel_art", s)), s).toBe(true);
    }
    const h = await pixelHost();
    expect(h.activate("pixel_art", manifest(), new SceneModel(), new Motion(), 0.0), "pixel builds").toBe(true);
    const pack = h.pack as PixelArtPack;
    const seen = new Set<string>();
    for (let hair = 0; hair < 4; hair++) {
      const path = pack.sheetPath(person(3, hair));
      expect(path, `outfit 3, hair ${hair}`).toBe(`assets/characters/human_3_${hair}.png`);
      seen.add(path);
    }
    expect(seen.size, "four hair styles, four sheets").toBe(4);
  });
});
