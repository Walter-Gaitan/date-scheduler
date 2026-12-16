// Minimal read-only Blackboard reader over the Chrome DevTools Protocol.
// Needs Chrome started with --remote-debugging-port=9222 and signed in to
// Blackboard (the "QA Chrome" window from the Blackboard testing repo works).
// Opens one background tab, reads the internal/public REST API with the
// signed-in session, closes the tab. It never writes to Blackboard.

export const BASE = process.env.BB_BASE || 'https://learn.pacificcollege.edu';
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function openTab(port = 9222) {
  let t;
  try { t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json(); }
  catch { throw new Error(`No Chrome on port ${port}. Open the QA Chrome window (Blackboard testing repo: "Open QA Chrome.cmd"), sign in to Blackboard, and run this again.`); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = () => bad(new Error('Chrome refused the connection.')); });
  let n = 0; const pending = new Map(); const listeners = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.bad(new Error(m.error.message)) : p.ok(m.result); }
    else if (m.method) listeners.forEach(l => l(m));
  };
  const send = (method, params = {}) => new Promise((ok, bad) => { const id = ++n; pending.set(id, { ok, bad }); ws.send(JSON.stringify({ id, method, params })); });
  await send('Page.enable');
  const tab = {
    async goto(url) {
      const loaded = new Promise(r => { const l = m => { if (m.method === 'Page.loadEventFired') { listeners.splice(listeners.indexOf(l), 1); r(); } }; listeners.push(l); });
      await send('Page.navigate', { url });
      await Promise.race([loaded, sleep(30000)]);
      await sleep(3000);
    },
    // GET a Blackboard API path inside the page (signed-in session). Retries,
    // because Ultra can abort requests right after a page load.
    async get(apiPath) {
      const expr = `(async () => { for (let i = 0; i < 4; i++) { try { const r = await fetch(location.origin + ${JSON.stringify(apiPath)}, { credentials: 'include' }); return r.ok ? { ok: true, j: await r.json() } : { ok: false, s: r.status }; } catch (e) { await new Promise(r => setTimeout(r, 2000)); } } return { ok: false, s: 'network' }; })()`;
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      const v = r.result?.value;
      if (!v?.ok) { const e = new Error(`GET ${apiPath}: ${v?.s ?? 'failed'}`); e.status = v?.s; throw e; }
      return v.j;
    },
    async close() { try { await fetch(`http://127.0.0.1:${port}/json/close/${t.id}`); } catch {} ws.close(); },
  };
  await tab.goto(`${BASE}/ultra/course`);
  return tab;
}

/** Course by course ID (exact, e.g. NC621.91.2027W.SD) or internal ID (_123_1). */
export async function findCourse(tab, query) {
  const fields = 'id,courseId,name,termId';
  if (/^_\d+_\d+$/.test(query)) return tab.get(`/learn/api/public/v3/courses/${query}?fields=${fields}`);
  const j = await tab.get(`/learn/api/public/v3/courses?courseId=${encodeURIComponent(query)}&fields=${fields}&limit=100`);
  return (j.results || []).find(c => c.courseId.toUpperCase() === query.toUpperCase()) || null;
}

export async function getTerm(tab, termId) {
  if (!termId) return null;
  const t = await tab.get(`/learn/api/public/v1/terms/${termId}`);
  return { id: t.id, code: t.externalId, name: t.name, start: t.availability?.duration?.start ?? null, end: t.availability?.duration?.end ?? null };
}

export async function listTerms(tab) {
  const out = [];
  for (let offset = 0; offset < 2000; offset += 100) {
    const j = await tab.get(`/learn/api/public/v1/terms?limit=100&offset=${offset}`);
    out.push(...(j.results || []).map(t => ({ id: t.id, code: t.externalId, name: t.name, start: t.availability?.duration?.start ?? null, end: t.availability?.duration?.end ?? null })));
    if (!j.paging?.nextPage) break;
  }
  return out;
}

/** Gradebook columns with due dates: [{ id, name, due, contentId }] */
export async function gradebookDates(tab, courseId) {
  const j = await tab.get(`/learn/api/v1/courses/${courseId}/gradebook/columns?limit=1000`);
  return (j.results || []).filter(c => !c.deleted).sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map(c => ({ id: c.id, name: c.effectiveColumnName || c.columnName, due: c.dueDate || null, contentId: c.contentId || null }));
}

/** All courses in a Blackboard term: [{ id, courseId, name }] */
export async function termCourses(tab, termId) {
  const out = [];
  for (let offset = 0; offset < 20000; offset += 100) {
    const j = await tab.get(`/learn/api/public/v3/courses?termId=${termId}&fields=id,courseId,name,organization&limit=100&offset=${offset}`);
    out.push(...(j.results || []).filter(c => !c.organization));
    if (!j.paging?.nextPage) break;
  }
  return out;
}
