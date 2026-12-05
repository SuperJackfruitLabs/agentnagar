// Follows city/godot/core/station/sample_source.gd.
//
// Sample station: the recording bundled under city/godot/sample_station/,
// played behind the station interface. Everyone without a sign-in gets it,
// and on the web everyone does.
//
// It answers as the live routes do, in their shapes and on a later frame,
// and changes as they would: stopping the agent stops its health, the chat's
// permission request plays the recorded continuation once answered, and
// resolving the gate or answering the question moves the board. It reads
// nothing but the recording and opens no connection; see the README beside
// the recording for what each file stands in for.
//
// This file keeps the station itself: its list entry, health, files,
// lifecycle, and answers for the rest from helpers under sample/: the
// recorded workspace (`SampleWorkspace`), the console session
// (`SampleChatState`), the boards (`SampleWork`) and the stream players.
//
// Two things Godot gives the GDScript for free are passed in here:
// - the recording's files (`SampleFiles`): Godot reads them from its project as
//   it goes; a page cannot read a file synchronously, so `loadSampleFiles`
//   fetches every file the recording has before the source is made, and the
//   source reads from what it fetched.
// - the clock (`StationClock`): Godot schedules on its scene tree's timers
//   and reads the system time; here both come from a clock the source is
//   given, `TimerClock` in play and `ManualClock` in tests, so a test steps
//   frames instead of waiting.

import type { Dict } from "../gd";
import { StationSource } from "./source";
import type { StationError } from "./stream";
import { SampleBoardStream } from "./sample/sample_board";
import { SampleChatStream } from "./sample/sample_chat";
import { SampleChatState } from "./sample/sample_chat_state";
import { SampleLogStream } from "./sample/sample_logs";
import { SampleTerminalStream, readCast } from "./sample/sample_terminal";
import type { CastSegment } from "./sample/sample_terminal";
import { SampleWork } from "./sample/sample_work";
import { SampleWorkspace } from "./sample/sample_workspace";
import type { BoardStream, ChatStream, LogsStream, TerminalStream } from "./stream";

/** Where the recording is, relative to the Godot project (`res://sample_station/`). */
export const ROOT = "sample_station/";

/** The recording's own files, each read whole (the workspace's are under `files/`). */
export const RECORDING_FILES: readonly string[] = [
  "README.md",
  "station.json",
  "health.json",
  "files.json",
  "changeset.json",
  "diff.patch",
  "logs.txt",
  "terminal.cast",
  "chat.json",
  "work.json",
];

/** The longest pause the recording plays, in recorded seconds; a longer one is cut to this. */
export const MAX_GAP = 3.0;

/** Each health reading is this many seconds after the last: the Health app's refresh. */
export const HEALTH_STEP_SECONDS = 5;

/** Who the sample's player is, where the routes would name the signed-in user. */
export const PLAYER = "usr_sample";

/** A call's answer: [ok, body, status]. */
export type Outcome = [ok: boolean, body: any, status: number];

/**
 * The recording's files, read by their path relative to the Godot project
 * (`sample_station/station.json`), as `FileAccess` reads the project there:
 * their bytes, or null for a file the recording does not have.
 */
export interface SampleFiles {
  read(path: string): Uint8Array | null;
}

/**
 * Time for the station: what runs `seconds` from now, never inside the call
 * that asked, even for 0 (a Godot timer fires on a later frame); and the
 * time now, in seconds since 1970, for the routes' timestamps.
 */
export interface StationClock {
  after(seconds: number, callback: () => void): void;
  now(): number;
}

/** The clock in play: the page's timers and the system time. */
export class TimerClock implements StationClock {
  after(seconds: number, callback: () => void): void {
    setTimeout(callback, Math.max(seconds, 0) * 1000);
  }

  now(): number {
    return Date.now() / 1000;
  }
}

/**
 * A clock that moves only when told, a frame at a time, as Godot's scene
 * tree runs its timers: on each `frame`, what is due runs in the order it
 * falls due, and what is scheduled while it runs waits for the next frame,
 * however soon it is due. Tests drive the station with it.
 */
