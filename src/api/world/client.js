// Calls the existing API and reports every request, so the scene can show it.
export class Client extends EventTarget {
  async get(path, params = {}, { silent = false } = {}) {
    const query = new URLSearchParams(params).toString();
    const started = performance.now();
    const request = { path, params, silent, cache: null, status: 0, data: null };
    try {
      const response = await fetch(path + (query && `?${query}`), { cache: "no-store" });
      request.status = response.status;
      request.cache = response.headers.get("X-Cache");
      request.data = await response.json();
    } catch { /* status 0: the API did not answer */ }
    request.ms = performance.now() - started;
    // /health answers 503 with a normal body when a database is down.
    request.ok = request.status === 200 || (path === "/health" && request.status === 503);
    this.dispatchEvent(new CustomEvent("request", { detail: request }));
    return request;
  }
}
