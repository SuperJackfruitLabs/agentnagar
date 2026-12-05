// @vitest-environment happy-dom
// Follows city/godot/tests/test_dev_panel.gd.
//
// The developer panel shows only with developer tools on, and turns the
// router's developer intents into requests: styles, speed, pause, viewers,
// open all, roofs and the camera presets. Godot's `visible` is the panel's
// own `visible`, which is its element not being `hidden`.

import { afterEach, expect, test } from "vitest";
import { DevPanel } from "../src/core/ui/dev_panel";

function panel(operator = false): DevPanel {
  const d = new DevPanel(document.body);
  d.setup(
    [
      { dir: "res://a", name: "A" },
      { dir: "res://b", name: "B" },
    ],
    ["public", "person:asha", ...(operator ? ["operator"] : [])],
  );
  return d;
}

afterEach(() => {
  document.body.replaceChildren();
});

test("hidden until enabled and toggled", () => {
  const d = new DevPanel(document.body);
  d.setup([{ dir: "res://a", name: "A" }], ["public"]);
  expect(d.visible, "hidden by default").toBe(false);
  expect(d.root.hidden, "hidden by default").toBe(true);
  d.toggle();
  expect(d.visible, "F3 does nothing while developer tools are off").toBe(false);
  d.enabled = true;
  d.toggle();
  expect(d.visible, "shown when enabled").toBe(true);
  expect(d.root.hidden, "shown when enabled").toBe(false);
});

test("intents request styles speed and pause", () => {
  const d = panel();
  const styles: string[] = [];
  const speeds: number[] = [];
  const pauses: boolean[] = [];
  d.style_requested.connect((dir) => styles.push(dir));
  d.speed_changed.connect((x) => speeds.push(x));
  d.pause_toggled.connect((p) => pauses.push(p));
  d.pickStyle(2);
  d.pickStyle(9);
  d.changeSpeed(1);
  d.changeSpeed(1);
  d.changeSpeed(-1);
  d.togglePause();
  expect(styles, "2 picks the second style; 9 is ignored").toEqual(["res://b"]);
  expect(speeds, "speed steps").toEqual([2, 4, 2]);
  expect(pauses, "pauses").toEqual([true]);
});

test("styles and viewers cycle both ways", () => {
  const d = panel(true);
  const styles: string[] = [];
  const viewers: string[] = [];
  d.style_requested.connect((dir) => styles.push(dir));
  d.viewer_requested.connect((v) => viewers.push(v));
  d.showStyle("res://a");
  d.stepStyle(1);
  d.stepStyle(1);
  d.stepStyle(-1);
  d.stepViewer(1);
  d.stepViewer(-1);
  d.stepViewer(-1);
  expect(styles, "next wraps round; previous goes back").toEqual(["res://b", "res://a", "res://b"]);
  expect(viewers, "viewers cycle both ways").toEqual(["person:asha", "public", "operator"]);
});

test("operator offered only with flag", () => {
  const d = panel();
  expect(d.viewerIds.includes("operator"), "no operator").toBe(false);
  const o = panel(true);
  expect(o.viewerIds.includes("operator"), "operator with the flag").toBe(true);
});

test("open all and roofs toggle and note", () => {
  const d = panel();
  const opens: boolean[] = [];
  const roofs: boolean[] = [];
  const notes: string[] = [];
  d.open_all_toggled.connect((on) => opens.push(on));
  d.roofs_toggled.connect((on) => roofs.push(on));
  d.note.connect((text) => notes.push(text));
  d.toggleOpenAll();
  d.toggleOpenAll();
  d.toggleRoofs();
  expect(opens, "open all toggles").toEqual([true, false]);
  expect(roofs, "roofs toggles").toEqual([true]);
  expect(notes.length, "one note on the roofs toggle").toBe(1);
  expect(notes[0].includes("Roofs stay on"), "notes the roofs behaviour, not shown through show_note").toBe(true);
});

test("camera requests forwarded", () => {
  const d = panel();
  const presets: string[] = [];
  d.camera_requested.connect((p) => presets.push(p));
  d.requestCamera("topdown");
  d.requestCamera("street");
  expect(presets, "forwards the preset asked for").toEqual(["topdown", "street"]);
});
