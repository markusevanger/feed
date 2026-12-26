/** Runs the whole flow against a local Worker with a stand-in Sanity. Emails only end up in local files. `pnpm check` */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const PORT = 8799, SANITY = 8798, URL_ = `http://localhost:${PORT}`;
const state = mkdtempSync(path.join(tmpdir(), "mailer-"));
const wrangler = (...args) => execFileSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const sql = (q) => JSON.parse(wrangler("d1", "execute", "feed-mailer", "--local", "--persist-to", state, "--json", "--command", q))[0].results;

let posts = [];
const sanity = createServer((_, res) => res.setHeader("content-type", "application/json").end(JSON.stringify({ result: posts }))).listen(SANITY);
wrangler("d1", "migrations", "apply", "feed-mailer", "--local", "--persist-to", state);

let log = "";
const start = async (sending) => {
  const vars = { SENDING: sending, MAILER: URL_, SANITY: `http://localhost:${SANITY}`, TURNSTILE_SITEKEY: "1x00000000000000000000AA", TURNSTILE_SECRET: "1x0000000000000000000000000000000AA" };
  const child = spawn("npx", ["wrangler", "dev", "--local", "--test-scheduled", "--port", PORT, "--persist-to", state, ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`])], { detached: true });
  process.on("exit", () => { try { process.kill(-child.pid); } catch {} }); // also when a check fails
  for (const out of [child.stdout, child.stderr]) out.on("data", (d) => { log += d; });
  for (let i = 0; i < 100; i++) {
    if (await fetch(URL_).then(() => true, () => false)) return child;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Worker didn't start:\n${log}`);
};
const stop = (child) => new Promise((r) => { child.on("exit", r); process.kill(-child.pid); });
// What the simulator has "sent" since last time
let seen = 0;
const mails = async () => {
  await new Promise((r) => setTimeout(r, 700));
  const files = [...log.slice(seen).matchAll(/(\/\S+\.txt)/g)].map((m) => readFileSync(m[1], "utf8"));
  seen = log.length;
  return files;
};
const post = (p, data) => fetch(URL_ + p, { method: "POST", body: new URLSearchParams(data) });
const evening = (cron = "0 18 * * *") => fetch(`${URL_}/__scheduled?cron=${encodeURIComponent(cron)}`);
const signUp = (email) => post("/", { email, "cf-turnstile-response": "XXXX.DUMMY.TOKEN.XXXX" });
const linkIn = (mail) => mail.match(/https?:\/\/\S+[?]t=\S+/)[0].replace(URL_, "");

let worker;
try {
  worker = await start("off");
  assert.equal((await signUp("a@example.com")).status, 503, "closed while off");
  await evening();
  assert.equal((await mails()).length, 0, "nothing sent while off");
  await stop(worker);

  worker = await start("on");
  assert.equal((await post("/", { email: "nope" })).status, 400, "bad address");
  assert.match(await (await post("/", { email: "a@example.com" })).text(), /cf-turnstile/, "bot check first");
  assert.equal((await mails()).length, 0, "no email before the bot check");

  assert.equal((await signUp("A@example.com ")).status, 200);
  const [confirm] = await mails();
  assert.ok(confirm, "confirmation email");
  await signUp("a@example.com");
  assert.equal((await mails()).length, 0, "asking again right away sends nothing");

  posts = [{ _id: "p1", title: "Hei & <hå>", slug: "hei", image: "https://cdn.markusevanger.no/a.jpg" }];
  await evening();
  assert.equal((await mails()).length, 0, "nothing before confirming");

  await fetch(URL_ + linkIn(confirm));
  assert.equal(sql("SELECT confirmed_at FROM subscriber")[0].confirmed_at, null, "opening the link (mail scanners) doesn't confirm");
  const confirmed = await post(linkIn(confirm), {});
  assert.equal(confirmed.status, 200, "confirm");
  const cookie = confirmed.headers.get("set-cookie").split(";")[0];
  const again = (email) => fetch(URL_, { method: "POST", headers: { cookie }, body: new URLSearchParams({ email }) }).then((r) => r.text());
  assert.match(await again("a@example.com"), /allerede med[^]*Meld meg av/, "the same browser can leave right on the page");
  assert.match(await again("b@example.com"), /cf-turnstile/, "another address goes the normal way");
  assert.equal((await post(linkIn(confirm), {})).status, 200, "confirming twice is fine");
  assert.match(await (await signUp("a@example.com")).text(), /Sjekk e-posten din/, "the page doesn't tell who is on the list");
  const already = await mails();
  assert.equal(already.length, 1, "already on the list: one email saying so");
  assert.match(already[0], /avmeld/);
  assert.notEqual(sql("SELECT confirmed_at FROM subscriber")[0].confirmed_at, null, "still on the list");

  posts.push({ _id: "p2", title: "Dag to", slug: "dag-to", image: null });
  await evening();
  const evening1 = await mails();
  assert.equal(evening1.length, 1, "one email");
  assert.match(evening1[0], /live#post-dag-to/);
  assert.doesNotMatch(evening1[0], /post-hei/, "not posts from before they joined");
  await evening(); await evening("0 19 * * *");
  assert.equal((await mails()).length, 0, "same post never twice");

  assert.equal((await fetch(URL_ + linkIn(evening1[0]))).status, 200);
  assert.equal(sql("SELECT count(*) n FROM subscriber")[0].n, 1, "opening unsubscribe doesn't do it");
  await post(linkIn(evening1[0]), { "List-Unsubscribe": "One-Click" });
  assert.deepEqual(sql("SELECT (SELECT count(*) FROM subscriber) s, (SELECT count(*) FROM outbox) o")[0], { s: 0, o: 0 }, "address gone everywhere");
  assert.equal((await post(linkIn(evening1[0]), {})).status, 200, "unsubscribing twice is fine");
  assert.match(await again("a@example.com"), /cf-turnstile/, "forgotten after leaving");
  assert.equal((await post(linkIn(confirm), {})).status, 410, "an old confirm link doesn't bring them back");
  await signUp("a@example.com");
  assert.match((await mails())[0] ?? "", /bekreft/, "can join again");
  sql("DELETE FROM subscriber");

  sql(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<50) INSERT INTO subscriber SELECT 'p'||i||'@example.com','t'||i,1,1 FROM n`);
  sql(`INSERT INTO subscriber VALUES ('late@example.com','late',${Date.now()},NULL)`);
  assert.equal((await post("/bekreft?t=late", {})).status, 410, "number 51 doesn't fit");
  posts.push({ _id: "p3", title: "Dag tre", slug: "dag-tre", image: null });
  await evening();
  assert.equal((await mails()).length, 50, "all fifty get one");
  console.log("ok");
} catch (error) {
  console.error(error.message, "\n", log.slice(-1500));
  process.exitCode = 1;
} finally {
  if (worker) await stop(worker).catch(() => {});
  sanity.close();
  rmSync(state, { recursive: true });
}
