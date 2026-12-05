// Follows city/godot/core/station/apps/work/work_card_row.gd.
//
// One of the agent's cards in the Work app: its title (which selects it),
// its state, a menu to move it, its pending gate's decisions, its open
// question, what became of the last gate or question it showed, and, while
// selected, its activity. The row stays while the card shows, so a comment
// or an answer being typed survives the board's events.
//
// In the page the row is an item of its stage's list, labelled by its
// title; the move menu is a list (`<select>`) of the stages, and an
// option of the question a toggle button that says whether it is pressed.

import type { Dict } from "../../../gd";
import { h } from "../../../ui/screen";
import { TextView, capitalize, hbox, label, lineEdit, vbox } from "../../app";
import type { WorkApp } from "../work_app";
import { find } from "./work_board_state";

/** What became of a gate the row showed, by its decision. */
export const OUTCOMES: Record<string, string> = { approve: "Approved", request_changes: "Changes requested", reject: "Rejected" };
export const ANSWERED = "Answered";
export const GATE_CANCELLED = "Gate cancelled";
export const QUESTION_CANCELLED = "Question cancelled";
export const MOVE = "Move";
export const ANSWER = "Answer";
export const COMMENT_HINT = "Comment (optional)";
export const ANSWER_HINT = "Your answer";
/** A card's state as the chip says it; another state is shown capitalised. */
export const STATE_WORDS: Record<string, string> = {
  submitted: "Submitted",
  working: "Working",
  "input-required": "Input required",
  "auth-required": "Sign-in required",
  completed: "Completed",
  rejected: "Rejected",
  failed: "Failed",
  canceled: "Cancelled",
  cancelled: "Cancelled",
};
/** The gate's decisions, in the order offered, and their buttons' words. */
export const DECISIONS: [string, string][] = [
  ["approve", "Approve"],
  ["request_changes", "Request changes"],
  ["reject", "Reject"],
];

export class WorkCardRow {
  static readonly OUTCOMES = OUTCOMES;
  static readonly STATE_WORDS = STATE_WORDS;
  static readonly DECISIONS = DECISIONS;

  /** The row's element: an item of its stage's list. */
  readonly root: HTMLElement;
  readonly app: WorkApp;
  readonly boardId: string;
  readonly cardId: string;
  titleButton: HTMLButtonElement;
  stateChip: HTMLElement;
  moveMenu: HTMLSelectElement;
  /** What became of the last gate or question the row showed. */
  outcomeLabel: HTMLElement;
  gateBox: HTMLElement;
  gateLabel: HTMLElement;
  gateComment: HTMLInputElement;
  /** The decision buttons, by decision. */
  decisionButtons: Record<string, HTMLButtonElement> = {};
  questionBox: HTMLElement;
  questionLabel: HTMLElement;
  optionsBox: HTMLElement;
  /** The option buttons, by option name. */
  optionButtons: Record<string, HTMLButtonElement> = {};
  answerField: HTMLInputElement;
  answerButton: HTMLButtonElement;
  activity: TextView;
  /** The stage the card stands in (Godot's `stage` meta). */
  stage = "";

  /** The stages the menu offers, in its order, and what it was built from. */
  private stages: string[] = [];
  private menuBuiltFrom = "";
  private gate: Dict = {};
  private question: Dict = {};
  /** The chosen option's name, or "". */
  private chosen = "";
  /** Whether a decision or an answer is on its way. */
  private deciding = false;
  private answering = false;
  /** What the row was last shown from, so an unchanged card costs nothing. */
  private shownFrom = "";

