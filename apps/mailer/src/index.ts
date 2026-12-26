/**
 * New posts from /live by email, for at most 50 people.
 * The form on /live posts here -> bot check -> confirmation email -> an email within two minutes of a new post.
 */
interface Env {
  DB: D1Database;
  EMAIL: SendEmail;
  LIMIT: RateLimit;
  SENDING: string;
  SITE: string;
  MAILER: string;
  SANITY: string;
  TURNSTILE_SITEKEY: string;
  TURNSTILE_SECRET: string;
}
interface Post { _id: string; title: string; slug: string }

const FROM = { email: "hei@feed.markusevanger.no", name: "Markus" };
const MAX_PEOPLE = 50;
const MAX_TRIES = 30; // an hour
const DAY = 86400e3;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// In the FIGlet font Ogre, like the :/ in the empty inbox on /live
const FACES = {
  // :)
  happy: String.raw`
   __
 _ \ \
(_) | |
 _  | |
(_) | |
   /_/
`,
  // ;)
  wink: String.raw`
   __
 _ \ \
(_) | |
 _  | |
( ) | |
|/ /_/
`,
  // :D
  grin: String.raw`
       ___
 _    /   \
(_)  / /\ /
 _  / /_//
(_)/___,'
`,
  // :O
  wow: String.raw`
      ___
 _   /___\
(_) //  //
 _ / \_//
(_)\___/
`,
  // :|
  flat: String.raw`
    _
 _ | |
(_)| |
 _ | |
(_)| |
   |_|
`,
  // :(
  sad: String.raw`
     __
 _  / /
(_)| |
 _ | |
(_)| |
    \_\
`,
  // :/
  hmm: String.raw`
       __
 _    / /
(_)  / /
 _  / /
(_)/_/
`,
  // A bell, for new posts
  bell: String.raw`
     _
   _( )_
  /     \
 |       |
 |       |
/_________\
    (_)
`,
};
const FACE_STYLE = "margin:0 0 24px;font:14px/1.2 Menlo,Consolas,monospace";
const face = (name: keyof typeof FACES) => esc(FACES[name].slice(1, -1));

function page(name: keyof typeof FACES, title: string, body: string, status = 200) {
  return new Response(
    `<!doctype html><html lang="nb"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex">
<title>${esc(title)}</title><style>
body{background:#0a0a0a;color:#fafafa;font:14px/1.6 ui-monospace,Menlo,monospace;max-width:24rem;margin:22vh auto 4rem;padding:0 1.5rem;text-align:center}
pre{display:inline-block;margin:0 0 1.5rem;font:inherit;line-height:1.2;text-align:left}
h1{margin:0;font-size:1rem;font-weight:600}a{color:inherit;text-underline-offset:4px}p{margin:.75rem 0 0;color:#a1a1a1}
button{margin-top:1.5rem;font:inherit;color:inherit;background:none;border:1px solid #525252;padding:.7rem 1.5rem;cursor:pointer}button:hover,button:focus-visible{border-color:#fafafa}
.cf-turnstile{margin-top:1.5rem}
</style><pre aria-hidden="true">${face(name)}</pre><h1>${esc(title)}</h1>${body}</html>`,
    {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer", // the links have a token in them
        "x-frame-options": "DENY",
      },
    }
  );
}

