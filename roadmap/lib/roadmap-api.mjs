// Shared roadmap storage. One JSON document ("main") plus the last 30 saved versions as backups.
const MAIN = "main";
const KEEP = 30;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export async function handle(req, store, editKey) {
  const needsKey = Boolean(editKey);
  const keyOk = () => !needsKey || req.headers.get("x-edit-key") === editKey;

  if (req.method === "GET") {
    const doc = await store.get(MAIN, { type: "json" });
    return json({ state: doc ? doc.state : null, version: doc ? doc.version : 0, savedAt: doc ? doc.savedAt : null, needsKey });
  }

  if (req.method === "POST") {
    // Checks the edit passcode without changing anything.
    return keyOk() ? json({ ok: true }) : json({ error: "wrong_key" }, 401);
  }

  if (req.method === "PUT") {
    if (!keyOk()) return json({ error: "wrong_key" }, 401);
    let body;
    try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
    const state = body && body.state;
    if (!state || typeof state !== "object" || !Array.isArray(state.phases)) return json({ error: "bad_state" }, 400);
    if (JSON.stringify(state).length > 2_000_000) return json({ error: "too_large" }, 413);

    const doc = await store.get(MAIN, { type: "json" });
    const current = doc ? doc.version : 0;
    if (Number(body.baseVersion) !== current) {
      return json({ error: "conflict", state: doc ? doc.state : null, version: current }, 409);
    }
    const next = { state, version: current + 1, savedAt: new Date().toISOString() };
    await store.setJSON(MAIN, next);
    await store.setJSON("history/" + next.version, next);
    if (next.version > KEEP) await store.delete("history/" + (next.version - KEEP));
    return json({ version: next.version, savedAt: next.savedAt });
  }

  return json({ error: "method_not_allowed" }, 405);
}
