// The build carries the sample station's recording (tools/pack_files.ts),
// and the page fetches it only when a computer first opens. This follows no
// GDScript test: Godot packs its whole project, and reads the recording as
// it goes; here the build's list is held to the one the source reads, and
// the page's boot to fetching none of it.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { RECORDING_FILES as READ, ROOT } from "../src/core/station/sample_source";
import { RECORDING_FILES, recordingWorkspace, siteFiles } from "../tools/pack_files.ts";

test("the build copies the recording the sample source reads, and nothing else of its folder", () => {
  expect(RECORDING_FILES, "the build's list is the source's").toEqual([...READ]);
  const listed = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "godot", "sample_station", "files.json"), "utf8")) as Record<string, { path: string; type: string }[]>;
  const files = Object.values(listed).flat().filter((e) => e.type === "file").map((e) => `files/${e.path}`).sort();
  expect(recordingWorkspace(), "every workspace file files.json lists").toEqual(files);
  const copied = siteFiles()
    .map(([address]) => address)
    .filter((a) => a.startsWith(ROOT));
  expect(copied.sort(), "the recording, under the address the page reads it from").toEqual([...READ, ...files].map((f) => ROOT + f).sort());
  expect(copied.some((a) => a.includes("/tools/") || a.endsWith("README.md")), "not its tools or its README").toBe(false);
});

test("the page fetches the recording only when a computer first opens", () => {
  const main = readFileSync(join(import.meta.dirname, "..", "src", "main.ts"), "utf8");
  const boot = main.slice(main.indexOf("  async boot("), main.indexOf("  /** The style asked for"));
  expect(boot.length > 0, "main's boot").toBe(true);
  expect(/station|sample/i.test(boot), "boot asks nothing of the station").toBe(false);
  const ready = main.slice(main.indexOf("  stationSourceReady("), main.indexOf("  onUseBegan("));
  expect(ready.includes("loadSampleFiles("), "the recording is loaded where the source is first asked for").toBe(true);
  expect((main.match(/stationSourceReady\(\)|stationSource\(\)/g) ?? []).length >= 2, "and asked for by the computer").toBe(true);
});
