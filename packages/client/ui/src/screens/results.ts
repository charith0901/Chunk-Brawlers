/** Round results (from roundEnd) and match end (from matchEnd, with podium + crown). */
import type { ServerMsg } from "@cb/shared";
import type { Screen, UIContext } from "../context.js";
import { h, setChildren, setText } from "../dom.js";
import { CROWN, ordinal } from "../format.js";

function placementRow(ctx: UIContext, index: number, id: string, gained: string, total?: string): HTMLLIElement {
  return h("li", { class: `cb-placement${id === ctx.state.playerId ? " cb-me" : ""}`, attrs: { "data-player": id } }, [
    h("span", { class: "cb-place", text: ordinal(index) }),
    h("span", { class: "cb-player-name", text: ctx.name(id) }),
    h("span", { class: "cb-gain", text: gained, attrs: { "data-cb": "points" } }),
    h("span", { class: "cb-total", text: total ?? "" }),
  ]);
}

export class ResultsScreen implements Screen {
  private el?: HTMLElement;
  private titleEl!: HTMLElement;
  private list!: HTMLOListElement;

  constructor(private readonly ctx: UIContext) {}

  mount(root: HTMLElement): void {
    this.titleEl = h("p", { class: "cb-subtitle", attrs: { "data-cb": "subtitle" } });
    this.list = h("ol", { class: "cb-placements", attrs: { "data-cb": "placements" } });
    this.el = h("div", { class: "cb-screen cb-backdrop cb-results", attrs: { "data-screen": "results" } }, [
      h("div", { class: "cb-card cb-interactive" }, [h("h2", { class: "cb-title", text: "ROUND OVER" }), this.titleEl, this.list]),
    ]);
    root.append(this.el);
    this.render();
  }

  update(msg: ServerMsg): void {
    if (msg.t === "roundEnd" || msg.t === "lobby") this.render();
  }

  unmount(): void {
    this.el?.remove();
    this.el = undefined;
  }

  private render(): void {
    if (!this.el) return;
    const { roundEnd, round, lobby } = this.ctx.state;
    const parts: string[] = [];
    if (round) parts.push(this.ctx.modeName(round.modeId));
    if (lobby && lobby.round > 0) parts.push(`Round ${lobby.round}/${lobby.totalRounds}`);
    setText(this.titleEl, parts.join(" - "));
    const placements = roundEnd?.placements ?? [];
    setChildren(
      this.list,
      placements.map((id, i) => placementRow(this.ctx, i, id, `+${roundEnd?.points[id] ?? 0}`)),
    );
  }
}

export class MatchEndScreen implements Screen {
  private el?: HTMLElement;
  private podium!: HTMLElement;
  private list!: HTMLOListElement;
  private winnerEl!: HTMLElement;

  constructor(private readonly ctx: UIContext) {}

  mount(root: HTMLElement): void {
    this.winnerEl = h("p", { class: "cb-subtitle", attrs: { "data-cb": "winner" } });
    this.podium = h("div", { class: "cb-podium", attrs: { "data-cb": "podium" } });
    this.list = h("ol", { class: "cb-placements", attrs: { "data-cb": "placements" } });
    this.el = h("div", { class: "cb-screen cb-backdrop cb-results cb-matchend", attrs: { "data-screen": "matchEnd" } }, [
      h("div", { class: "cb-card cb-interactive" }, [h("h2", { class: "cb-title", text: "MATCH OVER" }), this.winnerEl, this.podium, this.list]),
    ]);
    root.append(this.el);
    this.render();
  }

  update(msg: ServerMsg): void {
    if (msg.t === "matchEnd" || msg.t === "lobby") this.render();
  }

  unmount(): void {
    this.el?.remove();
    this.el = undefined;
  }

  private render(): void {
    if (!this.el) return;
    // Stable sort: server order breaks ties.
    const standings = [...(this.ctx.state.matchEnd?.standings ?? [])].sort((a, b) => b.points - a.points);
    const winner = standings[0];
    setText(this.winnerEl, winner ? `${this.ctx.name(winner.id)} wins the crown!` : "");

    // Podium order on screen: 2nd, 1st, 3rd.
    const steps = [1, 0, 2]
      .map((i) => ({ i, s: standings[i] }))
      .filter((x): x is { i: number; s: { id: string; points: number } } => x.s !== undefined)
      .map(({ i, s }) =>
        h("div", { class: `cb-step cb-step-${i + 1}`, attrs: { "data-player": s.id, "data-place": String(i + 1) } }, [
          i === 0 && h("span", { class: "cb-crown", text: CROWN, attrs: { "data-cb": "crown" } }),
          h("span", { class: "cb-step-name", text: this.ctx.name(s.id) }),
          h("span", { class: "cb-muted", text: `${s.points} pts` }),
          h("div", { class: "cb-step-block", text: String(i + 1) }),
        ]),
      );
    setChildren(this.podium, steps);
    setChildren(this.list, standings.map((s, i) => placementRow(this.ctx, i, s.id, `${s.points} pts`)));
  }
}
