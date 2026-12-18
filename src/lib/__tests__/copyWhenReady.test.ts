import { afterEach, describe, expect, it, vi } from "vitest";
import { copyWhenReady } from "../copyWhenReady";

/*
 * A packed share link is not ready when Share is tapped, and Safari takes a clipboard write only
 * in the tap. What these hold is the order: the clipboard is handed the text still unmade.
 */

/** A text that is made when the test says so. */
const later = () => {
  let make: (text: string) => void = () => undefined;
  let fail: (why: Error) => void = () => undefined;
  const text = new Promise<string>((resolve, reject) => {
    make = resolve;
    fail = reject;
  });
  return { text, make, fail };
};

class Item {
  constructor(readonly parts: Record<string, Promise<Blob>>) {}
}

const withClipboard = (clipboard: object, item: unknown = Item) => {
  vi.stubGlobal("navigator", { clipboard });
  vi.stubGlobal("ClipboardItem", item);
};

afterEach(() => vi.unstubAllGlobals());

describe("copying a text still being made", () => {
  it("hands the clipboard its promise at once, before the text exists", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    withClipboard({ write, writeText });
    const { text, make } = later();

    const copied = copyWhenReady(text);

    // In the same turn as the tap: nothing has been waited for.
    expect(write).toHaveBeenCalledTimes(1);
    const item = (write.mock.calls[0] as [Item[]])[0][0];
    make("https://example.com/#s=z1.abc");
    await copied;
    expect(await (await item?.parts["text/plain"])?.text()).toBe("https://example.com/#s=z1.abc");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("writes the text once made where the browser has no clipboard item", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    withClipboard({ writeText }, undefined);
    const { text, make } = later();

    const copied = copyWhenReady(text);
    expect(writeText).not.toHaveBeenCalled();
    make("the link");
    await copied;

    expect(writeText).toHaveBeenCalledWith("the link");
  });

  it("falls back to writing the text where the item is refused", async () => {
    const write = vi.fn().mockRejectedValue(new TypeError("no promises here"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    withClipboard({ write, writeText });

    await copyWhenReady(Promise.resolve("the link"));

    expect(writeText).toHaveBeenCalledWith("the link");
  });

  it("fails where the text could not be made, and where it could not be copied", async () => {
    const write = vi.fn().mockRejectedValue(new Error("refused"));
    const writeText = vi.fn().mockRejectedValue(new Error("refused"));
    withClipboard({ write, writeText });
    const { text, fail } = later();
    const copied = copyWhenReady(text);
    fail(new Error("too large"));
    await expect(copied).rejects.toThrow("too large");
    expect(writeText).not.toHaveBeenCalled();

    await expect(copyWhenReady(Promise.resolve("the link"))).rejects.toThrow("refused");
  });
});
