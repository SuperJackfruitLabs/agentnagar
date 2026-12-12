// Follows city/godot/core/station/sample/sample_logs.gd.
//
// Sample station's log tail: the recorded tail at once, then the rest a line
// at a time.

import { StationSource } from "../source";
import { LogsStream } from "../stream";
import type { SampleSource } from "../sample_source";

export class SampleLogStream extends LogsStream {
  /** The tail sends this many lines at once, as a tail does, and then the rest one at a time, FOLLOW_SECONDS apart. */
  static readonly BACKLOG_LINES = 40;
  static readonly FOLLOW_SECONDS = 1.5;

  constructor(
    private readonly source: SampleSource,
    private readonly stationId: string,
  ) {
    super();
    this.source.after(0.0, () => this.open());
  }

  override close(): void {
    this.setState("closed");
  }

  private open(): void {
    if (this.state === "closed") {
      return;
    }
    if (!this.source.hasStation(this.stationId)) {
      this.failed.emit(StationSource.makeError("not_found", "Not Found"));
      this.setState("closed");
      return;
    }
    this.setState("open");
    const backlog = Math.min(SampleLogStream.BACKLOG_LINES, this.source.logLines.length);
    for (let i = 0; i < backlog; i++) {
      this.line.emit(this.source.logLines[i] as string);
    }
    this.follow(backlog);
  }

  private follow(index: number): void {
    if (this.state === "closed" || index >= this.source.logLines.length) {
      return;
    }
    this.source.after(SampleLogStream.FOLLOW_SECONDS, () => {
      if (this.state === "closed") {
        return;
      }
      this.line.emit(this.source.logLines[index] as string);
      this.follow(index + 1);
    });
  }
}
