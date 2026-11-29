/** U-1 Join screen: name entry (saved), `?room=` parsing, Create / Join, copy invite link. */
import type { ServerMsg } from "@cb/shared";
import type { Screen, UIContext } from "../context.js";
import { h, setText } from "../dom.js";
import { NAME_MAX, cleanName, cleanRoomCode, inviteLink, roomCodeFromUrl } from "../format.js";

export class JoinScreen implements Screen {
  private el?: HTMLElement;
  private nameInput!: HTMLInputElement;
  private codeInput!: HTMLInputElement;
  private joinBtn!: HTMLButtonElement;
  private createBtn!: HTMLButtonElement;
  private copyBtn!: HTMLButtonElement;
  private errorEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private pending = false;

  constructor(private readonly ctx: UIContext) {}

  mount(root: HTMLElement): void {
    const { env } = this.ctx;
    const savedName = this.ctx.settings.name;
    const urlCode = roomCodeFromUrl(env.href()) ?? this.ctx.state.roomCode;
    this.pending = false;

    this.nameInput = h("input", {
      class: "cb-input",
      attrs: { type: "text", maxlength: String(NAME_MAX), placeholder: "Your brawler name", autocomplete: "nickname", "data-cb": "name" },
      on: { input: () => this.refresh(), keydown: (e) => this.onEnter(e) },
    });
    this.nameInput.value = cleanName(savedName);

    this.codeInput = h("input", {
      class: "cb-input",
      attrs: { type: "text", maxlength: "12", placeholder: "ABCD", autocomplete: "off", "data-cb": "room" },
      on: {
        input: () => {
          const c = cleanRoomCode(this.codeInput.value) ?? "";
          if (this.codeInput.value !== c) this.codeInput.value = c;
          this.refresh();
        },
        keydown: (e) => this.onEnter(e),
      },
    });
    this.codeInput.value = urlCode ?? "";

    this.createBtn = h("button", { class: "cb-btn cb-btn-alt cb-grow", text: "Create room", attrs: { type: "button", "data-cb": "create" }, on: { click: () => this.submit(false) } });
    this.joinBtn = h("button", { class: "cb-btn cb-btn-go cb-grow", text: "Join", attrs: { type: "button", "data-cb": "join" }, on: { click: () => this.submit(true) } });
    this.copyBtn = h("button", { class: "cb-btn cb-btn-small", text: "Copy invite link", attrs: { type: "button", "data-cb": "copy" }, on: { click: () => void this.copy() } });
    this.errorEl = h("p", { class: "cb-error", attrs: { role: "alert", "data-cb": "error" } });
    this.statusEl = h("p", { class: "cb-status", attrs: { "data-cb": "status" } });

    this.el = h("div", { class: "cb-screen cb-backdrop cb-join", attrs: { "data-screen": "join" } }, [
      h("div", { class: "cb-card cb-interactive" }, [
        h("h1", { class: "cb-title", text: "CHUNK BRAWLERS" }),
        h("p", { class: "cb-subtitle", text: urlCode ? `You're invited to room ${urlCode}!` : "Punch. Grab. Crumble." }),
        h("label", { class: "cb-field" }, ["Name", this.nameInput]),
        h("label", { class: "cb-field" }, ["Room code", this.codeInput]),
        h("div", { class: "cb-row" }, [this.createBtn, this.joinBtn]),
        h("div", { class: "cb-row", attrs: { style: "margin-top:10px" } }, [this.copyBtn, this.statusEl]),
        this.errorEl,
      ]),
    ]);
    root.append(this.el);
    this.refresh();
    (this.nameInput.value ? (urlCode ? this.joinBtn : this.createBtn) : this.nameInput).focus();
  }

  update(_msg: ServerMsg): void {
    // The facade switches away from this screen once the server answers.
  }

  unmount(): void {
    this.el?.remove();
    this.el = undefined;
  }

  /** Show a join failure (e.g. room not found) and re-enable the buttons. */
  showError(text: string): void {
    this.pending = false;
    if (this.errorEl) setText(this.errorEl, text);
    this.refresh();
  }

  /** The profile panel saved a new name: mirror it into the form. */
  setName(name: string): void {
    if (!this.el) return;
    this.nameInput.value = name;
    this.refresh();
  }

  private code(): string | undefined {
    return cleanRoomCode(this.codeInput.value);
  }

  private refresh(): void {
    if (!this.el) return;
    const hasName = cleanName(this.nameInput.value).length > 0;
    const code = this.code();
    this.createBtn.disabled = this.pending || !hasName;
    this.joinBtn.disabled = this.pending || !hasName || !code;
    this.copyBtn.disabled = !code;
  }

  private onEnter(e: KeyboardEvent): void {
    if (e.key !== "Enter") return;
    e.preventDefault();
    this.submit(this.code() !== undefined);
  }

  private submit(withCode: boolean): void {
    if (this.pending) return;
    const name = cleanName(this.nameInput.value);
    if (!name) {
      setText(this.errorEl, "Pick a name first!");
      this.nameInput.focus();
      return;
    }
    const roomCode = withCode ? this.code() : undefined;
    if (withCode && !roomCode) {
      setText(this.errorEl, "Enter a room code to join.");
      return;
    }
    this.ctx.settings.name = name;
    this.ctx.persist();
    this.nameInput.value = name;
    setText(this.errorEl, "");
    setText(this.statusEl, roomCode ? `Joining ${roomCode}...` : "Creating room...");
    this.pending = true;
    this.refresh();
    this.ctx.callbacks.onJoin(roomCode ? { name, roomCode } : { name });
  }

  private async copy(): Promise<void> {
    const code = this.code();
    if (!code) return;
    const link = inviteLink(this.ctx.env.href(), code);
    const ok = await this.ctx.env.copy(link);
    if (this.el) setText(this.statusEl, ok ? "Link copied!" : link);
  }
}
