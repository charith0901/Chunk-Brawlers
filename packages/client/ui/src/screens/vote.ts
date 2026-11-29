/**
 * Vote screen: one card per `voteOptions.modeIds`, countdown to `endsAt`, live `voteTally`.
 * U-7 `hostPicks`: only the host's cards are clickable, and everyone sees the host's pick.
 */
import type { ServerMsg } from "@cb/shared";
import type { Screen, UIContext } from "../context.js";
import { h, setChildren, setText } from "../dom.js";
import { secondsLeft } from "../format.js";

export const TIMER_INTERVAL_MS = 200;
/** In host-picks votes the deadline may be far away; the timer is only shown in the last this-many seconds. */
export const HOST_PICK_TIMER_S = 60;
export const HOST_PICKS_TEXT = "The host picks the next game";

export class VoteScreen implements Screen {
  private el?: HTMLElement;
  private timerEl!: HTMLElement;
  private cardsEl!: HTMLElement;
  private titleEl!: HTMLElement;
  private noteEl!: HTMLElement;
  private cards = new Map<string, { card: HTMLButtonElement; votes: HTMLElement; bar: HTMLElement }>();
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly ctx: UIContext) {}

  mount(root: HTMLElement): void {
    this.timerEl = h("div", { class: "cb-vote-timer", attrs: { "data-cb": "timer" } });
    this.cardsEl = h("div", { class: "cb-vote-cards cb-interactive", attrs: { "data-cb": "cards" } });
    this.titleEl = h("h2", { class: "cb-title", text: "VOTE FOR THE NEXT GAME" });
    this.noteEl = h("p", { class: "cb-vote-note", attrs: { "data-cb": "vote-note", "aria-live": "polite" } });
    this.el = h("div", { class: "cb-screen cb-backdrop cb-vote", attrs: { "data-screen": "vote" } }, [
      this.titleEl,
      this.noteEl,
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
    } else if (msg.t === "lobby" && this.hostPicks()) {
      // Who the host is decides who may click.
      this.buildCards();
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

  private hostPicks(): boolean {
    return this.ctx.state.voteOptions?.hostPicks === true;
  }

  private amHost(): boolean {
    const { lobby, playerId } = this.ctx.state;
    return playerId !== undefined && lobby?.hostId === playerId;
  }

  /** Everyone can vote, except non-hosts in a host-picks vote. */
  private canVote(): boolean {
    return !this.hostPicks() || this.amHost();
  }

  /** The host's choice in a host-picks vote: own vote if host, else the (only counted) top tally entry. */
  private hostChoice(): string | undefined {
    if (this.amHost() && this.ctx.state.myVote) return this.ctx.state.myVote;
    let best: string | undefined;
    let n = 0;
    for (const [id, v] of Object.entries(this.ctx.state.voteTally)) {
      if (v > n) {
        best = id;
        n = v;
      }
    }
    return best;
  }

  private buildCards(): void {
    this.cards.clear();
    const hostPicks = this.hostPicks();
    setText(this.titleEl, hostPicks ? (this.amHost() ? "PICK THE NEXT GAME" : "THE HOST IS PICKING") : "VOTE FOR THE NEXT GAME");
    setText(this.noteEl, hostPicks ? (this.amHost() ? `${HOST_PICKS_TEXT}: that's you!` : HOST_PICKS_TEXT) : "");
    this.noteEl.hidden = !hostPicks;
    const locked = !this.canVote();
    const ids = this.ctx.state.voteOptions?.modeIds ?? [];
    setChildren(
      this.cardsEl,
      ids.map((id) => {
        const votes = h("div", { class: "cb-mode-votes", attrs: { "data-cb": "votes" } });
        const bar = h("div");
        const card = h(
          "button",
          {
            class: `cb-mode-card${locked ? " cb-locked" : ""}`,
            attrs: { type: "button", "data-mode": id, ...(locked ? { disabled: "", "aria-disabled": "true" } : {}) },
            on: { click: () => this.vote(id) },
          },
          [
            h("div", { class: "cb-mode-name", text: this.ctx.modeName(id) }),
            h("div", { class: "cb-mode-desc", text: this.ctx.modeDescription(id) }),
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
    const hostPicks = this.hostPicks();
    const pick = hostPicks ? this.hostChoice() : undefined;
    for (const [id, { card, votes, bar }] of this.cards) {
      const n = voteTally[id] ?? 0;
      const selected = hostPicks ? id === pick : id === myVote;
      if (hostPicks) {
        setText(votes, selected ? "HOST'S PICK" : "");
        bar.parentElement!.hidden = true;
      } else {
        setText(votes, `${n} vote${n === 1 ? "" : "s"}`);
        bar.style.width = `${total > 0 ? Math.round((n / total) * 100) : 0}%`;
      }
      card.classList.toggle("cb-selected", selected);
      card.classList.toggle("cb-host-pick", hostPicks && selected);
      card.setAttribute("aria-pressed", String(selected));
    }
  }

  private tick(): void {
    const endsAt = this.ctx.state.voteOptions?.endsAt;
    const left = endsAt === undefined ? undefined : secondsLeft(endsAt - this.ctx.env.now());
    const show = left !== undefined && (!this.hostPicks() || left <= HOST_PICK_TIMER_S);
    setText(this.timerEl, show ? String(left) : "");
  }

  private vote(id: string): void {
    if (!this.canVote()) return;
    this.ctx.state.myVote = id;
    this.renderTally();
    this.ctx.callbacks.onVote(id);
  }
}
