// Follows city/godot/tests/test_live_streams.gd, for the one test of it that
// is about what the web client has: the Work app's board state
// (src/core/station/apps/work/work_board_state.ts) applying every board
// event payload recorded from Superpipeline. The rest of that file drives
// live mode against a fake hub, which the web client does not have
// (evidence/w6a-tests.md).
//
// The recording is the fake hub's own, read from where it lives:
// city/godot/tests/fake_hub/recordings/superpipeline.json.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { WorkBoardState } from "../src/core/station/apps/work/work_board_state";
import { GODOT } from "./suite";

/** What `FakeHub.superpipeline` holds: the recorded routes and channel. */
function superpipeline(): Dict {
  return JSON.parse(readFileSync(join(GODOT, "tests", "fake_hub", "recordings", "superpipeline.json"), "utf8"));
}

describe("live streams", () => {
  test("work applies the recorded event payloads", () => {
    const recordings = superpipeline();
    const recorded: Dict = recordings.board_events;
    const state: Dict = structuredClone(recordings.snapshot);
    for (const type of Object.keys(recorded)) {
      if (type !== "source") {
        WorkBoardState.applyEvent(state, type, recorded[type].payload);
      }
    }
    expect(WorkBoardState.find(state.cards, "crd_sample_files"), "card.deleted took its card").toEqual({});
    expect(WorkBoardState.find(state.gates, "gate_new"), "gate.opened alone adds no gate").toEqual({});
    expect(WorkBoardState.find(state.elicitations, "elc_sample").status, "an answer").toBe("answered");
  });
});
