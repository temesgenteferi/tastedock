// Local test bench: serves index.html with stand-ins for Claude's storage and desktop features.
// Run: node app/dev.mjs  ->  http://localhost:5210/        (browser view)
//                            http://localhost:5210/?desk   (installed-app view, with a fake window)
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = dirname(fileURLToPath(import.meta.url));
const helpers = readFileSync(join(root, "dev-helpers.js"), "utf8");
const blobs = new Map(), docs = new Map();

const stub = () => {
  const desk = location.search.includes("desk");
  const subs = new Set(), log = (window.__log = []);
  const call = (m, b) => fetch("/__db", { method: "POST", body: JSON.stringify({ m, ...b }) }).then((r) => r.json());
  const fire = () => subs.forEach((f) => f());
  const doc = (path) => ({
    set: async (data) => { if (window.__fail) throw new Error("test failure"); await call("set", { path, data }); fire(); },
    update: async (data) => { await call("update", { path, data }); fire(); },
    delete: async () => { await call("delete", { path }); fire(); },
  });
  const coll = (name, order, lim) => ({
    doc: (id) => doc(name + "/" + id),
    orderBy: (f, d) => coll(name, [f, d], lim), limit: (n) => coll(name, order, n),
    onSnapshot: (ok) => {
      const run = async () => { let l = await call("list", { name }); if (order) l.sort((a, b) => (order[1] === "desc" ? b[order[0]] - a[order[0]] : a[order[0]] - b[order[0]])); if (lim) l = l.slice(0, lim); ok({ docs: l.map((d) => ({ id: d.id, data: () => Object.freeze(d) })), metadata: { fromCache: false } }); };
      subs.add(run); run(); return () => subs.delete(run);
    },
  });
  const perms = JSON.parse(localStorage.getItem("__perms") || "{}");
  const D = {
    window: {
      setOptions: async (o) => { const s = JSON.stringify(o); log.push(["setOptions", o]); if (localStorage.getItem("__opts") !== s) { localStorage.setItem("__opts", s); setTimeout(() => location.reload(), 30); } return {}; },
      setBounds: async (b) => { log.push(["setBounds", b]); window.__bounds = b; }, show: async () => log.push(["show"]), hide: async () => log.push(["hide"]),
    },
    app: { dock: { setIcon: async () => {} } },
    permissions: { state: async () => perms, request: async (l) => { l.forEach((k) => (perms[k] = "granted")); localStorage.setItem("__perms", JSON.stringify(perms)); return perms; } },
    screen: { getAllDisplays: async () => [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } }] },
    globalShortcut: { register: async (k, f) => { window.__shortcut = f; return true; } },
    tray: { set: async (t) => { window.__tray = t; } },
  };
  const caps = {
    db: { doc, collection: (n) => coll(n) },
    assets: { upload: async (b) => { log.push(["upload", b.size, b.type]); return fetch("/__blob", { method: "POST", headers: { "content-type": b.type }, body: b }).then((r) => r.json()); }, delete: async (id) => { log.push(["asset delete", id]); } },
    desktop: desk ? D : null,
  };
  window.claude = { use: async (n) => { await new Promise((r) => setTimeout(r, 60)); return caps[n] ?? null; } };
};

const body = (q) => new Promise((r) => { const c = []; q.on("data", (d) => c.push(d)); q.on("end", () => r(Buffer.concat(c))); });
createServer(async (q, r) => {
  const p = new URL(q.url, "http://x").pathname;
  if (p === "/__blob") { const id = "a" + blobs.size + Date.now().toString(36); blobs.set(id, [q.headers["content-type"], await body(q)]); r.setHeader("content-type", "application/json"); return r.end(JSON.stringify({ id })); }
  if (p.startsWith("/_blob/")) { const b = blobs.get(p.slice(7)); if (!b) { r.statusCode = 404; return r.end(); } r.setHeader("content-type", b[0]); return r.end(b[1]); }
  if (p === "/__db") {
    const { m, path, data, name } = JSON.parse(await body(q)); let out = {};
    if (m === "set") docs.set(path, data); if (m === "delete") docs.delete(path);
    if (m === "update") { if (!docs.has(path)) { r.statusCode = 404; } else docs.set(path, { ...docs.get(path), ...data }); }
    if (m === "list") out = [...docs].filter(([k]) => k.startsWith(name + "/")).map(([, v]) => v);
    r.setHeader("content-type", "application/json"); return r.end(JSON.stringify(out));
  }
  if (p !== "/") { r.statusCode = 404; return r.end(); }
  r.setHeader("content-type", "text/html; charset=utf-8");
  r.end(readFileSync(join(root, "index.html"), "utf8").replace("<head>", () => `<head><script>(${stub})();\n${helpers}</script>`));
}).listen(5210);