export class ManualClock implements StationClock {
  private time: number;
  private serial = 0;
  private queue: { due: number; serial: number; callback: () => void }[] = [];

  /** `start` is the time now, in seconds since 1970. */
  constructor(start = 1790586000) {
    this.time = start;
  }

  after(seconds: number, callback: () => void): void {
    this.queue.push({ due: this.time + Math.max(seconds, 0), serial: this.serial++, callback });
  }

  now(): number {
    return this.time;
  }

  /** How many callbacks wait. */
  pending(): number {
    return this.queue.length;
  }

  /** Moves the time on by `seconds` (a 60th by default) and runs what is due. */
  frame(seconds = 1 / 60): void {
    this.time += seconds;
    const before = this.serial;
    const due = this.queue.filter((q) => q.due <= this.time && q.serial < before).sort((a, b) => a.due - b.due || a.serial - b.serial);
    this.queue = this.queue.filter((q) => !due.includes(q));
    for (const q of due) {
      q.callback();
    }
  }
}

/** Reads `path` with `files`: its text, or "" for a file not there (as `FileAccess.get_file_as_string`). */
export function readText(files: SampleFiles, path: string): string {
  const bytes = files.read(path);
  return bytes === null ? "" : new TextDecoder().decode(bytes);
}

/**
 * Reads every file the recording has with `read` (each path relative to
 * the Godot project, as `SampleFiles` names them), for a `SampleSource` to
 * be made from: the recording's own files, then each workspace file
 * `files.json` lists.
 */
export async function loadSampleFiles(read: (path: string) => Promise<Uint8Array | null>): Promise<SampleFiles> {
  const got = new Map<string, Uint8Array>();
  await Promise.all(
    RECORDING_FILES.map(async (name) => {
      const bytes = await read(ROOT + name);
      if (bytes !== null) {
        got.set(ROOT + name, bytes);
      }
    }),
  );
  const listings = StationSource.parseJson(new TextDecoder().decode(got.get(ROOT + "files.json") ?? new Uint8Array())) as Dict | null;
  const listed: string[] = [];
  for (const entries of Object.values(listings ?? {})) {
    for (const entry of entries as Dict[]) {
      if (entry.type === "file") {
        listed.push(ROOT + "files/" + String(entry.path));
      }
    }
  }
  await Promise.all(
    listed.map(async (path) => {
      const bytes = await read(path);
      if (bytes !== null) {
        got.set(path, bytes);
      }
    }),
  );
  return { read: (path: string) => got.get(path) ?? null };
}

/** A deep copy of a dictionary or an array; anything else as it is (`SampleSource.copy`). */
export function copy<T>(value: T): T {
  return value !== null && typeof value === "object" ? structuredClone(value) : value;
}

/** A call's answer: [ok, body, status]. */
export function success(body: any, status = 200): Outcome {
  return [true, body, status];
}

export function failure(kind: string, message: string, status: number): Outcome {
  return [false, StationSource.makeError(kind, message) satisfies StationError, status];
}

/** The time `unix` (seconds since 1970), as the routes write it: ISO 8601 in UTC, to the millisecond. */
export function timestampOf(unix: number): string {
  const whole = Math.trunc(unix);
  const ms = Math.trunc(unix * 1000) % 1000;
  return new Date(whole * 1000).toISOString().slice(0, 19) + "." + String(ms).padStart(3, "0") + "Z";
}

/**
 * Runs `callback` `seconds` of recorded time from now, played at `atSpeed`,
 * on a later frame even when `seconds` is 0, so nothing answers inside the
 * call that asked.
 */
export function schedule(clock: StationClock, atSpeed: number, seconds: number, callback: () => void): void {
  clock.after(Math.max(seconds, 0) / Math.max(atSpeed, 0.001), callback);
}

/**
 * Drops the streams their apps have let go of. Godot holds them weakly and
 * drops the freed; a page cannot tell when a stream is let go, so a closed
 * one is dropped instead: nothing is ever sent to a closed stream.
 */
export function forgetFreed(streams: { state: string }[]): void {
  for (let i = streams.length - 1; i >= 0; i--) {
    if (streams[i]?.state === "closed") {
      streams.splice(i, 1);
    }
  }
}

