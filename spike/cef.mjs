// Usage: node cef.mjs "<js expression>"   (evaluated in Steam's SharedJSContext, awaits promises)
const HOST = process.env.DECK_HOST || 'steamdeck.local:8081';
const targets = await (await fetch(`http://${HOST}/json`)).json();
const want = process.env.TARGET || 'SharedJSContext'; const t = targets.find(x => x.title.includes(want));
if (!t) { console.error('SharedJSContext not found'); process.exit(1); }
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
const expr = process.argv[2];
ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id !== 1) return;
  if (d.result?.exceptionDetails) console.log('EXCEPTION:', JSON.stringify(d.result.exceptionDetails, null, 1).slice(0, 2000));
  else console.log(JSON.stringify(d.result?.result?.value, null, 1));
  ws.close(); process.exit(0);
};
setTimeout(() => { console.error('timeout'); process.exit(2); }, Number(process.env.TIMEOUT_MS || 15000));
