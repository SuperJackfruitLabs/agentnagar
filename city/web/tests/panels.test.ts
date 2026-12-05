// Follows city/godot/tests/test_panels.gd, for the one test of it this
// phase has anything to hold: what a name tag says of someone using a
// thing. The rest of that file is about the displays' panels (the overlay,
// the surfaces at three distances, the map's list), which come with W5, and
// about the player reading; evidence/w1-tests.md lists each.

import { expect, test } from "vitest";
import { StylePack } from "../src/styles/style_pack";

const NOTICEBOARD = "placement:square-noticeboard";

test("the name tag says what someone is using", () => {
  const pack = new StylePack();
  pack.views.set("o:1", { id: "o:1", display_name: "Asha", using: { target: NOTICEBOARD, capability: "read", anchor: 0 } });
  pack.views.set("o:2", { id: "o:2", display_name: "Ravi", using: { target: "placement:square-fountain", capability: "sit", anchor: 1 } });
  pack.views.set("o:3", { id: "o:3", display_name: "Mira" });
  pack.views.set("o:4", { id: "o:4", display_name: "Kai", using: { target: "seat:w1", capability: "use", anchor: 1 } });
  pack.views.set("o:5", { id: "o:5", display_name: "Lyra", using: { target: "seat:w2", capability: "sit", anchor: 0 } });
  expect(pack.labelText("o:1"), "reading").toBe("Asha · reading");
  expect(pack.labelText("o:2"), "sitting").toBe("Ravi · sitting");
  expect(pack.labelText("o:3"), "nothing used").toBe("Mira");
  // Nothing more of a workstation than that it is in use.
  expect(pack.labelText("o:4"), "using a workstation").toBe("Kai · at a workstation");
  expect(pack.labelText("o:5"), "sitting at one").toBe("Lyra · sitting");
});
