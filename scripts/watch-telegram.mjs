/**
 * Watches the publisher's Telegram channel and adds tagged posts to the site.
 *
 * Runs once a day from GitHub Actions. There is no server: a machine starts,
 * this runs for a few seconds, and it is gone. State lives in
 * data/telegram-state.json, so a missed or failed run loses nothing — the next
 * one picks up from the last post actually handled.
 *
 * The publisher marks a post for the site with a tag:
 *
 *   #سایت_خبر        a news item
 *   #سایت_کتاب       a book
 *   #سایت_فصلنامه    an issue of the quarterly
 *
 * Untagged posts are ignored. That is the safe direction: forgetting a tag
 * means nothing happens, and she can still add it through the CMS. There is
 * no way for an untagged post to reach the site by accident.
 *
 * Everything written here is a draft. See scripts/telegram-parse.mjs for what
 * a post's text can and cannot tell us — the short version is that an issue's
 * season, year and accent colour exist only on the cover image, so an issue
 * lands incomplete and flagged for her to finish.
 */
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tagOf, parseBook, parseIssue, parseNews, slugify } from "./telegram-parse.mjs";

const CHANNEL = "charsoopub";
const STATE = "data/telegram-state.json";
const UA = "Mozilla/5.0 (compatible; charsoo-site-watcher/1.0; +https://charsoo-mag.ir)";

const token = process.env.TELEGRAM_BOT_TOKEN;
const chatId = process.env.TELEGRAM_CHAT_ID;
const dryRun = process.argv.includes("--dry-run");

