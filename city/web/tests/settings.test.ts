// @vitest-environment happy-dom
// Follows city/godot/tests/test_settings.gd.
//
// The saved settings read back with defaults for whatever is missing,
// corrupt or of the wrong type. Godot keeps them in a ConfigFile under
// `user://`; the port keeps one JSON object of sections in the page's
// storage under `settings.path`, so a test writes that entry (a ConfigFile
// written by hand becomes the same object written by hand), and each test
// has a store of its own. The last test boots main.ts in a page, as Godot's
// boots main.gd, with the voxel pack shown where Godot shows its fake pack.

import { expect, test } from "vitest";
import { MemoryStore, Settings } from "../src/core/ui/settings";
import { bootedMainInPage } from "./suite";

function fresh(name: string, store = new MemoryStore()): Settings {
  const s = new Settings(store);
  s.path = `test_settings_${name}`;
  return s;
}

test("missing file gives defaults", () => {
  const s = fresh("missing");
  s.loadFile();
  expect(s.getValue("graphics", "quality"), "quality").toBe("high");
  expect(s.getValue("accessibility", "calm"), "calm").toBe(false);
  expect(s.textScale(), "text scale").toBe(1.0);
  expect(!s.developer(), "developer tools off").toBe(true);
});

test("values round trip through the file", () => {
  const store = new MemoryStore();
  const s = fresh("round", store);
  s.loadFile();
  s.setValue("interface", "text_size", 1.25);
  s.setValue("controls", "bindings", { interact: { key: 69 } });
  const t = new Settings(store);
  t.path = s.path;
  t.loadFile();
  expect(t.textScale(), "text size kept").toBe(1.25);
  expect(t.getValue("controls", "bindings"), "bindings kept").toEqual({ interact: { key: 69 } });
});

test("a corrupt file gives defaults without error", () => {
  const store = new MemoryStore();
  const s = fresh("corrupt", store);
  store.setItem(s.path, "[graphics\nquality = = ");
  s.loadFile();
  expect(s.getValue("graphics", "quality"), "default after a corrupt file").toBe("high");
});

test("unknown keys survive a save", () => {
  const store = new MemoryStore();
  const s = fresh("unknown", store);
  store.setItem(s.path, JSON.stringify({ future: { thing: 3 } }));
  s.loadFile();
  s.setValue("graphics", "quality", "low");
  const back = JSON.parse(store.getItem(s.path) ?? "{}");
  expect(back.future?.thing ?? 0, "a newer version's key is kept").toBe(3);
});

test("set value announces the change", () => {
  const s = fresh("signal");
  s.loadFile();
  const seen: [string, string][] = [];
  s.changed.connect((sec, key) => seen.push([sec, key]));
  s.setValue("accessibility", "calm", true);
  expect(seen, "changed").toEqual([["accessibility", "calm"]]);
  expect(s.calm(), "calm on").toBe(true);
});

test("frame policy follows settings unless fps is given", () => {
  const s = fresh("fps");
  s.loadFile();
  expect(Settings.framePolicy(s, 360.0, -1), "display rate by default").toEqual({ vsync: true, max_fps: 0 });
  s.setValue("graphics", "frame_cap", 120);
  expect(Settings.framePolicy(s, 360.0, -1), "a cap with vsync").toEqual({ vsync: true, max_fps: 120 });
  s.setValue("graphics", "frame_cap", -1);
  expect(Settings.framePolicy(s, 360.0, -1), "unlimited").toEqual({ vsync: false, max_fps: 0 });
  expect(Settings.framePolicy(s, 360.0, 90), "--fps wins").toEqual({ vsync: false, max_fps: 90 });
});

// JSON has one kind of number: Godot's TYPE_FLOAT and TYPE_INT checks
// become "a number" and "a whole number".
test("a value of the wrong type reads as its default", () => {
  const store = new MemoryStore();
  const s = fresh("wrong_type", store);
  store.setItem(
    s.path,
    JSON.stringify({
      graphics: { frame_cap: "display", vsync: "yes" },
      interface: { text_size: "125%", names: 1 },
      controls: { mouse_sensitivity: 2, stick_sensitivity: 0.5, bindings: "none" },
    }),
  );
  s.loadFile();
  expect(s.getValue("graphics", "frame_cap"), "a word for the frame cap reads as the display rate").toBe(0);
  expect(s.getValue("graphics", "vsync"), "a word for vsync reads as on").toBe(true);
  expect(Settings.framePolicy(s, 60.0, -1), "the frame policy is the default one").toEqual({ vsync: true, max_fps: 0 });
  expect(s.textScale(), "a text size in words reads as 100%").toBe(1.0);
  expect(s.getValue("interface", "names"), "a number for a switch reads as off").toBe(false);
  const mouse = s.getValue("controls", "mouse_sensitivity");
  expect(typeof mouse, "a whole number for a sensitivity is still a number").toBe("number");
  expect(mouse, "and kept").toBe(2.0);
  expect(s.getValue("controls", "stick_sensitivity"), "a right value is kept").toBe(0.5);
  expect(s.getValue("controls", "bindings"), "bindings that are not a table read as none").toEqual({});
  // Stored as a float, a frame cap reads as the whole number it is.
  s.setValue("graphics", "frame_cap", 120.0);
  const cap = s.getValue("graphics", "frame_cap");
  expect(Number.isInteger(cap), "a frame cap is a whole number").toBe(true);
  expect(cap, "and kept").toBe(120);
});

test("the client boots and reskins on wrongly typed settings", async () => {
  const store = new MemoryStore();
  const probe = new Settings(store);
  store.setItem(
    probe.path,
    JSON.stringify({
      graphics: { frame_cap: "display" },
      interface: { text_size: "125%" },
      accessibility: { calm: "no" },
      developer: { tools: "maybe" },
    }),
  );
  const main = await bootedMainInPage(["--crowd=0", "--style=voxel"], { store });
  expect(main.ui.fontSize(20), "text at 100%").toBe(20);
  main.applySkin();
  expect(main.hud.errorLabel.hidden, "booted: " + main.hud.errorLabel.textContent).toBe(true);
});
