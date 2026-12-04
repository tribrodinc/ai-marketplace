// Checks every tool's website and writes status.json. Runs on GitHub (free) every week.
// Status values: ok | blocked (site is up but blocks bots) | failing (1-2 recent failures) | dead (3+ weeks in a row of hard failure)
import fs from "node:fs";
const tools = JSON.parse(fs.readFileSync("tools.json", "utf8"));
let prev = {};
try { prev = JSON.parse(fs.readFileSync("status.json", "utf8")); } catch {}
const UA = "Mozilla/5.0 (compatible; AIMarketLinkChecker/1.0; +https://github.com)";
const now = new Date().toISOString();

async function probe(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 25000);
      const r = await fetch(url, { redirect: "follow", signal: ctl.signal, headers: { "user-agent": UA, accept: "text/html,*/*" } });
      clearTimeout(t);
      const code = r.status;
      if (code >= 200 && code < 400) return { kind: "ok", code };
      if (code === 404 || code === 410) return { kind: "hard", code };
      if ([401, 402, 403, 405, 406, 429, 451, 503, 520, 521, 522, 523, 524, 999].includes(code)) return { kind: "blocked", code };
      if (code >= 500) return { kind: "soft", code };
      return { kind: "soft", code };
    } catch (e) {
      const msg = String((e && e.cause && e.cause.code) || (e && e.code) || e.message || e);
      // The server answered but sent an oversized header: the site is up, our checker just can't read it.
      if (/HEADERS_OVERFLOW/.test(msg)) return { kind: "blocked", code: msg };
      // Only "domain does not exist" counts as a hard failure. Certificate and connection errors are soft (often bot-blocking).
      if (/ENOTFOUND/.test(msg)) { if (attempt === 1) return { kind: "hard", code: msg }; }
      else if (attempt === 1) return { kind: "soft", code: msg };
    }
    await new Promise(r => setTimeout(r, 2000));
  }
  return { kind: "soft", code: "unknown" };
}

const out = {};
let i = 0;
async function worker() {
  while (i < tools.length) {
    const t = tools[i++];
    const res = await probe(t.url);
    const p = prev[t.id] || {};
    let status, hardFails = p.hardFails || 0, lastOk = p.lastOk || null;
    if (res.kind === "ok") { status = "ok"; hardFails = 0; lastOk = now; }
    else if (res.kind === "blocked") { status = "blocked"; hardFails = 0; lastOk = now; }
    else if (res.kind === "hard") { hardFails++; status = hardFails >= 3 ? "dead" : "failing"; }
    else { status = p.status === "dead" ? "dead" : (p.status === "ok" || p.status === "blocked" ? "failing" : "failing"); hardFails = Math.max(0, hardFails); }
    out[t.id] = { status, code: res.code, checked: now, lastOk, hardFails };
    if (i % 50 === 0) console.log(`checked ${i}/${tools.length}`);
  }
}
await Promise.all(Array.from({ length: 15 }, worker));
fs.writeFileSync("status.json", JSON.stringify(out, null, 1));
const c = {}; Object.values(out).forEach(v => c[v.status] = (c[v.status] || 0) + 1);
console.log("Summary:", c);
const bad = tools.filter(t => ["failing", "dead"].includes(out[t.id].status)).map(t => `${t.name} (${t.url}) -> ${out[t.id].status} ${out[t.id].code}`);
if (bad.length) console.log("Needs attention:\n" + bad.join("\n"));