// Remembers who confirmed in this browser, so the page can tell them they're on the list and let them off it
const remember = (response: Response, token: string) => {
  response.headers.append("set-cookie", `t=${token}; Path=/; Max-Age=${token ? 180 * 86400 : 0}; HttpOnly; Secure; SameSite=Lax`);
  return response;
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const back = `<p><a href="${env.SITE}/live">tilbake til feed</a></p>`;
    const token = url.searchParams.get("t") ?? "";
    const route = `${request.method} ${url.pathname}`;

    // These always work, also when sending is off
    if (url.pathname === "/avmeld" && token) {
      // Mail apps with their own unsubscribe button POST here too. Not on GET: mail scanners open links
      if (request.method === "POST") {
        await env.DB.prepare("DELETE FROM subscriber WHERE token = ?").bind(token).run();
        return remember(page("sad", "Du er meldt av", back), "");
      }
      return page("flat", "Melde deg av?", `<form method="post"><button>Meld meg av</button></form>`);
    }

    if (env.SENDING !== "on") return page("hmm", "Ikke åpent ennå", back, 503);

    if (url.pathname === "/bekreft" && token) {
      if (request.method !== "POST")
        return page("happy", "Bare ett trykk igjen", `<form method="post"><button>Ja, gi meg varsel</button></form>`);
      const { meta } = await env.DB.prepare(
        `UPDATE subscriber SET confirmed_at = coalesce(confirmed_at, ?1), asked_at = 0 WHERE token = ?2
         AND (confirmed_at IS NOT NULL OR (SELECT count(*) FROM subscriber WHERE confirmed_at IS NOT NULL) < ?3)`
      ).bind(Date.now(), token, MAX_PEOPLE).run();
      return meta.changes
        ? remember(page("grin", "Du er med!", back), token)
        : page("hmm", "Det gikk ikke", `<p>Lenken er for gammel, eller lista er full.</p>${back}`, 410);
    }

    if (route !== "POST /") return page("hmm", "Fant ikke siden", back, 404);

    const form = await request.formData().catch(() => null);
    const email = String(form?.get("email") ?? "").trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(email))
      return page("hmm", "Sjekk adressen", back, 400);

    const mine = request.headers.get("cookie")?.match(/(?:^|; )t=([\w-]+)/)?.[1];
    if (mine && await env.DB.prepare("SELECT 1 FROM subscriber WHERE token = ? AND email = ? AND confirmed_at IS NOT NULL").bind(mine, email).first())
      return page("grin", "Du er allerede med", `<form method="post" action="/avmeld?t=${mine}"><button>Meld meg av</button></form>${back}`);

    const check = form?.get("cf-turnstile-response");
    if (!check) {
      // Straight from /live: the bot check sends the form on by itself
      return page("flat", "Et øyeblikk", `<form method="post" id="f"><input type="hidden" name="email" value="${esc(email)}">
<div class="cf-turnstile" data-sitekey="${esc(env.TURNSTILE_SITEKEY)}" data-callback="done" data-theme="dark"></div></form>
<noscript><p>Skru på JavaScript for å melde deg på.</p></noscript>
<script>function done(){document.getElementById("f").submit()}</script>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`);
    }

    const ip = request.headers.get("cf-connecting-ip") ?? "";
    if (!(await env.LIMIT.limit({ key: ip })).success)
      return page("wow", "Prøv igjen om et minutt", back, 429);
    const verdict = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: String(check), remoteip: ip }),
    }).then((r) => r.json<{ success: boolean }>());
    if (!verdict.success) return page("hmm", "Prøv en gang til", back, 403);

    // Nothing here tells whether the address was on the list already. At most one email per address every ten minutes
    const now = Date.now();
    const row = await env.DB.prepare(
      `INSERT INTO subscriber (email, token, asked_at) VALUES (?1, ?2, ?3)
       ON CONFLICT (email) DO UPDATE SET asked_at = ?3 WHERE asked_at < ?3 - 600000
       RETURNING token, confirmed_at`
    ).bind(email, crypto.randomUUID(), now).first<{ token: string; confirmed_at: number | null }>();
    if (row) {
      const already = row.confirmed_at !== null; // told in the email only
      const link = `${env.MAILER}/${already ? "avmeld" : "bekreft"}?t=${row.token}`;
      const label = already ? "Meld meg av" : "Ja, gi meg varsel";
      // Markus may have put them on the list: say what this is and who it's from
      const [before, after] = already
        ? ["Du får allerede en e-post når det kommer noe nytt på bildebloggen fra turen til meg (og Noah!).", ""]
        : [
            "Heisann! E-posten din ble lagt inn på bildebloggen fra turen til meg (og Noah!) i Kina. Der legger vi ut bilder og videoer, helst hver dag. Vil du ha en e-post når det kommer noe nytt? Trykk under, og så på knappen på siden som åpnes.",
            "Vil du ikke ha varsel, trenger du ikke gjøre noe.",
          ];
      const blog = `${env.SITE}/live`;
      try {
        await env.EMAIL.send({
          from: FROM,
          to: email,
          subject: already ? "Du er allerede med" : "Vil du følge turen vår?",
          text: [before, `${label}: ${link}`, after, `Se bloggen: ${blog}`, "Hilsen Markus"].filter(Boolean).join("\n\n") + "\n",
          html: layout(
            `<pre aria-hidden="true" style="${FACE_STYLE}">${face(already ? "grin" : "happy")}</pre>` +
            `<p style="margin:0 0 24px">${before}</p>` +
            `<p style="margin:0 0 24px"><a href="${link}" style="color:#111;font-weight:600">${label}</a></p>` +
            (after && `<p style="margin:0 0 24px">${after}</p>`) +
            `<p style="margin:0 0 24px">Hilsen Markus</p>` +
            `<p style="font-size:13px"><a href="${blog}" style="color:#777">Se bloggen</a></p>`
          ),
        });
      } catch (error) {
        console.error("Sign-up email failed", (error as { code?: string }).code, (error as Error).message);
        await env.DB.prepare("UPDATE subscriber SET asked_at = 0 WHERE email = ?").bind(email).run();
        return page("hmm", "Prøv igjen senere", back, 502);
      }
    }
    return page("wink", "Sjekk e-posten din", `<p>Eller søppelposten.</p>${back}`);
  },

  async scheduled(_: ScheduledController, env: Env) {
    if (env.SENDING !== "on") return console.log("Sending is off");
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM subscriber WHERE confirmed_at IS NULL AND asked_at < ?").bind(now - 7 * DAY),
      env.DB.prepare("DELETE FROM outbox WHERE sent_at < ?1 OR tries >= ?2").bind(now - 7 * DAY, MAX_TRIES),
    ]);
    await queueNewPosts(env, now);
    await sendOutbox(env);
  },
} satisfies ExportedHandler<Env>;

