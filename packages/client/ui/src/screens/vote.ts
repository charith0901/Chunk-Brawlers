/** Vote screen: one card per `voteOptions.modeIds`, countdown to `endsAt`, live `voteTally`. */
import type { ServerMsg } from "@cb/shared";
import type { Screen, UIContext } from "../context.js";
import { h, setChildren, setText } from "../dom.js";
import { modeDescription, modeName, secondsLeft } from "../format.js";

export const TIMER_INTERVAL_MS = 200;

export class VoteScreen implements Screen {
  private el?: HTMLElement;
  private timerEl!: HTMLElement;
  private cardsEl!: HTMLElement;
  private cards = new Map<string, { card: HTMLButtonElement; votes: HTMLElement; bar: HTMLElement }>();
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly ctx: UIContext) {}

  mount(root: HTMLElement): void {
    this.timerEl = h("div", { class: "cb-vote-timer", attrs: { "data-cb": "timer" } });
    this.cardsEl = h("div", { class: "cb-vote-cards cb-interactive", attrs: { "data-cb": "cards" } });
    this.el = h("div", { class: "cb-screen cb-backdrop cb-vote", attrs: { "data-screen": "vote" } }, [
      h("h2", { class: "cb-title", text: "VOTE FOR THE NEXT GAME" }),
      this.timerEl,
      this.cardsEl,
    ]);
    root.append(this.el);
    this.buildCards();
    this.renderTally();
    this.tick();
    this.timer = setInterval(() => this.tick(), TIMER_INTERVAL_MS);
  }

  update(msg: ServerMsg): void {
    if (!this.el) return;
    if (msg.t === "voteOptions") {
      this.buildCards();
      this.renderTally();
      this.tick();
    } else if (msg.t === "voteTally") {
      this.renderTally();
    }
  }

  unmount(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    this.el?.remove();
    this.el = undefined;
    this.cards.clear();
  }

  private buildCards(): void {
    this.cards.clear();
    const ids = this.ctx.state.voteOptions?.modeIds ?? [];
    setChildren(
      this.cardsEl,
      ids.map((id) => {
        const votes = h("div", { class: "cb-mode-votes", attrs: { "data-cb": "votes" } });
        const bar = h("div");
        const card = h(
          "button",
          { class: "cb-mode-card", attrs: { type: "button", "data-mode": id }, on: { click: () => this.vote(id) } },
          [
            h("div", { class: "cb-mode-name", text: modeName(id) }),
            h("div", { class: "cb-mode-desc", text: modeDescription(id) }),
            votes,
            h("div", { class: "cb-vote-bar" }, [bar]),
          ],
        );
        this.cards.set(id, { card, votes, bar });
        return card;
      }),
    );
  }

  private renderTally(): void {
    const { voteTally, myVote } = this.ctx.state;
    const total = Object.values(voteTally).reduce((a, b) => a + b, 0);
    for (const [id, { card, votes, bar }] of this.cards) {
      const n = voteTally[id] ?? 0;
      setText(votes, `${n} vote${n === 1 ? "" : "s"}`);
      bar.style.width = `${total > 0 ? Math.round((n / total) * 100) : 0}%`;
      card.classList.toggle("cb-selected", id === myVote);
      card.setAttribute("aria-pressed", String(id === myVote));
    }
  }

  private tick(): void {
    const endsAt = this.ctx.state.voteOptions?.endsAt;
    setText(this.timerEl, endsAt === undefined ? "" : String(secondsLeft(endsAt - this.ctx.env.now())));
  }

  private vote(id: string): void {
    this.ctx.state.myVote = id;
    this.renderTally();
    this.ctx.callbacks.onVote(id);
  }
}
