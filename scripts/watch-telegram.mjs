/**
 * Watches the publisher's Telegram channel and puts tagged posts on the site,
 * once she has approved each one.
 *
 * Runs every fifteen minutes from GitHub Actions. There is no server: a
 * machine starts, this takes a few seconds, and it is gone. Because approvals
 * cannot arrive by webhook without one, each run asks Telegram what happened
 * since last time. The schedule is therefore the response time — she taps, and
 * the site changes within about a quarter of an hour.
 *
 * She marks a post for the site when she writes it:
 *
 *   #سایت_خبر        a news item
 *   #سایت_کتاب       a book
 *   #سایت_فصلنامه    an issue of the quarterly
 *
 * Untagged posts are ignored. That is the safe direction: forgetting a tag
 * means nothing happens, and nothing untagged can reach the site by accident.
 *
 * Each run does two things:
 *
 *   1. new tagged post  → send her the draft with منتشر کن / نه
 *   2. a tap since last → publish it, or drop it
 *
 * Everything written is a draft. See scripts/telegram-parse.mjs for what a
 * post's text can and cannot give: the short version is that an issue's
 * season, year and accent colour are printed on the cover and appear in no
 * post, so an issue lands incomplete and flagged for the panel.
 */
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tagOf, parseBook, parseIssue, parseNews, slugify, toFa } from "./telegram-parse.mjs";
import { sendDraft, sendPhotoDraft, ackTap, settle, notify, taps } from "./telegram-api.mjs";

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

/**
 * An excerpt of the post in her own words.
 *
 * She wrote the post, so the card has to show enough of it for her to know
 * which one it is. Without this she sees only our reading of it and has to
 * take on trust that the right post was picked up.
 */
function excerpt(text) {
  const t = text.replace(/#[\w\u0600-\u06FF_]+/g, "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length > 220 ? `${t.slice(0, 215).replace(/\s\S*$/, "")}…` : t;
}

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Quiet hours, rather than send windows.
 *
 * This began as "only send at 23:00 and 07:00", which she asked for. It did
 * not survive contact with GitHub's scheduler: a cron set to every fifteen
 * minutes actually fires about twice a day on a free public repository, at
 * arbitrary times. Over six days exactly one run landed inside a one-hour
 * window, so a tagged post sat unseen for a day and would have sat there
 * indefinitely. A narrow window needs a dependable clock, and there isn't one.
 *
 * So the rule is inverted: send as soon as a post is found, unless it is the
 * middle of the night in Tehran, in which case hold until morning. She is not
 * woken, and nothing can rot in the queue waiting for a coincidence.
 */
const QUIET_UNTIL = 7; // Tehran hour when it is polite to resume
const QUIET_FROM = 0;
const tehranHour = () =>
  Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tehran", hour: "numeric", hour12: false,
  }).format(new Date()));

/** A short, readable summary of what we think the post is. */
function describe(kind, d) {
  if (kind === "news") return `<b>خبر</b>\n${d.title}${d.summary ? `\n\n${d.summary}` : ""}`;
  if (kind === "book")
    return [
      "<b>کتاب</b>",
      d.title,
      d.author ? `نویسنده: ${d.author}` : null,
      d.translator ? `مترجم: ${d.translator}` : null,
      `قالب: ${d.form}`,
    ].filter(Boolean).join("\n");
  return [
    "<b>شماره‌ی فصلنامه</b>",
    `شماره: ${toFa(d.number)}`,
    d.play ? `ویژه‌نامه‌ی: ${d.play}` : "ویژه‌نامه: مشخص نشد",
    "",
    "<i>فصل، سال و رنگ شاخص روی جلد است و در متن پست نیامده — بعد از انتشار در پنل اضافه کنید.</i>",
  ].join("\n");
}

