/**
 * Puts on the clipboard a text that is still being made.
 *
 * A packed share link (`share.ts`) is made by the browser's compressor, which answers a moment
 * after it is asked. Safari lets a page write to the clipboard only inside the tap that asked for
 * it, and a `writeText` made after waiting for anything is outside that tap and refused; Chrome and
 * Firefox allow a few seconds. What Safari does allow is a `ClipboardItem` handed over in the tap
 * holding a promise of the text, so that is tried first, and `writeText` once the text is ready is
 * what is left for a browser without one. This is WebKit's documented behaviour and was not run in
 * Safari here; the order of the calls is what the tests hold.
 *
 * Call it in the tap, with the promise already started. It rejects if the text could not be made
 * or could not be copied; the caller, which holds the promise, can tell which.
 */
export const copyWhenReady = async (text: Promise<string>): Promise<void> => {
  const clipboard = navigator.clipboard;
  if (typeof ClipboardItem !== "undefined" && typeof clipboard.write === "function") {
    const blob = text.then((made) => new Blob([made], { type: "text/plain" }));
    // The clipboard may refuse before it has looked at this; the failure is `text`'s, thrown below.
    blob.catch(() => undefined);
    try {
      await clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      return;
    } catch {
      // A browser that takes no promise in an item, or refused this one: the plain way is tried.
    }
  }
  await clipboard.writeText(await text);
};
