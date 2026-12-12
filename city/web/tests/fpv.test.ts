// Follows city/godot/tests/test_fpv.gd.
//
// The first-person camera: eye height on the avatar, clamped pitch, free
// yaw, and a crosshair that resolves to a seat, a building or the ground.
// FpvCamera is a Three.js camera here; its position is in metres, and its
// `handle` takes the mouse motion's relative pixels (what Godot's
// InputEventMouseMotion carries).

import { Vector3 } from "three";
import { expect, test } from "vitest";
import { Rect2, Vec2 } from "../src/core/gd";
import { FpvCamera } from "../src/core/fpv_camera";
import { StylePack } from "../src/styles/style_pack";
import { cityModule } from "./suite";

test("the eye follows the avatar at eye height", () => {
  const cam = new FpvCamera();
  cam.follow(new Vec2(3, -4));
  expect(cam.position.equals(new Vector3(3, FpvCamera.EYE_HEIGHT, -4)), "eye 160 cm over the avatar").toBe(true);
});

test("pitch is clamped and yaw is free", () => {
  const cam = new FpvCamera();
  cam.look(0.0, 200.0);
  expect(cam.pitch, "no looking past straight up").toBe(80.0);
  cam.look(0.0, -500.0);
  expect(cam.pitch, "nor past straight down").toBe(-80.0);
  cam.look(725.0, 0.0);
  expect(Math.abs(cam.yaw - 5.0) < 0.001, `yaw wraps: ${cam.yaw}`).toBe(true);
});

test("forward follows the view on the ground", () => {
  const cam = new FpvCamera();
  expect(cam.forward().distanceTo(new Vec2(0, -1)) < 0.001, "starts looking north").toBe(true);
  cam.look(90.0, -30.0);
  const f = cam.forward();
  expect(f.distanceTo(new Vec2(-1, 0)) < 0.001, `a quarter turn left looks west: (${f.x}, ${f.y})`).toBe(true);
});

test("mouse motion turns the view only while captured", () => {
  const cam = new FpvCamera();
  const move = new Vec2(100, 0);
  cam.handle(move);
  expect(cam.yaw, "a free mouse does not turn the view").toBe(0.0);
  cam.captured = true;
  cam.handle(move);
  expect(cam.yaw < 0.0, "moving right turns right (yaw decreases)").toBe(true);
});

test("the crosshair finds a seat then a building then the ground", () => {
  const cam = new FpvCamera();
  cam.follow(new Vec2(0, 0));
  // Looking north and down 20°, the ray meets the ground ~4.4 m ahead.
  cam.look(0.0, -20.0);
  const seats = [
    { id: "seat:a", pos: new Vec2(0.2, -4.3) },
    { id: "seat:far", pos: new Vec2(0, -9) },
  ];
  const buildings = [{ id: "facility:hall", footprint: new Rect2(-2, -12, 4, 4) }];
  let hit = cam.aim(seats, buildings);
  expect(hit.kind, "the seat under the crosshair").toBe("anchor");
  expect(hit.id, "the nearer seat").toBe("seat:a");
  cam.look(0.0, 12.0);
  hit = cam.aim(seats, buildings);
  expect(hit.kind, `further out, the hall's footprint: ${JSON.stringify(hit)}`).toBe("building");
  cam.look(0.0, 60.0);
  hit = cam.aim(seats, buildings);
  expect(hit.kind, "looking up at the sky targets nothing").toBe("none");
  cam.look(90.0, -90.0);
  hit = cam.aim(seats, buildings);
  expect(hit.kind, "looking down at open ground").toBe("ground");
});

test("indoors the crosshair finds the seat not the room around you", () => {
  const cam = new FpvCamera();
  cam.follow(new Vec2(0, 0));
  cam.look(0.0, -35.0);
  const seats = [{ id: "seat:desk", pos: new Vec2(0, -2.2) }];
  const buildings = [{ id: "facility:hall", footprint: new Rect2(-5, -5, 10, 10), height: 5.2 }];
  let hit = cam.aim(seats, buildings);
  expect(hit.kind, `standing inside the hall, the seat ahead: ${JSON.stringify(hit)}`).toBe("anchor");
  cam.look(0.0, 35.0);
  cam.look(0.0, -12.0);
  hit = cam.aim(seats, buildings);
  expect(hit.kind, `or the floor further on, not the hall: ${JSON.stringify(hit)}`).toBe("ground");
});

// Standing in a building, the crosshair reaches no further than its
// walls: the floor beyond them is aimed at where the wall meets it, marked
// as inside the building, and nothing past the walls is aimed at.
test("inside a building the crosshair stops at its walls", () => {
  const cam = new FpvCamera();
  cam.follow(new Vec2(0, 0));
  cam.look(0.0, -5.0);
  const buildings = [
    { id: "facility:hall", footprint: new Rect2(-5, -5, 10, 10), height: 4.0 },
    { id: "facility:shed", footprint: new Rect2(-1, -12, 2, 2), height: 4.0 },
  ];
  let hit = cam.aim([], buildings, [{ id: "someone", pos: new Vec2(0, -8) }]);
  expect(hit.kind, `the floor, not the shed or the person beyond the wall: ${JSON.stringify(hit)}`).toBe("ground");
  expect(hit.point.distanceTo(new Vec2(0, -5)) < 0.01, `where the wall meets it, 18 m short of the open ground: ${JSON.stringify(hit)}`).toBe(true);
  expect(hit.inside, "inside the hall").toBe("facility:hall");
  cam.look(0.0, 5.0);
  hit = cam.aim([], buildings);
  expect(hit.kind, `level, nothing through the wall: ${JSON.stringify(hit)}`).toBe("none");
  cam.look(0.0, -40.0);
  hit = cam.aim([], buildings);
  expect(hit.kind, `the floor within: ${JSON.stringify(hit)}`).toBe("ground");
  expect(hit.inside, "inside the hall too").toBe("facility:hall");
  cam.follow(new Vec2(0, 20));
  cam.look(0.0, -60.0);
  hit = cam.aim([], buildings);
  expect(hit.kind, "open ground outside").toBe("ground");
  expect(!("inside" in hit), `in no building: ${JSON.stringify(hit)}`).toBe(true);
});

test("a seated rider s eye is the one the trams windows are built round", async () => {
  // Aboard, first person sits at FpvCamera.SEATED_EYE over the tram's
  // floor; every kit's side windows run from below that eye to above it
  // (tools/styles/shared/tram_checks.py), measured from the shared
  // layout's seated eye, so the two must agree. The shared layout is
  // city/godot/styles/tram_layout.json, read as the suite loads it.
  await cityModule();
  const layout = StylePack.tramLayout();
  expect("seated_eye_cm" in layout, "the shared tram layout gives a seated rider's eye").toBe(true);
  expect(FpvCamera.SEATED_EYE * 100.0, "the first-person seated eye is the layout's").toBe(Number(layout.seated_eye_cm ?? -1));
});