/** Telegram's preview page renders the posts as plain HTML. */
async function fetchPosts() {
  const res = await fetch(`https://t.me/s/${CHANNEL}`, { headers: { "user-agent": UA } });
  if (!res.ok) throw new Error(`t.me returned ${res.status}`);
  const html = await res.text();
  const blocks = html.split('<div class="tgme_widget_message_wrap').slice(1);
  const posts = [];
  for (const b of blocks) {
    const id = b.match(/data-post="[^/]+\/(\d+)"/)?.[1];
    if (!id) continue;
    const date = b.match(/datetime="([^"]+)"/)?.[1]?.slice(0, 10) ?? null;
    const raw = b.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
    const text = raw
      .replace(/<br\s*\/?>/g, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&#33;/g, "!").replace(/&nbsp;/g, " ")
      .trim();
    const images = [...b.matchAll(/background-image:url\('(https:\/\/cdn[^']+)'\)/g)].map((m) => m[1]);
    posts.push({ id: Number(id), date, text, images });
  }
  return posts.sort((a, b) => a.id - b.id);
}

async function saveImage(url, dest) {
  const res = await fetch(url, { headers: { "user-agent": UA } });
  if (!res.ok) return false;
  await mkdir(dest.replace(/\/[^/]+$/, ""), { recursive: true });
  await writeFile(dest, Buffer.from(await res.arrayBuffer()));
  return true;
}

const yaml = (v) => `"${String(v).replace(/"/g, '\\"')}"`;

async function addNews(post, parsed) {
  const slug = `tg-${post.id}-${slugify(parsed.title, "khabar")}`;
  const path = `src/content/news/${slug}.md`;
  let image;
  if (post.images[0] && (await saveImage(post.images[0], `public/news/${slug}.jpg`)))
    image = `/news/${slug}.jpg`;
  const fm = [
    "---",
    `title: ${yaml(parsed.title)}`,
    `date: ${post.date}`,
    parsed.summary ? `summary: ${yaml(parsed.summary)}` : null,
    image ? `image: ${yaml(image)}` : null,
    "---",
    "",
    parsed.body,
    "",
  ].filter((l) => l !== null).join("\n");
  await writeFile(path, fm);
  return { path, label: parsed.title };
}

async function addBook(post, parsed) {
  if (await bookExists(parsed.title)) return { duplicate: `«${parsed.title}» is already in the catalogue` };
  const slug = `tg-${post.id}-${slugify(parsed.title, "ketab")}`;
  const path = `src/content/books/${slug}.md`;
  let cover;
  // The post carries a promo graphic, not a cover — the cover is inset in it at
  // a position that differs per design, so it is saved whole and flagged.
  if (post.images[0] && (await saveImage(post.images[0], `public/covers/books/${slug}.jpg`)))
    cover = `/covers/books/${slug}.jpg`;
  const fm = [
    "---",
    `title: ${yaml(parsed.title)}`,
    parsed.author ? `author: ${yaml(parsed.author)}` : null,
    parsed.translator ? `translator: ${yaml(parsed.translator)}` : null,
    `form: ${yaml(parsed.form)}`,
    `origin: ${yaml(parsed.origin)}`,
    cover ? `cover: ${yaml(cover)}` : null,
    "price: null",
    "order: 99",
    "needsReview: true",
    "---",
    "",
  ].filter((l) => l !== null).join("\n");
  await writeFile(path, fm);
  return { path, label: parsed.title };
}

/**
 * A re-announcement is ordinary — a pre-order post, then a published post, then
 * a launch event, all for the same issue. Without this an issue that is talked
 * about three times becomes three issues.
 */
async function issueExists(number) {
  const files = await readdir("src/content/issues");
  for (const f of files) {
    const body = await readFile(`src/content/issues/${f}`, "utf8");
    if (new RegExp(`^number:\\s*${number}\\s*$`, "m").test(body)) return true;
  }
  return false;
}

async function bookExists(title) {
  const files = await readdir("src/content/books");
  for (const f of files) {
    const body = await readFile(`src/content/books/${f}`, "utf8");
    if (body.includes(`title: "${title}"`)) return true;
  }
  return false;
}

async function addIssue(post, parsed) {
  if (await issueExists(parsed.number)) return { duplicate: `issue ${parsed.number} already exists` };
  const path = `src/content/issues/${String(parsed.number).padStart(2, "0")}-tg-${post.id}.md`;
  if (existsSync(path)) return null;
  let cover;
  if (post.images[0] && (await saveImage(post.images[0], `public/covers/issues/tg-${post.id}.jpg`)))
    cover = `/covers/issues/tg-${post.id}.jpg`;
  const fm = [
    "---",
    `number: ${parsed.number}`,
    `play: ${yaml(parsed.play ?? "—")}`,
    cover ? `cover: ${yaml(cover)}` : null,
    "price: null",
    "coverNeedsOriginal: true",
    "---",
    "",
    "<!-- Added automatically from Telegram. The season, the year and the accent",
    "     colour are printed on the cover and appear nowhere in the post, so they",
    "     are not set here — please add them in the panel. -->",
    "",
  ].filter((l) => l !== null).join("\n");
  await writeFile(path, fm);
  return { path, label: `شماره‌ی ${parsed.number}${parsed.play ? ` — ${parsed.play}` : ""}` };
}

async function notify(text) {
  if (!token || !chatId) { console.log("[watch] no bot credentials; skipping the message"); return; }
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  if (!res.ok) console.log(`[watch] telegram said ${res.status}`);
}

const main = async () => {
  const state = JSON.parse(await readFile(STATE, "utf8"));
  const posts = await fetchPosts();
  const fresh = posts.filter((p) => p.id > state.lastPostId);
  console.log(`[watch] ${posts.length} on the page, ${fresh.length} newer than ${state.lastPostId}`);

  const added = [], skipped = [];
  for (const post of fresh) {
    const kind = tagOf(post.text);
    if (!kind) continue;
    const parsed =
      kind === "news" ? parseNews(post.text)
      : kind === "book" ? parseBook(post.text)
      : parseIssue(post.text);
    if (!parsed.ok) { skipped.push(`${post.id}: ${parsed.why}`); continue; }
    const made =
      kind === "news" ? await addNews(post, parsed.data)
      : kind === "book" ? await addBook(post, parsed.data)
      : await addIssue(post, parsed.data);
    if (made?.duplicate) { skipped.push(`${post.id}: ${made.duplicate}`); continue; }
    if (made) added.push({ kind, ...made });
  }

  const highest = posts.at(-1)?.id ?? state.lastPostId;
  if (!dryRun && highest > state.lastPostId) {
    state.lastPostId = highest;
    await writeFile(STATE, `${JSON.stringify(state, null, 2)}\n`);
  }

  for (const a of added) console.log(`[watch] + ${a.kind}: ${a.path}`);
  for (const s of skipped) console.log(`[watch] ! could not parse ${s}`);

  if (added.length) {
    const lines = added.map((a) => `• ${a.kind}: ${a.label}`).join("\n");
    await notify(
      `Added to charsoo-mag.ir:\n\n${lines}\n\n` +
      `Live in a minute or two. Anything that needs correcting — the cover, ` +
      `an issue's season or colour — is in the panel: https://panel.charsoo-mag.ir`
    );
  } else if (skipped.length) {
    await notify(`A tagged post could not be read automatically:\n\n${skipped.join("\n")}\n\nPlease add it in the panel: https://panel.charsoo-mag.ir`);
  }

  console.log(added.length || skipped.length ? "[watch] done" : "[watch] nothing tagged");

  /*
   * A post she tagged but we could not read is the one failure that must not
   * be quiet: she would see nothing appear and have no way to know why. With
   * no bot message configured, the way to reach someone is to fail the run —
   * GitHub emails the repository owner. Reported after the commit step so
   * whatever did parse is still saved.
   */
  if (process.env.GITHUB_OUTPUT) {
    await writeFile(
      process.env.GITHUB_OUTPUT,
      `changed=${added.length > 0}\nunreadable=${skipped.length}\n` +
        `detail=${skipped.join(" | ").replace(/\n/g, " ").slice(0, 400)}\n`,
      { flag: "a" },
    );
  }
};

main().catch((e) => { console.error("[watch]", e.message); process.exit(1); });
