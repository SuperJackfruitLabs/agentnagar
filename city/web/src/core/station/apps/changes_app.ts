// Follows city/godot/core/station/apps/changes_app.gd.
//
// The Changes app: the station's changeset (the console's changes tab),
// read only. The branch, head and base, then each side's files, the
// uncommitted and the committed, with their insertions and deletions, and
// the chosen file's diff, its added and removed lines coloured from the
// style's palette. A long diff is placed a slice a frame (`placeText`).

import type { Dict } from "../../gd";
import type { UiTheme } from "../../ui/ui_theme";
import { Color } from "../../ui/ui_theme";
import { StationApp, TextView, TreeView, hbox, label, vbox } from "../app";
import { treeKey } from "./files_app";

/** Why the base is the base, as the changeset says. */
export const REASONS: Record<string, string> = { explicit: "as chosen", upstream: "its upstream", "default-branch": "the default branch", head: "the head" };
export const SIDES: [string, string][] = [
  ["uncommitted", "Uncommitted"],
  ["committed", "Committed"],
];
export const NO_CHANGES = "No changes";
export const SOME_FILES = "Only some files are listed.";
export const BINARY = "Binary file";
export const TRUNCATED = "Truncated";
/** The added and removed colours where a style names none: a green and a red, then darkened or lightened until they read on the style's panel. */
export const ADDED = "#2DA44E";
export const REMOVED = "#CF222E";
/** The contrast those colours reach against the panel, at least. */
export const LEGIBLE = 3.0;
/** The failure line's keys for the changeset and the diff. */
export const STATUS = "status";
export const DIFF = "diff";

/** Colours a unified diff a line at a time: added and removed lines, hunk headers, and the file headers muted. */
export class DiffHighlighter {
  added = Color.hex("#00FF00");
  removed = Color.hex("#FF0000");
  hunk = Color.hex("#0000FF");
  header = Color.hex("#808080");
  ink = Color.hex("#000000");

  colourFor(line: string): Color {
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ") || line.startsWith("index ")) {
      return this.header;
    }
    if (line.startsWith("@@")) {
      return this.hunk;
    }
    if (line.startsWith("+")) {
      return this.added;
    }
    if (line.startsWith("-")) {
      return this.removed;
    }
    return this.ink;
  }
}

export class ChangesApp extends StationApp {
  static readonly REASONS = REASONS;
  static readonly NO_CHANGES = NO_CHANGES;
  static readonly SOME_FILES = SOME_FILES;
  static readonly BINARY = BINARY;
  static readonly TRUNCATED = TRUNCATED;
  static readonly ADDED = ADDED;
  static readonly REMOVED = REMOVED;

  summary!: HTMLElement;
  tree!: TreeView;
  /** What the diff shows: the file, and a note when it was cut short or is not text. */
  note!: HTMLElement;
  diff!: TextView;
  /** The last `ChangesetStatus`. */
  status: Dict = {};

  private highlighter = new DiffHighlighter();
  /** The diff asked for last; an older answer is dropped. */
  private diffCall = 0;

  override build(): void {
    this.root.classList.add("changes-app");
    this.summary = label("Summary");
    this.summary.classList.add("wrap");
    this.root.appendChild(this.summary);
    const split = hbox("Split", 12);
    split.classList.add("split", "expand-v");
    this.tree = new TreeView("Files", "Changed files");
    this.tree.root.classList.add("changes-tree");
    this.tree.item_selected.connect(() => this.onItemSelected());
    this.ownInput(this.tree.root, (event) => this.tree.handle(treeKey(event)));
    split.appendChild(this.tree.root);
    const right = vbox("Diff", 4);
    right.classList.add("expand");
    this.note = label("Note");
    this.note.classList.add("clip", "muted");
    this.note.setAttribute("aria-live", "polite");
    right.appendChild(this.note);
    this.diff = new TextView("Text", "Diff");
    this.diff.el.classList.add("well", "expand-v", "preview");
    this.diff.colourFor = (line) => this.highlighter.colourFor(line).css();
    right.appendChild(this.diff.el);
    split.appendChild(right);
    this.root.appendChild(split);
    this.loadStatus();
  }

  override restyle(): void {
    super.restyle();
    const ui = this.ui;
    if (ui === null) {
      return;
    }
    const colours = ChangesApp.diffColours(ui);
    this.highlighter.added = colours.added;
    this.highlighter.removed = colours.removed;
    // The accent is a button colour in some styles (dark on a dark panel),
    // so the hunk headers take it only as far as it reads.
    this.highlighter.hunk = StationApp.legible(ui.colour("accent"), this.wellColour(), LEGIBLE);
    this.highlighter.header = ui.colour("ink_muted");
    this.highlighter.ink = ui.colour("ink");
    this.diff.recolour();
  }

  /** The diff's added and removed colours: the style's own `added` and `removed` where its palette names them, else a green and a red made to read on its panel. */
  static diffColours(skin: UiTheme): { added: Color; removed: Color } {
    const named: Dict = skin.spec.colours ?? {};
    const panel = skin.colour("panel").withAlpha(1);
    const pick = (name: string, fallback: string): Color => (name in named ? skin.colour(name) : StationApp.legible(Color.hex(fallback), panel, LEGIBLE));
    return { added: pick("added", ADDED), removed: pick("removed", REMOVED) };
  }

