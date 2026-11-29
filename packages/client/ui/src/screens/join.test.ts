// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { NAME_STORAGE_KEY } from "../format.js";
import { SETTINGS_STORAGE_KEY } from "../settings.js";
import { click, input, memoryStorage, setup } from "../testUtils.js";

describe("JoinScreen (U-1)", () => {
  it("is the first screen and injects styles once", () => {
    const t = setup();
    expect(t.ui.screen).toBe("join");
    expect(t.$("[data-screen=join]")).not.toBeNull();
    setup();
    expect(document.querySelectorAll("#cb-ui-styles")).toHaveLength(1);
  });

  it("requires a name; Create room calls onJoin without a room code and saves the name", () => {
    const t = setup();
    const create = t.$<HTMLButtonElement>("[data-cb=create]")!;
    expect(create.disabled).toBe(true);
    input(t.$<HTMLInputElement>("[data-cb=name]")!, "  Toast  ");
    expect(create.disabled).toBe(false);
    click(create);
    expect(t.callbacks.onJoin).toHaveBeenCalledWith({ name: "Toast" });
    expect(JSON.parse(t.storage!.getItem(SETTINGS_STORAGE_KEY)!).name).toBe("Toast");
    // Buttons lock while waiting for the server.
    expect(create.disabled).toBe(true);
    click(create);
    expect(t.callbacks.onJoin).toHaveBeenCalledTimes(1);
  });

  it("caps names at 24 chars", () => {
    const t = setup();
    const name = t.$<HTMLInputElement>("[data-cb=name]")!;
    expect(name.maxLength).toBe(24);
    input(name, "x".repeat(30));
    click(t.$("[data-cb=create]"));
    expect(t.callbacks.onJoin.mock.calls[0]![0].name).toHaveLength(24);
  });

  it("prefills the saved name and the ?room= code, and Join sends it", () => {
    const storage = memoryStorage({ [NAME_STORAGE_KEY]: "Pebble" });
    const t = setup({ storage, href: () => "https://brawl.test/?room=abcd" });
    expect(t.$<HTMLInputElement>("[data-cb=name]")!.value).toBe("Pebble");
    expect(t.$<HTMLInputElement>("[data-cb=room]")!.value).toBe("ABCD");
    expect(t.root.textContent).toContain("invited to room ABCD");
    click(t.$("[data-cb=join]"));
    expect(t.callbacks.onJoin).toHaveBeenCalledWith({ name: "Pebble", roomCode: "ABCD" });
  });

  it("Join is disabled without a code; Enter picks join or create", () => {
    const t = setup();
    const name = t.$<HTMLInputElement>("[data-cb=name]")!;
    const code = t.$<HTMLInputElement>("[data-cb=room]")!;
    input(name, "Toast");
    expect(t.$<HTMLButtonElement>("[data-cb=join]")!.disabled).toBe(true);
    input(code, "zz-9");
    expect(code.value).toBe("ZZ9");
    code.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(t.callbacks.onJoin).toHaveBeenCalledWith({ name: "Toast", roomCode: "ZZ9" });
  });

  it("copies an invite link for the typed code", async () => {
    const t = setup();
    const copy = t.$<HTMLButtonElement>("[data-cb=copy]")!;
    expect(copy.disabled).toBe(true);
    input(t.$<HTMLInputElement>("[data-cb=room]")!, "WXYZ");
    click(copy);
    await Promise.resolve();
    await Promise.resolve();
    expect(t.copied).toEqual(["https://brawl.test/play?room=WXYZ"]);
    expect(t.$("[data-cb=status]")!.textContent).toBe("Link copied!");
  });

  it("shows the link itself when the clipboard is unavailable", async () => {
    const t = setup({ copy: async () => false });
    input(t.$<HTMLInputElement>("[data-cb=room]")!, "WXYZ");
    click(t.$("[data-cb=copy]"));
    await new Promise((r) => setTimeout(r, 0));
    expect(t.$("[data-cb=status]")!.textContent).toBe("https://brawl.test/play?room=WXYZ");
  });

  it("showError re-enables the form", () => {
    const t = setup();
    input(t.$<HTMLInputElement>("[data-cb=name]")!, "Toast");
    click(t.$("[data-cb=create]"));
    t.ui.showError("Room not found");
    expect(t.$("[data-cb=error]")!.textContent).toBe("Room not found");
    expect(t.$<HTMLButtonElement>("[data-cb=create]")!.disabled).toBe(false);
  });

  it("survives blocked storage", () => {
    const t = setup({
      storage: { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } },
    });
    input(t.$<HTMLInputElement>("[data-cb=name]")!, "Toast");
    click(t.$("[data-cb=create]"));
    expect(t.callbacks.onJoin).toHaveBeenCalledWith({ name: "Toast" });
  });
});
