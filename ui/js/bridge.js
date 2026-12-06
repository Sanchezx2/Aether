const hasWebView = Boolean(window.chrome && window.chrome.webview);

class AetherBridge {
  constructor() {
    this._seq = 0;
    this._pending = new Map();
    this._listeners = new Map();
    this._httpToken = new URLSearchParams(window.location.search).get("token") || "";

    if (hasWebView) {
      window.chrome.webview.addEventListener("message", (event) => {
        const msg = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
        if (!msg || typeof msg !== "object") return;

        if (msg.type === "response" && msg.id && this._pending.has(msg.id)) {
          const { resolve, reject } = this._pending.get(msg.id);
          this._pending.delete(msg.id);
          if (msg.ok) {
            resolve(msg.result);
          } else {
            const errMsg = msg.error?.message || "Error IPC desconocido";
            reject(new Error(errMsg));
          }
          return;
        }

        if (msg.type === "event" && msg.event) {
          this._emit(msg.event, msg.payload);
        }
      });
    }
  }

  on(eventName, callback) {
    if (!this._listeners.has(eventName)) {
      this._listeners.set(eventName, new Set());
    }
    this._listeners.get(eventName).add(callback);
    return () => this._listeners.get(eventName)?.delete(callback);
  }

  _emit(eventName, payload) {
    const subs = this._listeners.get(eventName);
    if (!subs) return;
    for (const cb of subs) {
      try {
        cb(payload);
      } catch (err) {
        console.error(`[Bridge] Error in listener for ${eventName}:`, err);
      }
    }
  }

  async request(method, params = {}, options = {}) {
    const { signal } = options;
    if (signal?.aborted) {
      throw new DOMException("Petición cancelada", "AbortError");
    }

    if (hasWebView) {
      const id = `req-${++this._seq}`;
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          if (this._pending.has(id)) {
            this._pending.delete(id);
            clearTimeout(timer);
            reject(new DOMException("Petición cancelada", "AbortError"));
          }
        };

        const timer = setTimeout(() => {
          if (this._pending.has(id)) {
            this._pending.delete(id);
            signal?.removeEventListener("abort", onAbort);
            reject(new Error(`Timeout esperando respuesta de ${method}`));
          }
        }, method === "library.pickFolder" ? 120000 : 20000);

        signal?.addEventListener("abort", onAbort, { once: true });

        this._pending.set(id, {
          resolve: (val) => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
            resolve(val);
          },
          reject: (err) => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
            reject(err);
          },
        });

        window.chrome.webview.postMessage({
          id,
          type: "request",
          method,
          params,
        });
      });
    }

    const resp = await fetch("/api/rpc", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Aether-Token": this._httpToken,
      },
      body: JSON.stringify({ method, params }),
      signal,
    });
    const data = await resp.json();
    if (!data.ok) {
      throw new Error(data.error?.message || `HTTP RPC error (${resp.status})`);
    }
    return data.result;
  }
}

export const bridge = new AetherBridge();
