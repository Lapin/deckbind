// Chrome DevTools Protocol client for the Steam client running on the Deck.
// Decky Loader exposes Steam's CEF debugger on port 8081 when
// "Allow Remote CEF Debugging" is enabled in Decky settings.

import dns from 'node:dns/promises';

export class DeckClient {
  constructor(host, { helpers = [] } = {}) {
    this.host = host;
    this.resolved = null;
    this.helpers = helpers;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.connecting = null;
  }

  async connect() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      let targets;
      try {
        if (!this.resolved) this.resolved = await this.resolveHost();
        const res = await fetch(`http://${this.resolved}/json`, { signal: AbortSignal.timeout(4000) });
        targets = await res.json();
      } catch (e) {
        this.resolved = null; // re-resolve next time; the Deck may have changed address
        throw new Error(`Cannot reach the Deck's debug port at ${this.host}. Is the Deck on, on the same network, and is "Allow Remote CEF Debugging" enabled in Decky settings? (${e.message})`);
      }
      const target = targets.find((t) => t.title === 'SharedJSContext');
      if (!target) throw new Error('Steam is reachable but not in Gaming Mode (no SharedJSContext target).');
      const ws = new WebSocket(target.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onerror = () => reject(new Error('WebSocket connection to the Deck failed'));
      });
      ws.onmessage = (m) => {
        const d = JSON.parse(m.data);
        if (d.id && this.pending.has(d.id)) {
          const p = this.pending.get(d.id);
          this.pending.delete(d.id);
          p.resolve(d);
        }
      };
      ws.onclose = () => {
        this.ws = null;
        for (const p of this.pending.values()) p.reject(new Error('Connection to the Deck closed'));
        this.pending.clear();
      };
      this.ws = ws;
    })();
    try {
      await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  // .local names resolve slowly through Node (mDNS); resolve once and keep the IP.
  async resolveHost() {
    const [name, port = '8081'] = this.host.split(':');
    if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) return `${name}:${port}`;
    try {
      const r = await Promise.race([
        dns.lookup(name, { family: 4 }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('DNS timeout')), 9000)),
      ]);
      return `${r.address}:${port}`;
    } catch {
      return this.host;
    }
  }

  get connected() {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  async evaluate(expression, { timeout = 30000 } = {}) {
    await this.connect();
    const id = this.nextId++;
    const msg = {
      id,
      method: 'Runtime.evaluate',
      params: { expression, awaitPromise: true, returnByValue: true },
    };
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('The Deck did not answer in time'));
      }, timeout);
      this.pending.set(id, {
        resolve: (d) => { clearTimeout(timer); resolve(d); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.ws.send(JSON.stringify(msg));
    });
    if (result.error) throw new Error(result.error.message);
    const r = result.result;
    if (r.exceptionDetails) {
      const ex = r.exceptionDetails.exception;
      throw new Error(ex?.description || r.exceptionDetails.text || 'Error inside Steam');
    }
    return r.result?.value;
  }

  // Run a self-contained function inside Steam's JS context with JSON-serialisable args.
  async call(fn, ...args) {
    const helpers = this.helpers.map((h) => h.toString()).join('\n');
    const src = `(async () => { ${helpers}\n const __fn = ${fn.toString()}; return await __fn(...${JSON.stringify(args)}); })()`;
    return this.evaluate(src);
  }
}