  /** The colour diff line `index` is drawn in. */
  lineColour(index: number): Color {
    return this.highlighter.colourFor(this.diff.line(index));
  }

  // ---- The changeset ----

  /** Asks for the changeset against the station's default base. */
  loadStatus(): void {
    this.request(this.source.changesetStatus(this.stationId(), ""), (ok, body, status) => this.onStatus(ok, body, status));
  }

  private onStatus(ok: boolean, body: any, _status: number): void {
    if (!ok) {
      this.showError(body !== null && typeof body === "object" ? body : {}, () => this.loadStatus(), STATUS);
      return;
    }
    this.clearError(STATUS);
    this.status = body !== null && typeof body === "object" ? body : {};
    this.summary.textContent = ChangesApp.describe(this.status);
    this.fillTree();
    // The first changed file's diff, so the app opens onto something.
    for (const [side] of SIDES) {
      const files: Dict[] = this.status[side]?.files ?? [];
      if (files.length > 0) {
        this.selectFile(side, String(files[0].path));
        return;
      }
    }
    this.note.textContent = NO_CHANGES;
    this.placeText(this.diff, "");
  }

  /** The branch, head and base in one line: "Branch count-tabs · head 48b0821 · base origin/main at c305097, its upstream". */
  static describe(changeset: Dict): string {
    const repo: Dict = changeset.repo ?? {};
    const base: Dict = changeset.base ?? {};
    const head = String(repo.head ?? "").slice(0, 7);
    const parts: string[] = [];
    if (repo.detached === true) {
      parts.push(`Detached at ${head}`);
    } else {
      parts.push(`Branch ${String(repo.branch ?? "")}`);
      parts.push(`head ${head}`);
    }
    const reason = String(REASONS[String(base.reason ?? "")] ?? base.reason ?? "");
    parts.push(`base ${String(base.ref ?? "")} at ${String(base.sha ?? "").slice(0, 7)}, ${reason}`);
    let line = parts.join(" · ");
    if (changeset.truncatedFiles === true) {
      line += ". " + SOME_FILES;
    }
    return line;
  }

  /** Two sections, the uncommitted and the committed, each file under its side with its insertions and deletions. */
  private fillTree(): void {
    this.tree.clear();
    const top = this.tree.createItem();
    for (const [side, name] of SIDES) {
      const changes: Dict = this.status[side] ?? {};
      const files: Dict[] = changes.files ?? [];
      let heading = `${name} · ${files.length} ${files.length === 1 ? "file" : "files"} · +${Math.trunc(Number(changes.insertions ?? 0))} −${Math.trunc(Number(changes.deletions ?? 0))}`;
      const commits: unknown[] = changes.commits ?? [];
      if (commits.length > 0) {
        heading += ` · ${commits.length} ${commits.length === 1 ? "commit" : "commits"}`;
      }
      const section = this.tree.createItem(top);
      section.setText(heading);
      section.selectable = false;
      section.row.classList.add("tree-section");
      section.setMeta("side", side);
      for (const changed of files) {
        const item = this.tree.createItem(section);
        item.setText(ChangesApp.fileLine(changed));
        item.setMeta("side", side);
        item.setMeta("path", String(changed.path));
      }
    }
  }

  /** One file as listed: its path (from its old one, when renamed), and its insertions and deletions, or that it is binary. */
  static fileLine(changed: Dict): string {
    let path = String(changed.path);
    if (changed.oldPath !== null && changed.oldPath !== undefined && String(changed.oldPath) !== path) {
      path = `${changed.oldPath} → ${path}`;
    }
    if (changed.binary === true) {
      return `${path}  binary`;
    }
    return `${path}  +${Math.trunc(Number(changed.insertions ?? 0))} −${Math.trunc(Number(changed.deletions ?? 0))}`;
  }

  /** The files listed on `side` ("uncommitted" or "committed"), as shown. */
  listed(side: string): string[] {
    const top = this.tree.getRoot();
    if (top === null) {
      return [];
    }
    for (const section of top.children) {
      if (section.getMeta("side", "") === side) {
        return section.children.map((item) => item.getText());
      }
    }
    return [];
  }

  private onItemSelected(): void {
    const item = this.tree.getSelected();
    if (item !== null && item.hasMeta("path")) {
      this.selectFile(String(item.getMeta("side")), String(item.getMeta("path")));
    }
  }

  // ---- The diff ----

  /** Shows the diff of `path` on `side`. */
  selectFile(side: string, path: string): void {
    this.note.textContent = path;
    const call = this.source.changesetDiff(this.stationId(), side, path);
    this.diffCall = call;
    this.request(call, (ok, body, status) => this.onDiff(ok, body, status, side, path, call));
  }

  private onDiff(ok: boolean, body: any, _status: number, side: string, path: string, callId: number): void {
    if (callId !== this.diffCall) {
      return;
    }
    if (!ok) {
      this.showError(body !== null && typeof body === "object" ? body : {}, () => this.selectFile(side, path), DIFF);
      return;
    }
    this.clearError(DIFF);
    const answer: Dict = body !== null && typeof body === "object" ? body : {};
    if (answer.binary === true) {
      this.diff.visible = false;
      this.placeText(this.diff, "");
      this.note.textContent = `${path} · ${BINARY}`;
      return;
    }
    this.diff.visible = true;
    this.placeText(this.diff, String(answer.content ?? ""));
    this.note.textContent = path + (answer.truncated === true ? " · " + TRUNCATED : "");
  }
}