export class SampleSource extends StationSource {
  static readonly ROOT = ROOT;
  static readonly MAX_GAP = MAX_GAP;
  static readonly HEALTH_STEP_SECONDS = HEALTH_STEP_SECONDS;
  static readonly PLAYER = PLAYER;

  /** The recorded log, a line an entry. */
  readonly logLines: string[];
  /** The terminal recording, as `readCast` splits it. */
  readonly terminalSegments: CastSegment[];

  private speedValue = 1.0;
  private readonly fleet: Dict;
  private readonly stationId: string;
  private readonly healthSeries: Dict[];
  private readonly workspace: SampleWorkspace;
  private readonly chatState: SampleChatState;
  private readonly work: SampleWork;

  // The station's process, which lifecycle changes.
  private running = true;
  private pid = 0;
  private uptime = 0;
  private healthIndex = 0;

  constructor(
    private readonly recording: SampleFiles,
    readonly clock: StationClock = new TimerClock(),
  ) {
    super();
    this.fleet = this.readJson("station.json");
    this.stationId = this.fleet.agents[0].stationId;
    this.healthSeries = this.readJson("health.json");
    this.pid = this.healthSeries[0]?.pid;
    this.uptime = this.healthSeries[0]?.uptimeSec;
    this.workspace = new SampleWorkspace(
      this.readJson("files.json"),
      this.readJson("changeset.json"),
      readText(recording, ROOT + "diff.patch"),
      (path) => recording.read(ROOT + "files/" + path),
    );
    this.logLines = readText(recording, ROOT + "logs.txt").trimEnd().split("\n");
    this.terminalSegments = readCast(readText(recording, ROOT + "terminal.cast"));
    this.chatState = new SampleChatState(this.readJson("chat.json"), clock);
    this.work = new SampleWork(this.readJson("work.json"), clock);
  }

  /** How fast the recording plays: 1 is as recorded. Tests raise it so a recorded second passes in a moment. */
  get speed(): number {
    return this.speedValue;
  }

  set speed(value: number) {
    this.speedValue = value;
    this.work.speed = value;
    this.chatState.speed = value;
  }

  protected override isLive(): boolean {
    return false;
  }

  /** Whether `stationId` is Sample station's, the only station it has. */
  hasStation(stationId: string): boolean {
    return stationId === this.stationId;
  }

  /** The Superpipeline agent that works at `stationId`, built into the recording so the Work app need not ask; empty for any other station. */
  override builtInAgentLink(stationId: string): string {
    return this.work.agentLink(stationId);
  }

  // --- Stations ---

  override listStations(): number {
    return this.answerLater(() => {
      const body = copy(this.fleet);
      const agent: Dict = body.agents[0];
      const reading = this.healthBody();
      agent.status = this.running ? "running" : "stopped";
      agent.cpuPct = reading.cpuPct;
      agent.memBytes = reading.memBytes;
      agent.uptimeSec = reading.uptimeSec;
      body.stats.running = this.running ? 1 : 0;
      this.stations.emit(copy(body.agents));
      return success(body);
    });
  }

  override health(stationId: string): number {
    return this.answerLater(() => {
      if (!this.hasStation(stationId)) {
        return this.noStation();
      }
      const body = this.healthBody();
      this.healthIndex += 1;
      if (this.running) {
        this.uptime += HEALTH_STEP_SECONDS;
      }
      return success(body);
    });
  }

  override files(stationId: string, path: string): number {
    return this.forStation(stationId, () => this.workspace.files(path));
  }

  override file(stationId: string, path: string, maxBytes: number): number {
    return this.forStation(stationId, () => this.workspace.file(path, maxBytes));
  }

  override lifecycle(stationId: string, action: string): number {
    return this.answerLater(() => {
      if (!this.hasStation(stationId)) {
        return this.noStation();
      }
      switch (action) {
        case "stop":
          this.running = false;
          break;
        case "start":
          if (!this.running) {
            this.newProcess();
          }
          break;
        case "restart":
          this.newProcess();
          break;
        default:
          return failure("failed", "Unknown lifecycle action.", 400);
      }
      return success(this.healthBody());
    });
  }

