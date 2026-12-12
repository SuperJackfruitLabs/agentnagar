// Follows city/godot/core/station/sample/sample_board.gd.
//
// Sample station's board channel: the board's snapshot, then each change
// `SampleWork` makes to it.

import { StationSource } from "../source";
import { BoardStream } from "../stream";
import type { SampleSource } from "../sample_source";
import type { SampleWork } from "./sample_work";

export class SampleBoardStream extends BoardStream {
  constructor(
    private readonly source: SampleSource,
    private readonly work: SampleWork,
    readonly boardId: string,
  ) {
    super();
    this.work.watch(this);
    this.source.after(0.0, () => this.open());
  }

  override close(): void {
    this.setState("closed");
  }

  private open(): void {
    if (this.state === "closed") {
      return;
    }
    if (!this.work.hasBoard(this.boardId)) {
      this.failed.emit(StationSource.makeError("not_found", "board not found"));
      this.setState("closed");
      return;
    }
    this.setState("open");
    this.snapshot.emit(this.work.snapshot(this.boardId));
  }
}
