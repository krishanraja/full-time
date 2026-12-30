/** Shares a page of this site: the phone's own menu where there is one, else a
 *  copy. `failed` hands back the address so the page can still offer it. */
export async function shareSiteLink(path: string, title: string) {
  // Share only a route chosen by the page. Never propagate auth codes,
  // unrelated query parameters or the visitor's search.
  const url = new URL(path, location.origin);
  if (url.origin !== location.origin) return { result: "refused" as const, link: "" };
  const link = url.toString();
  try {
    if (typeof navigator.share === "function") {
      await navigator.share({ title, url: link });
      return { result: "shared" as const, link };
    }
    await navigator.clipboard.writeText(link);
    return { result: "copied" as const, link };
  } catch (error) {
    const closed = error instanceof DOMException && error.name === "AbortError";
    return { result: closed ? ("closed" as const) : ("failed" as const), link };
  }
}
