// Follows city/godot/tests/test_solarpunk_pack.gd.
//
// 09 Solarpunk: the lit styles' contract (lit_pack_suite.ts), plus fairy
// lights in the great tree after dark.

import { describe, expect, test } from "vitest";
import type { KitTown } from "../src/styles/kit_town";
import { host, lit, litPackSuite } from "./lit_pack_suite";

const DIR = "solarpunk";

describe("solarpunk pack", () => {
  litPackSuite(DIR);

  test("fairy lights glow in the great tree at night", async () => {
    const h = await host(DIR, [], 1320);
    const pack = lit(h);
    const fairy = (pack.town as KitTown).lampMaterials.filter((m) => m.name === "fairy_glow");
    expect(fairy.length > 0, "the tree has fairy lights").toBe(true);
    expect(fairy[0].emissiveIntensity > 1.0, "lit after dark").toBe(true);
    pack.setTimeOfDay(720);
    expect(fairy[0].emissiveIntensity, "dark by day").toBe(0.0);
  });
});