  constructor(ownerApp: WorkApp, board: string, card: string) {
    this.app = ownerApp;
    this.boardId = board;
    this.cardId = card;
    this.root = h("li", "card-row well");
    this.root.dataset.name = "Card";
    const box = vbox("Box", 6);
    const top = hbox("Top", 12);
    this.titleButton = this.app.makeButton("Title", "", () => this.app.select(this.boardId, this.cardId));
    this.app.inkButton(this.titleButton);
    this.titleButton.classList.add("expand", "clip", "align-left");
    this.titleButton.id = `card-${Math.random().toString(36).slice(2)}`;
    this.root.setAttribute("aria-labelledby", this.titleButton.id);
    top.appendChild(this.titleButton);
    this.stateChip = label("State");
    this.stateChip.classList.add("muted-chip");
    top.appendChild(this.stateChip);
    this.moveMenu = document.createElement("select");
    this.moveMenu.name = "Move";
    this.moveMenu.classList.add("menu-button", "flat");
    this.moveMenu.setAttribute("aria-label", MOVE);
    this.moveMenu.hidden = this.app.readOnly;
    this.moveMenu.addEventListener("change", () => {
      const index = Number(this.moveMenu.value);
      this.moveMenu.value = "";
      if (Number.isInteger(index) && index >= 0 && index < this.stages.length) {
        this.moveTo(this.stages[index]);
      }
    });
    top.appendChild(this.moveMenu);
    box.appendChild(top);

    this.outcomeLabel = label("Outcome");
    this.outcomeLabel.classList.add("muted-chip");
    this.outcomeLabel.hidden = true;
    box.appendChild(this.outcomeLabel);

    this.gateBox = vbox("Gate", 4);
    this.gateLabel = label("GateLabel");
    this.gateLabel.classList.add("wrap");
    this.gateBox.appendChild(this.gateLabel);
    this.gateComment = lineEdit("Comment", COMMENT_HINT);
    this.gateComment.hidden = this.app.readOnly;
    this.gateBox.appendChild(this.gateComment);
    const decisions = hbox("Decisions", 12);
    decisions.hidden = this.app.readOnly;
    for (const [decision, words] of DECISIONS) {
      const b = this.app.makeButton(capitalize(decision).replaceAll(" ", ""), words, () => this.decide(decision));
      this.decisionButtons[decision] = b;
      decisions.appendChild(b);
    }
    this.gateBox.appendChild(decisions);
    this.gateBox.hidden = true;
    box.appendChild(this.gateBox);

    this.questionBox = vbox("Question", 4);
    this.questionLabel = label("QuestionLabel");
    this.questionLabel.classList.add("wrap");
    this.questionBox.appendChild(this.questionLabel);
    this.optionsBox = h("div", "flow");
    this.optionsBox.style.columnGap = "12px";
    this.questionBox.appendChild(this.optionsBox);
    this.answerField = lineEdit("AnswerText", ANSWER_HINT);
    this.answerField.addEventListener("input", () => this.refreshAnswer());
    this.answerField.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        this.submitAnswer();
      }
    });
    this.questionBox.appendChild(this.answerField);
    this.answerButton = this.app.makeButton("Answer", ANSWER, () => this.submitAnswer());
    this.answerButton.classList.add("shrink");
    this.questionBox.appendChild(this.answerButton);
    this.questionBox.hidden = true;
    box.appendChild(this.questionBox);

    this.activity = new TextView("Activity", "Activity");
    this.activity.el.classList.add("activity", "well");
    this.activity.visible = false;
    box.appendChild(this.activity.el);
    this.root.appendChild(box);
  }

  restyle(ownerApp: WorkApp): void {
    const skin = ownerApp.ui;
    if (skin === null) {
      return;
    }
    this.root.style.setProperty("--card-text", `${skin.fontSize(ownerApp.textSize() - 2)}px`);
    for (const b of this.root.querySelectorAll<HTMLButtonElement>("button")) {
      b.style.minHeight = `${skin.buttonHeight()}px`;
    }
  }

  /**
   * Shows `card` as it now stands, with its pending gate and open question
   * ({} for none), among `stages`, on the board `state`: what became of a
   * gate or question that has gone is looked up there.
   */
  refresh(card: Dict, gate: Dict, question: Dict, stages: Dict[], state: Dict): void {
    const shownFrom = JSON.stringify([card, gate, question, stages]);
    if (shownFrom === this.shownFrom) {
      return;
    }
    this.shownFrom = shownFrom;
    this.titleButton.textContent = String(card.title ?? this.cardId);
    const cardState = String(card.state ?? "");
    this.stateChip.textContent = STATE_WORDS[cardState] ?? capitalize(cardState);
    const here = String(card.currentStageKey ?? "");
    this.stage = here;
    this.refreshMenu(here, stages);
    let outcome = "";
    if (Object.keys(gate).length === 0 && Object.keys(this.gate).length > 0) {
      outcome = WorkCardRow.gateOutcome(find(state.gates ?? [], String(this.gate.id)));
    }
    if (Object.keys(question).length === 0 && Object.keys(this.question).length > 0) {
      outcome = WorkCardRow.questionOutcome(find(state.elicitations ?? [], String(this.question.id)));
    }
    if (outcome !== "") {
      this.outcomeLabel.textContent = outcome;
    }
    this.outcomeLabel.hidden = !((this.outcomeLabel.textContent ?? "") !== "" && Object.keys(gate).length === 0 && Object.keys(question).length === 0);
    if (String(gate.id ?? "") !== String(this.gate.id ?? "")) {
      this.gateComment.value = "";
    }
    this.gate = gate;
    this.gateBox.hidden = Object.keys(gate).length === 0;
    if (Object.keys(gate).length > 0) {
      this.gateLabel.textContent = `Waiting for your decision at ${WorkCardRow.stageName(stages, String(gate.stageKey ?? here))}.`;
    }
    if (String(question.id ?? "") !== String(this.question.id ?? "")) {
      this.showQuestion(question);
    }
    this.question = question;
    this.questionBox.hidden = Object.keys(question).length === 0;
  }

  /** Rebuilds the move menu only when its stages or the card's changed. */
  private refreshMenu(here: string, stages: Dict[]): void {
    let builtFrom = here;
    for (const stage of stages) {
      builtFrom += `|${stage.key ?? ""}=${stage.name ?? ""}`;
    }
    if (builtFrom === this.menuBuiltFrom) {
      return;
    }
    this.menuBuiltFrom = builtFrom;
    this.stages = [];
    this.moveMenu.textContent = "";
    const heading = document.createElement("option");
    heading.value = "";
    heading.textContent = MOVE;
    heading.hidden = true;
    this.moveMenu.appendChild(heading);
    for (const stage of stages) {
      const key = String(stage.key ?? "");
      if (key !== here) {
        const o = document.createElement("option");
        o.value = String(this.stages.length);
        o.textContent = String(stage.name ?? key);
        this.moveMenu.appendChild(o);
        this.stages.push(key);
      }
    }
    this.moveMenu.value = "";
  }

  private static gateOutcome(gate: Dict): string {
    switch (String(gate.status ?? "")) {
      case "resolved":
        return OUTCOMES[String(gate.decision ?? "")] ?? "Decided";
      case "cancelled":
        return GATE_CANCELLED;
      default:
        return "";
    }
  }

  private static questionOutcome(question: Dict): string {
    switch (String(question.status ?? "")) {
      case "answered":
        return ANSWERED;
      case "cancelled":
        return QUESTION_CANCELLED;
      default:
        return "";
    }
  }

  /** The stages the card can move to, in order. */
  moveTargets(): string[] {
    return [...this.stages];
  }

  moveTo(stageKey: string): void {
    this.app.move(this.boardId, this.cardId, stageKey);
  }

  private decide(decision: string): void {
    if (Object.keys(this.gate).length === 0 || this.deciding) {
      return;
    }
    this.app.decide(this.boardId, this.cardId, String(this.gate.id), decision);
  }

  /** The decision buttons wait while a decision is on its way. */
  setDeciding(deciding: boolean): void {
    this.deciding = deciding;
    for (const b of Object.values(this.decisionButtons)) {
      b.disabled = deciding;
    }
  }

  /** The answer waits while it is on its way. */
  setAnswering(answering: boolean): void {
    this.answering = answering;
    this.refreshAnswer();
  }

  private showQuestion(question: Dict): void {
    this.optionsBox.textContent = "";
    this.optionButtons = {};
    this.chosen = "";
    this.answerField.value = "";
    this.questionLabel.textContent = String(question.question ?? "");
    const options: unknown = question.options ?? [];
    for (const option of Array.isArray(options) ? options : []) {
      if (option === null || typeof option !== "object" || Array.isArray(option)) {
        continue;
      }
      const optionName = String(option.name ?? "");
      const b = this.app.makeButton("Option_" + optionName, String(option.title ?? optionName), () => this.choose(optionName));
      b.setAttribute("aria-pressed", "false");
      b.disabled = this.app.readOnly;
      if (this.app.ui !== null) {
        b.style.minHeight = `${this.app.ui.buttonHeight()}px`;
      }
      b.dataset.interactive = String(option.interactive === true);
      this.optionButtons[optionName] = b;
      this.optionsBox.appendChild(b);
    }
    this.refreshAnswer();
  }

  private choose(optionName: string): void {
    if (this.app.readOnly) {
      return;
    }
    this.chosen = optionName;
    for (const [key, b] of Object.entries(this.optionButtons)) {
      b.setAttribute("aria-pressed", String(key === optionName));
    }
    this.refreshAnswer();
  }

  /** Whether the answer needs text: with no options, or with an interactive option chosen. */
  private needsText(): boolean {
    if (Object.keys(this.optionButtons).length === 0) {
      return true;
    }
    return this.chosen !== "" && this.optionButtons[this.chosen]?.dataset.interactive === "true";
  }

  private refreshAnswer(): void {
    this.answerField.hidden = !(this.needsText() && !this.app.readOnly);
    this.answerButton.hidden = this.app.readOnly;
    let ready = this.chosen !== "" || Object.keys(this.optionButtons).length === 0;
    if (this.needsText()) {
      ready = ready && this.answerField.value.trim() !== "";
    }
    this.answerButton.disabled = this.answering || !ready;
  }

  /** Sends the answer: the text alone, the option alone, or both. */
  submitAnswer(): void {
    if (this.app.readOnly || Object.keys(this.question).length === 0 || this.answering) {
      return;
    }
    if (Object.keys(this.optionButtons).length > 0 && this.chosen === "") {
      return;
    }
    const text = this.needsText() ? this.answerField.value.trim() : "";
    if (this.needsText() && text === "") {
      return;
    }
    this.app.answerQuestion(this.boardId, this.cardId, String(this.question.id), this.chosen, text);
  }

  private static stageName(stages: Dict[], key: string): string {
    for (const stage of stages) {
      if (String(stage.key ?? "") === key) {
        return String(stage.name ?? key);
      }
    }
    return key;
  }
}