  override changesetStatus(stationId: string, base: string): number {
    return this.forStation(stationId, () => this.workspace.changesetStatus(base));
  }

  override changesetDiff(stationId: string, side: string, path: string): number {
    return this.forStation(stationId, () => this.workspace.changesetDiff(side, path));
  }

  override openLogs(stationId: string): LogsStream {
    return new SampleLogStream(this, stationId);
  }

  override openTerminal(stationId: string): TerminalStream {
    return new SampleTerminalStream(this, stationId);
  }

  override openChat(stationId: string, mode: string, _newSession = false): ChatStream {
    // While the recording's session is open this is the live source's reuse
    // path: it keeps its own mode, whatever was asked for. Once ended, a new
    // one starts in `mode`. The Chat app ends the one session before it asks
    // for a new one, so asking changes nothing here.
    if (this.hasStation(stationId) && this.chatState.session.status === "ended") {
      this.chatState.startNew(mode);
    }
    return new SampleChatStream(this, this.chatState, stationId);
  }

  override watchChat(stationId: string): ChatStream {
    // Attaches only: an ended session is not replaced, as openChat would.
    return new SampleChatStream(this, this.chatState, stationId, true);
  }

  override endChat(sessionId: string): number {
    return this.answerLater(() => this.chatState.endSession(sessionId));
  }

  // --- Work, which SampleWork keeps ---

  override boards(): number {
    return this.answerLater(() => this.work.boards());
  }

  override board(boardId: string): BoardStream {
    return new SampleBoardStream(this, this.work, boardId);
  }

  override agents(): number {
    return this.answerLater(() => this.work.agents());
  }

  override cardActivities(boardId: string, cardId: string): number {
    return this.answerLater(() => this.work.cardActivities(boardId, cardId));
  }

  override moveCard(boardId: string, cardId: string, toStage: string): number {
    return this.answerLater(() => this.work.moveCard(boardId, cardId, toStage));
  }

  override resolveGate(boardId: string, gateId: string, decision: string, comment: string): number {
    return this.answerLater(() => this.work.resolveGate(boardId, gateId, decision, comment));
  }

  override answer(boardId: string, elicitationId: string, option: string, text: string): number {
    return this.answerLater(() => this.work.answer(boardId, elicitationId, option, text));
  }

  // --- Answering later, shared with the players under sample/ ---

  /** `schedule` at this source's speed, on its clock. */
  after(seconds: number, callback: () => void): void {
    schedule(this.clock, this.speedValue, seconds, callback);
  }

  /** The time now, as the routes write it. */
  timestamp(): string {
    return timestampOf(this.clock.now());
  }

  /**
   * Answers a call on a later frame with what `compute` returns, an array of
   * [ok, body, status]. The work happens then too, as the route's would.
   */
  private answerLater(compute: () => Outcome): number {
    const callId = this.newCallId();
    this.after(0.0, () => {
      const outcome = compute();
      this.result.emit(callId, outcome[0], outcome[1], outcome[2]);
    });
    return callId;
  }

  private noStation(): Outcome {
    return failure("not_found", "Not Found", 404);
  }

  /** Answers with `compute` for Sample station, and 404 for any other. */
  private forStation(stationId: string, compute: () => Outcome): number {
    return this.answerLater(() => (this.hasStation(stationId) ? compute() : this.noStation()));
  }

  // --- The station's process ---

  private healthBody(): Dict {
    const reading: Dict = { ...this.healthSeries[this.healthIndex % this.healthSeries.length] };
    if (!this.running) {
      return {
        running: false,
        pid: null,
        cpuPct: null,
        memBytes: null,
        diskBytes: reading.diskBytes,
        uptimeSec: null,
        lastActivity: reading.lastActivity,
        note: null,
      };
    }
    reading.pid = this.pid;
    reading.uptimeSec = this.uptime;
    return reading;
  }

  private newProcess(): void {
    this.running = true;
    this.pid += 1;
    this.uptime = 0;
  }

  private readJson(name: string): any {
    return StationSource.parseJson(readText(this.recording, ROOT + name));
  }
}
