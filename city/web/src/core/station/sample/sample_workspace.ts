// Follows city/godot/core/station/sample/sample_workspace.gd.
//
// Sample station's workspace: the recorded listings, files, changeset and
// diff, answered as AgentPod's file and changeset routes answer. Each method
// returns [ok, body, status]; `SampleSource` checks the station first. It is
// read-only, as the routes the apps use are.
//
// Godot reads each recorded file from its project when asked; here the source
// gives a reader over the files it fetched (`readFile`, by the path relative
// to the recorded workspace).

import type { Dict } from "../../gd";
import { StationSource } from "../source";
import { copy, failure, success } from "../sample_source";
import type { Outcome } from "../sample_source";

export class SampleWorkspace {
  /** The node's own file-read limit, used when a read asks for none, and the hub's cap on any read. */
  static readonly NODE_READ_LIMIT = 1 << 20;
  static readonly HUB_READ_LIMIT = 8 << 20;

  /** Each file's section of the patch, by path. */
  private readonly diffSections: Map<string, string>;

  constructor(
    private readonly listings: Dict,
    private readonly changeset: Dict,
    patch: string,
    private readonly readFile: (path: string) => Uint8Array | null,
  ) {
    this.diffSections = SampleWorkspace.splitDiff(patch);
  }

  files(path: string): Outcome {
    const listing = this.listings[SampleWorkspace.cleanPath(path)];
    if (listing === undefined || listing === null) {
      return this.nodeFailed("no such directory");
    }
    return success(copy(listing));
  }

  file(path: string, maxBytes: number): Outcome {
    const clean = SampleWorkspace.cleanPath(path);
    // Only a file the recording lists is read, so no path can reach outside
    // the recorded workspace.
    if (!this.isListedFile(clean)) {
      return this.nodeFailed("no such file");
    }
    const content = this.readFile(clean) ?? new Uint8Array();
    const limit = maxBytes <= 0 ? SampleWorkspace.NODE_READ_LIMIT : Math.min(maxBytes, SampleWorkspace.HUB_READ_LIMIT);
    const truncated = content.length > limit;
    if (!StationSource.isUtf8(content)) {
      return success({ bytes: content.slice(0, limit), truncated });
    }
    // Cut at a character's start, so a truncated text is still text.
    let end = Math.min(limit, content.length);
    while (truncated && end > 0 && ((content[end] as number) & 0xc0) === 0x80) {
      end -= 1;
    }
    return success({ text: new TextDecoder().decode(content.slice(0, end)), truncated });
  }

  changesetStatus(base: string): Outcome {
    const body = copy(this.changeset);
    if (base === "") {
      return success(body);
    }
    if (base !== body.base.ref) {
      return this.nodeFailed("unknown base ref");
    }
    body.base.reason = "explicit";
    return success(body);
  }

  changesetDiff(side: string, path: string): Outcome {
    if (!["uncommitted", "committed"].includes(side)) {
      return failure("failed", "Invalid side.", 400);
    }
    let content = "";
    for (const changed of this.changeset[side].files as Dict[]) {
      if (path === "" || changed.path === path) {
        content += this.diffSections.get(changed.path) ?? "";
      }
    }
    return success({ content, truncated: false, binary: false });
  }

  /** A failure the node reports: the hub answers any of them with 502. */
  private nodeFailed(message: string): Outcome {
    return failure("failed", message, 502);
  }

  /** `path` as the recording's listings name it: no leading "./", no trailing "/", and "." for the workspace itself. */
  private static cleanPath(path: string): string {
    let clean = path.replace(/^[\u0000- ]+|[\u0000- ]+$/g, "");
    while (clean.startsWith("./")) {
      clean = clean.slice(2);
    }
    while (clean.endsWith("/")) {
      clean = clean.slice(0, -1);
    }
    return clean === "" ? "." : clean;
  }

  private isListedFile(path: string): boolean {
    const slash = path.lastIndexOf("/");
    const parent = slash < 0 ? "" : path.slice(0, slash);
    for (const entry of (this.listings[parent === "" ? "." : parent] ?? []) as Dict[]) {
      if (entry.path === path && entry.type === "file") {
        return true;
      }
    }
    return false;
  }

  /** Splits a patch into each file's section, keyed by its new path. */
  private static splitDiff(patch: string): Map<string, string> {
    const sections = new Map<string, string>();
    let path = "";
    for (const line of patch.split("\n")) {
      if (line.startsWith("diff --git ")) {
        path = line.split(" b/")[1] ?? "";
        sections.set(path, "");
      }
      if (path !== "") {
        sections.set(path, (sections.get(path) ?? "") + line + "\n");
      }
    }
    // The split added a newline after the patch's own last one.
    if (path !== "") {
      const last = sections.get(path) ?? "";
      sections.set(path, last.endsWith("\n") ? last.slice(0, -1) : last);
    }
    return sections;
  }
}
