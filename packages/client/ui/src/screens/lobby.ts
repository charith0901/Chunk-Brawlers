/** U-2 Lobby: player list with ready state, host crown, round x/N, invite link, Ready toggle. */
import type { ServerMsg } from "@cb/shared";
import type { Screen, UIContext } from "../context.js";
import { h, setChildren, setText } from "../dom.js";
import { CROWN, inviteLink, skinColor } from "../format.js";

export class LobbyScreen implements Screen {
  private el?: HTMLElement;
  private list!: HTMLUListElement;
  private roundEl!: HTMLElement;
  private linkEl!: HTMLElement;
  private copyBtn!: HTMLButtonElement;
  private readyBtn!: HTMLButtonElement;
  private countEl!: HTMLElement;

  constructor(private readonly ctx: UIContext) {}

  mount(root: HTMLElement): void {
    this.list = h("ul", { class: "cb-players", attrs: { "data-cb": "players" } });
    this.roundEl = h("div", { class: "cb-round", attrs: { "data-cb": "round" } });
    this.countEl = h("div", { class: "cb-muted", attrs: { "data-cb": "count", style: "font-size:14px;margin-bottom:6px" } });
    this.linkEl = h("div", { class: "cb-invite-link", attrs: { "data-cb": "invite" } });
    this.copyBtn = h("button", { class: "cb-btn cb-btn-small", text: "Copy", attrs: { type: "button", "data-cb": "copy" }, on: { click: () => void this.copy() } });
    this.readyBtn = h("button", { class: "cb-btn cb-ready-btn", attrs: { type: "button", "data-cb": "ready" }, on: { click: () => this.toggleReady() } });

    this.el = h("div", { class: "cb-screen cb-lobby", attrs: { "data-screen": "lobby" } }, [
      h("div", { class: "cb-card cb-interactive" }, [
        h("h2", { class: "cb-title", text: "LOBBY", attrs: { style: "font-size:32px" } }),
        this.roundEl,
        h("div", { class: "cb-invite" }, [this.linkEl, this.copyBtn]),
        this.countEl,
        this.list,
        this.readyBtn,
        h("p", { class: "cb-muted", text: "Brawl on the hub while you wait!", attrs: { style: "font-size:13px;text-align:center;margin:10px 0 0" } }),
      ]),
    ]);
    root.append(this.el);
    this.render();
  }

  update(msg: ServerMsg): void {
    if (msg.t === "lobby" || msg.t === "welcome") this.render();
  }

  unmount(): void {
    this.el?.remove();
    this.el = undefined;
  }

  private myReady(): boolean {
    const { lobby, playerId } = this.ctx.state;
    return lobby?.players.find((p) => p.id === playerId)?.ready ?? false;
  }

  private link(): string | undefined {
    const code = this.ctx.state.roomCode;
    return code ? inviteLink(this.ctx.env.href(), code) : undefined;
  }

  private render(): void {
    if (!this.el) return;
    const { lobby, playerId } = this.ctx.state;
    const players = lobby?.players ?? [];

    const round = lobby?.round ?? 0;
    const total = lobby?.totalRounds ?? 5;
    setText(this.roundEl, round > 0 ? `Round ${Math.min(round, total)}/${total}` : `Best of ${total} rounds`);

    const link = this.link();
    setText(this.linkEl, link ?? "Waiting for room code...");
    this.copyBtn.disabled = !link;

    const ready = players.filter((p) => p.ready).length;
    setText(this.countEl, `${ready}/${players.length} ready`);

    setChildren(
      this.list,
      players.map((p) => {
        const isHost = p.id === lobby?.hostId;
        return h("li", { class: `cb-player${p.id === playerId ? " cb-me" : ""}`, attrs: { "data-player": p.id } }, [
          h("span", { class: "cb-swatch", attrs: { style: `background:${skinColor(p.skin)}` } }),
          h("span", { class: "cb-player-name", text: p.name + (p.id === playerId ? " (you)" : "") }),
          isHost && h("span", { class: "cb-crown", text: CROWN, attrs: { title: "Host", "data-cb": "host" } }),
          p.points > 0 && h("span", { class: "cb-muted", text: `${p.points} pts` }),
          h("span", {
            class: `cb-pill ${p.ready ? "cb-pill-ready" : "cb-pill-wait"}`,
            text: p.ready ? "READY" : "...",
            attrs: { "data-ready": String(p.ready) },
          }),
        ]);
      }),
    );

    const me = this.myReady();
    setText(this.readyBtn, me ? "Ready!" : "Ready up");
    this.readyBtn.classList.toggle("cb-is-ready", me);
    this.readyBtn.setAttribute("aria-pressed", String(me));
    this.readyBtn.disabled = !playerId;
  }

  private toggleReady(): void {
    this.ctx.callbacks.onReady(!this.myReady());
  }

  private async copy(): Promise<void> {
    const link = this.link();
    if (!link) return;
    const ok = await this.ctx.env.copy(link);
    if (!this.el) return;
    setText(this.copyBtn, ok ? "Copied!" : "Select it");
  }
}
