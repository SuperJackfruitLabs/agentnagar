// @vitest-environment happy-dom
// Follows city/godot/tests/test_notices.gd.
//
// The notices for full rooms (spec §6, "Full rooms"): a steered entry
// refused at a full room's door, a Go queued for one, first in line or
// behind others, and a Go let into the next room of the overflow chain.
// Each names its rooms as the layout does. Godot boots main.gd on its fake
// pack; here main.ts boots in the test's page on the voxel pack. A
// notice's words are its `text` (Godot's "text" meta).

import { expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import type { Main } from "../src/main";
import { bootedMainInPage } from "./suite";

async function booted(): Promise<Main> {
  const main = await bootedMainInPage(["--crowd=0", "--style=voxel"]);
  expect(main.hud.errorLabel.hidden, "booted: " + main.hud.errorLabel.textContent).toBe(true);
  return main;
}

test("each full room event has its notice", async () => {
  const main = await booted();
  const cases: [Dict, string][] = [
    [{ type: "Rejected", command: "Steer", reason: { RoomFull: { room: "room:workshop" } } }, "The Workshop is full — choose Go in to queue."],
    [{ type: "Waitlisted", room: "room:workshop", position: 1 }, "You're next in line for the Workshop."],
    [{ type: "Waitlisted", room: "room:reading", position: 3 }, "You're in line for the Reading room."],
    [{ type: "Overflowed", from: "room:workshop", to: "room:commons" }, "The Workshop is full; you've been let into the Commons."],
  ];
  for (const c of cases) {
    main.hud.dismissNotices();
    main.noticeEvents([{ occupant: main.player.id, kind: c[0] }]);
    expect(main.hud.notices.length, `${c[0].type}: one notice`).toBe(1);
    if (main.hud.notices.length === 1) {
      expect(main.hud.notices[0].text, JSON.stringify(c[0])).toBe(c[1]);
    }
  }
  // A step refused for any other reason is still the prediction's to
  // correct, not the player's to read.
  main.hud.dismissNotices();
  main.noticeEvents([{ occupant: main.player.id, kind: { type: "Rejected", command: "Steer", reason: "BlockedStep" } }]);
  expect(main.hud.notices.length, "no notice for a blocked step").toBe(0);
});

// The prediction refuses the step onto a full room's door span itself, as
// the core would, so no refusal comes back: turned away there, the player
// reads the same notice, once until it steps elsewhere; a refusal from
// the core for the same door is not repeated.
test("being turned away at a full room s door says so once", async () => {
  const main = await booted();
  const noticeTurnedAway = (): void => (main as unknown as { noticeTurnedAway(): void }).noticeTurnedAway();
  main.hud.dismissNotices();
  main.player.turnedAway = "room:workshop";
  noticeTurnedAway();
  noticeTurnedAway();
  expect(main.hud.notices.length, "one notice").toBe(1);
  if (main.hud.notices.length === 1) {
    expect(main.hud.notices[0].text).toBe("The Workshop is full — choose Go in to queue.");
  }
  main.hud.dismissNotices();
  main.player.turnedAway = "";
  noticeTurnedAway();
  main.noticeEvents([{ occupant: main.player.id, kind: { type: "Rejected", command: "Steer", reason: { RoomFull: { room: "room:commons" } } } }]);
  main.player.turnedAway = "room:commons";
  noticeTurnedAway();
  expect(main.hud.notices.length, "the core's refusal, not repeated by the prediction").toBe(1);
});