const main = async () => {
  const state = JSON.parse(await readFile(STATE, "utf8"));
  state.pending ??= {};
  state.holding ??= {};
  state.lastUpdateId ??= 0;

  if (!token || !chatId) {
    console.error("[watch] approval is on but TELEGRAM_BOT_TOKEN/CHAT_ID are missing");
    process.exit(1);
  }

  /* ---- 1. anything she has tapped ----------------------------------- */
  /*
   * Two ways a tap arrives, and only one of them works at a time. Setting a
   * webhook disables getUpdates outright — Telegram offers one or the other —
   * so once the relay is live the tap is handed to us by the workflow and
   * polling is dead. taps() fails harmlessly in that state, which keeps the
   * scheduled run useful as a backstop for finding posts.
   */
  const handed = process.env.TELEGRAM_TAP;
  let items = [], highest = state.lastUpdateId;
  if (handed) {
    const t = JSON.parse(handed);
    const [verb, postId] = String(t.data ?? "").split(":");
    items = [{ tapId: t.tapId, verb, postId, messageId: t.messageId, chatId: t.chatId }];
    console.log(`[watch] tap handed over by the relay: ${t.data}`);
  } else {
    ({ items, highest } = await taps(state.lastUpdateId));
  }
  const published = [], dropped = [];
  for (const tap of items) {
    const item = state.pending[tap.postId];
    if (!item) { await ackTap(tap.tapId, "این مورد دیگر در صف نیست"); continue; }
    if (tap.verb === "no") {
      delete state.pending[tap.postId];
      dropped.push(item.label);
      await ackTap(tap.tapId, "نادیده گرفته شد");
      await settle(tap.chatId, tap.messageId, `❌ <s>${item.label}</s>\nمنتشر نشد.`, item.hasPhoto);
      continue;
    }
    const post = { id: Number(tap.postId), date: item.date, images: item.images };
    const made =
      item.kind === "news" ? await addNews(post, item.data)
      : item.kind === "book" ? await addBook(post, item.data)
      : await addIssue(post, item.data);
    delete state.pending[tap.postId];
    await ackTap(tap.tapId, made?.duplicate ? "از قبل در سایت هست" : "منتشر شد");
    if (made?.duplicate) {
      console.log(`[watch] already present, nothing written: ${made.duplicate}`);
      await settle(tap.chatId, tap.messageId, `ℹ️ ${item.label}\nاز قبل در سایت موجود است.`, item.hasPhoto);
    } else if (made) {
      published.push(made.label);
      await settle(tap.chatId, tap.messageId, `✅ ${item.label}\nتا چند دقیقه‌ی دیگر روی سایت است.`, item.hasPhoto);
    }
  }
  state.lastUpdateId = highest;

  /* ---- 2. new tagged posts go into the holding queue ---------------- */
  const posts = await fetchPosts();
  const fresh = posts.filter((p) => p.id > state.lastPostId);
  console.log(`[watch] ${posts.length} on the page, ${fresh.length} newer than ${state.lastPostId}`);

  let unreadable = [];
  for (const post of fresh) {
    const kind = tagOf(post.text);
    if (!kind) continue;
    const parsed =
      kind === "news" ? parseNews(post.text)
      : kind === "book" ? parseBook(post.text)
      : parseIssue(post.text);
    if (!parsed.ok) { unreadable.push(`${post.id}: ${parsed.why}`); continue; }
    state.holding[post.id] = { kind, data: parsed.data, date: post.date, images: post.images, text: post.text };
  }

  /* ---- 3. at her hours, send whatever is holding -------------------- */
  const hour = tehranHour();
  const sendNow = !(hour >= QUIET_FROM && hour < QUIET_UNTIL);
  const waiting = Object.keys(state.holding).length;
  let asked = 0;

  if (waiting && !sendNow)
    console.log(`[watch] ${waiting} waiting; Tehran is ${hour}:00, holding until ${QUIET_UNTIL}:00`);

  for (const [postId, held] of sendNow ? Object.entries(state.holding) : []) {
    const { kind, data: parsedData } = held;
    const post = { id: Number(postId), text: held.text, images: held.images, date: held.date };
    const parsed = { data: parsedData };
    const label = kind === "issue"
      ? `شماره‌ی ${toFa(parsed.data.number)}`
      : parsed.data.title;
    const quote = excerpt(post.text);
    /*
     * Say that the tap takes a while. Without a server the answer comes from
     * the next scheduled run, by which time Telegram's own "button pressed"
     * popup has long expired — so the tap looks like it did nothing at all.
     * The message changing is the real confirmation; this says to wait for it.
     */
    const body =
      describe(kind, parsed.data) +
      (quote ? `\n\n<blockquote>${esc(quote)}</blockquote>` : "") +
      "\n\n<i>بعد از زدن دکمه تا چند دقیقه طول می‌کشد؛ وقتی انجام شد همین پیام تغییر می‌کند.</i>";
    const hasPhoto = Boolean(post.images[0]);
    const msg = hasPhoto
      ? await sendPhotoDraft(chatId, post.images[0], body, post.id)
      : await sendDraft(chatId, body, post.id);
    state.pending[post.id] = {
      kind, data: parsed.data, label, date: post.date,
      images: post.images, hasPhoto, messageId: msg?.message_id,
    };
    delete state.holding[postId];
    asked++;
  }

  const newest = posts.at(-1)?.id ?? state.lastPostId;
  if (!dryRun) {
    if (newest > state.lastPostId) state.lastPostId = newest;
    await writeFile(STATE, `${JSON.stringify(state, null, 2)}\n`);
  }

  console.log(`[watch] taps read: ${items.length}`);
  for (const p of published) console.log(`[watch] published ${p}`);
  for (const d of dropped) console.log(`[watch] dropped ${d}`);
  if (asked) console.log(`[watch] asked about ${asked} post(s)`);
  for (const u of unreadable) console.log(`[watch] ! could not read ${u}`);

  if (unreadable.length)
    await notify(chatId, `⚠️ پستی برچسب خورده بود ولی خوانده نشد:\n${unreadable.join("\n")}\n\nلطفاً از پنل اضافه کنید: https://panel.charsoo-mag.ir`);

  if (process.env.GITHUB_OUTPUT)
    await writeFile(process.env.GITHUB_OUTPUT,
      `changed=${published.length > 0 || asked > 0 || dropped.length > 0}\n` +
      `unreadable=${unreadable.length}\n` +
      `detail=${unreadable.join(" | ").replace(/\n/g, " ").slice(0, 400)}\n`,
      { flag: "a" });
};

main().catch((e) => { console.error("[watch]", e.message); process.exit(1); });
