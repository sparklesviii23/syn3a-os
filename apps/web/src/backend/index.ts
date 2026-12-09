import { BrowserBackend } from "./browser";
import type { Backend } from "./types";
export * from "./types";

/** Selects a backend. `?station=http://localhost:8787` (or localStorage syn3a.station) selects the local research station. */
export async function createBackend(): Promise<Backend> {
  const url = new URLSearchParams(location.search).get("station") ?? localStorage.getItem("syn3a.station");
  if (url) {
    try {
      const { RemoteBackend } = await import("./remote");
      const rb = new RemoteBackend(url, localStorage.getItem("syn3a.apikey") ?? undefined);
      await rb.ping();
      return rb;
    } catch (e) {
      console.warn("station unreachable, falling back to in-browser engine:", e);
    }
  }
  return new BrowserBackend();
}