async function queueNewPosts(env: Env, now: number) {
  // By when it was shared, not the date on it. Edited older posts are in `announced` already. Without a token only published posts come back
  const query = `*[_type == "post" && defined(slug.current) && _updatedAt > $since] | order(_createdAt asc) {
    _id, title, "slug": slug.current }`;
  const params = new URLSearchParams({ query, $since: JSON.stringify(new Date(now - 3 * DAY).toISOString()) });
  const response = await fetch(`${env.SANITY}/v2024-03-03/data/query/production?${params}`);
  if (!response.ok) throw new Error(`Sanity answered ${response.status}`);
  const { result } = await response.json<{ result: Post[] }>();
  const { results } = await env.DB.prepare("SELECT post_id FROM announced").all<{ post_id: string }>();
  const known = new Set(results.map((r) => r.post_id));
  const posts = result.filter((p) => !known.has(p._id));
  if (!posts.length) return;
  // All or nothing, so a crash can't announce posts without queueing them
  await env.DB.batch([
    ...posts.map((p) => env.DB.prepare("INSERT INTO announced (post_id, at) VALUES (?, ?)").bind(p._id, now)),
    env.DB.prepare("INSERT INTO outbox (email, posts) SELECT email, ? FROM subscriber WHERE confirmed_at IS NOT NULL").bind(JSON.stringify(posts)),
  ]);
}

async function sendOutbox(env: Env) {
  const { results } = await env.DB.prepare(
    `SELECT o.id, o.email, o.posts, s.token FROM outbox o JOIN subscriber s ON s.email = o.email WHERE o.sent_at IS NULL AND o.tries < ?`
  ).bind(MAX_TRIES).all<{ id: number; email: string; posts: string; token: string }>();
  let sent = 0;
  for (const row of results) {
    // Marked before sending: a crash can lose one email, never send it twice
    const claim = await env.DB.prepare("UPDATE outbox SET sent_at = ?, tries = tries + 1 WHERE id = ? AND sent_at IS NULL").bind(Date.now(), row.id).run();
    if (!claim.meta.changes) continue;
    try {
      await env.EMAIL.send(postEmail(env, row.email, row.token, JSON.parse(row.posts)));
      sent++;
    } catch (error) {
      console.error("Send failed", row.id, (error as { code?: string }).code, (error as Error).message);
      await env.DB.prepare("UPDATE outbox SET sent_at = NULL WHERE id = ?").bind(row.id).run();
    }
  }
  if (results.length) console.log(`Sent ${sent} of ${results.length}`);
}

function postEmail(env: Env, to: string, token: string, posts: Post[]) {
  const unsubscribe = `${env.MAILER}/avmeld?t=${token}`;
  const link = (p: Post) => `${env.SITE}/live#post-${encodeURIComponent(p.slug)}`;
  return {
    from: FROM,
    to,
    subject: posts.length === 1 ? posts[0].title : `${posts.length} nye poster: ${posts[posts.length - 1].title}`,
    text: `${posts.map((p) => `${p.title}\n${link(p)}`).join("\n\n")}\n\n--\nMeld meg av: ${unsubscribe}\n`,
    // No pictures: with one, Gmail files it under Promotions
    html: layout(
      `<pre aria-hidden="true" style="${FACE_STYLE}">${face("bell")}</pre>` +
      posts.map((p) => `<p style="margin:0 0 24px">${esc(p.title)}<br><a href="${esc(link(p))}" style="color:#111;font-weight:600">Se posten</a></p>`).join("") +
      `<p style="font-size:13px"><a href="${unsubscribe}" style="color:#777">Meld meg av</a></p>`
    ),
    headers: { "List-Unsubscribe": `<${unsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

const layout = (body: string) =>
  `<!doctype html><html lang="nb"><body style="margin:0;padding:24px;font:16px/1.6 -apple-system,system-ui,sans-serif;color:#111"><div style="max-width:520px;margin:0 auto">${body}</div></body></html>`;
