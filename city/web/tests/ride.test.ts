// Follows city/godot/tests/test_ride.gd.
//
// Godot's file is about riding the tram as the player, and the web client
// has no player yet. What is ported is its two tests of when the next tram
// comes (TramTimes), which need none; the rest are listed at the end.

import { expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { Vec2 } from "../src/core/gd";
import { TramTimes } from "../src/core/tram_times";

// ---- When the next tram comes ----

/**
 * A line 100 m long west to east, stops at 20 m and 70 m, trams 10 m long
 * running 700 cm a tick, one each way every 30 ticks.
 */
function line(): Dict {
  return {
    id: "line:test",
    points: [
      { x: 0, z: 0 },
      { x: 10000, z: 0 },
    ],
    tracks: [-100, 100],
    stops: [
      { id: "stop:a", name: "A", at: 2000, platforms: ["room:a-north", "room:a-south"] },
      { id: "stop:b", name: "B", at: 7000, platforms: ["room:b-north", "room:b-south"] },
    ],
    timetable: { headway: 30, offset: [0, 15], speed: 28, dwell: 12 },
    vehicle: { capacity: 40, length: 1000, doors: [200, 500, 800] },
  };
}

function times(): TramTimes {
  const rooms: Dict[] = [];
  const platforms: [string, number, number][] = [
    ["room:a-north", 1000, -400],
    ["room:a-south", 1000, 150],
    ["room:b-north", 6000, -400],
    ["room:b-south", 6000, 150],
  ];
  for (const r of platforms) {
    rooms.push({ id: r[0], rect: { x: r[1], z: r[2], w: 2000, d: 250 } });
  }
  return TramTimes.fromLayout({ lines: [line()], city: { districts: [{ facilities: [{ id: "facility:stops", rooms }] }] } });
}

/** The eastbound tram of the test line, as a projection carries it. */
function east(along: number, extra: Dict): Dict {
  return { id: "vehicle:test:east:1", line: "line:test", direction: "east", along, ...extra };
}

test("the next tram comes by the timetable and the trams on their way", () => {
  const t = times();
  t.observe({ tick: 0 });
  // East: enters at 30 with its front at 0, stands with its centre on 20 m
  // (front 25 m): 2500 / 700 is 4 ticks.
  expect(t.ticksUntil("line:test", "stop:a", 0), "east to A, by the timetable").toBe(34);
  // West: enters at 15 from 100 m, stands at B (front 65 m) after 5, a
  // dwell there, and at A (front 15 m) after 12 more: 5000 / 700 and
  // 3500 / 700 run as one 8500 / 700, 13 ticks, plus the dwell.
  expect(t.ticksUntil("line:test", "stop:a", 1), "west to A, standing at B between").toBe(15 + 13 + 12);
  // A tram on its way: east at 700, running.
  t.observe({ tick: 31, vehicles: [east(700, { status: "running", doors_open: false })] });
  expect(t.ticksUntil("line:test", "stop:a", 0), "1800 cm to run").toBe(3);
  expect(t.ticksUntil("line:test", "stop:b", 0), "6800 cm to B, 10 ticks, and a dwell at A between").toBe(10 + 12);
  // Standing at A with its doors open: now, and a dwell's rest to B.
  t.observe({ tick: 34, vehicles: [east(2500, { status: "standing", doors_open: true, stop: "stop:a" })] });
  expect(t.ticksUntil("line:test", "stop:a", 0), "standing there").toBe(0);
  expect(t.standingOpen("line:test", "stop:a", 0).id, "doors open at A").toBe("vehicle:test:east:1");
  // Standing there with its doors shut takes no one: the next one does.
  t.observe({ tick: 34, vehicles: [east(2500, { status: "standing", doors_open: false, stop: "stop:a" })] });
  expect(t.ticksUntil("line:test", "stop:a", 0), "doors shut: the next by the timetable").toBe(60 - 34 + 4);
  t.observe({ tick: 34, vehicles: [east(2500, { status: "standing", doors_open: true, stop: "stop:a" })] });
  t.observe({ tick: 40, vehicles: [east(2500, { status: "standing", doors_open: true, stop: "stop:a" })] });
  expect(t.ticksUntil("line:test", "stop:b", 0), "six ticks of its dwell left, then 5000 cm").toBe(6 + 8);
  // Passed A: the next east comes by the timetable, entering at 60.
  t.observe({ tick: 47, vehicles: [east(3200, { status: "running", doors_open: false })] });
  expect(t.ticksUntil("line:test", "stop:a", 0), "the next one").toBe(60 - 47 + 4);
  // Seconds: at 2x, half; part of the tick gone counts.
  t.speed = 2.0;
  expect(t.secondsUntil("line:test", "stop:a", 0, 0.5), "real seconds at 2x").toBe(Math.ceil((17 - 0.5) / 2.0));
  t.speed = 1.0;
  expect(t.cardLine("line:test", "stop:a"), "the card's line").toBe(`East in 17 s · West in ${t.ticksUntil("line:test", "stop:a", 1)} s`);
  expect(t.ticksUntil("line:test", "stop:nowhere", 0), "an unknown stop").toBe(-1);
});

test("platforms stops and sides", () => {
  const t = times();
  expect(t.platform("room:a-south"), "a platform's stop and side").toEqual({ line: "line:test", stop: "stop:a", direction: 1 });
  // Godot answers an empty dictionary for a room that is no platform; here
  // it is null.
  expect(t.platform("room:elsewhere"), "not a platform").toBeNull();
  expect(t.stopAmong(["room:x", "room:b-north"]), "a place's stop").toEqual({ line: "line:test", stop: "stop:b" });
  expect(t.stopName("line:test", "stop:b"), "named").toBe("B");
  expect(t.nextStop({ line: "line:test", direction: "west", along: 6000, status: "running" }).id, "westbound past B: A next").toBe("stop:a");
  expect(t.nextStop({ line: "line:test", direction: "east", along: 1000, status: "running" }).id, "eastbound before A: A").toBe("stop:a");
  expect(t.platformSide("line:test", "stop:a", 0, new Vec2(2000, -100), new Vec2(1, 0)), "east: north platform on the left").toBe(1);
  expect(t.platformSide("line:test", "stop:a", 1, new Vec2(2000, 100), new Vec2(-1, 0)), "west: south platform on its left").toBe(1);
  expect(t.platformSide("line:test", "stop:a", 0, new Vec2(2000, -100), new Vec2(-1, 0)), "running the other way it is on the right").toBe(-1);
});

// Not ported: every other test of test_ride.gd boots the client and joins a
// player, which the web client does not have yet (nor the HUD's prompt and
// notices, the game menu, first person or the map that they read):
//   test_a_whole_ride_by_keyboard_waits_boards_rides_and_steps_off_at_the_avenue
//   test_a_whole_ride_by_controller_boards_a_standing_tram_and_steps_off_at_the_avenue
//   test_get_off_here_steps_off_a_standing_tram
//   test_the_menu_open_while_waiting_and_the_tram_arriving_boards_the_player
//   test_being_left_behind_and_each_refusal_have_their_own_notice
//   test_first_person_aboard_sits_at_a_window_and_the_view_follows_the_tram_overhead
//   test_a_launch_join_rides_in_at_once_with_its_tram_in_view
//   test_standing_on_the_rails_the_player_is_stepped_off_for_the_tram
//   test_go_to_a_stop_walks_to_the_platform_with_trams_going_on
//   test_waiting_in_first_person_a_does_nothing
//   test_being_left_behind_counts_to_the_tram_the_player_waits_for
//   test_the_platform_just_stepped_onto_offers_the_tram_after_five_seconds
//   test_walking_onto_a_platform_offers_the_tram_at_once
//   test_in_first_person_a_target_off_the_platform_beats_the_wait
//   test_sat_at_a_shelter_board_comes_first_once_the_doors_open
