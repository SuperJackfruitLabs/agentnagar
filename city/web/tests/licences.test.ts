// No GDScript counterpart: Godot's packages are checked by
// city/scripts/test_package.sh. This holds the web build's licence texts
// to what the build copies: the site carries the project's licence and the
// web build's third-party notices where the About screen reads them, and
// the notices name the Three.js the lock file pins and every font file the
// build copies. (Whether the notices are current against Cargo.lock is
// `third_party_notices.py --web --check`.)

import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { expect, test } from "vitest";
import { CITY, LICENCES, siteFiles } from "../tools/pack_files.ts";

const NOTICES = readFileSync(LICENCES["THIRD-PARTY-NOTICES.txt"], "utf8");

test("the site carries the licence and the notices where the about screen reads them", () => {
  const copied = new Map(siteFiles());
  expect(copied.get("licenses/LICENSE.txt"), "the project's licence").toBe(join(CITY, "..", "LICENSE"));
  expect(readFileSync(copied.get("licenses/LICENSE.txt") ?? "", "utf8").includes("GNU AFFERO GENERAL PUBLIC LICENSE"), "the AGPL").toBe(true);
  expect(copied.get("licenses/THIRD-PARTY-NOTICES.txt"), "the web build's notices").toBe(join(CITY, "web", "THIRD-PARTY-NOTICES.txt"));
});

test("the notices name the three.js the lock file pins, and nothing only the build uses", () => {
  const lock = JSON.parse(readFileSync(join(CITY, "web", "package-lock.json"), "utf8")) as { packages: Record<string, { version?: string; dev?: boolean }> };
  const version = lock.packages["node_modules/three"].version ?? "";
  expect(NOTICES.includes(`1. Three.js ${version}\n`), `three ${version}`).toBe(true);
  for (const tool of ["vite", "vitest", "typescript", "happy-dom", "@types/three", "@types/node"]) {
    expect(lock.packages[`node_modules/${tool}`]?.dev, `${tool} is a development dependency`).toBe(true);
    expect(NOTICES.includes(`  ${tool} `), `${tool} not listed`).toBe(false);
  }
});

test("every font the build copies is in the notices", () => {
  const fonts = siteFiles()
    .map(([address]) => address)
    .filter((a) => /\.(?:ttf|otf)$/.test(a));
  expect(fonts.length, "fonts copied").toBeGreaterThan(0);
  for (const font of fonts) {
    expect(NOTICES.includes(basename(font)), `${font} named`).toBe(true);
  }
});
