/**
 * Turning a Telegram post into content, and the limits of doing so.
 *
 * The channel is the publisher's own, so a post is authoritative about what
 * exists — but not in a shape a machine reads cleanly. Everything here was
 * derived from the 482 posts imported by hand on 2026-12-02; the patterns
 * hold across those, which is the only evidence there is.
 *
 * What text cannot give us, at all:
 *   - an issue's season and year  — printed on the cover, never written
 *   - an issue's accent colour    — likewise
 *   - a usable cover image        — posts carry promo graphics with the cover
 *                                   inset at a position that differs per design
 *
 * So anything produced here is a draft. Every record is written with
 * needsReview/coverNeedsOriginal set, and the publisher finishes it in the CMS.
 */

/**
 * Arabic-script text arrives spelled several ways for the same word. شمارهٔ
 * carries a combining hamza; ي and ك are the Arabic forms of ی and ک. Folding
 * these away first means one pattern per idea rather than one per spelling.
 */
const fold = (s) =>
  s.normalize("NFC")
    .replace(/[\u064B-\u0654\u0670]/g, "")
    .replace(/\u064A/g, "\u06CC")
    .replace(/\u0643/g, "\u06A9")
    .replace(/\u0629/g, "\u0647");

/**
 * A name runs until the sentence turns to something else. Without this the
 * capture swallows the rest of the clause — "ناصر کوشان منتشر شد" instead of
 * "ناصر کوشان".
 */
// No \b here: JS word boundaries are defined on [A-Za-z0-9_], so they never
// fire after a Persian letter. Bound on whitespace or punctuation instead.
const NAME_END = /\s(?:منتشر|توسط|با|در|از|که|و|به|نشر|انتشارات|اثر|ترجمه|برنده|نامزد)(?=[\s\u200C]|$|[،.؛!])/;
const trimName = (s) => {
  if (!s) return undefined;
  const cut = s.search(NAME_END);
  const out = (cut > 1 ? s.slice(0, cut) : s).trim().replace(/[.،:؛]$/, "");
  return out.length > 1 ? out : undefined;
};

/** Persian and Arabic-Indic digits → ASCII, so Number() works. */
const digits = (s) =>
  s.replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
   .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));

/** ASCII digits → Persian, so the bot's messages read like the site does. */
export const toFa = (v) => String(v).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]);

/** The tags the publisher adds to mark a post for the site. */
export const TAGS = {
  "#سایت_خبر": "news",
  "#سایت_کتاب": "book",
  "#سایت_فصلنامه": "issue",
};

export const tagOf = (text) => {
  for (const [tag, kind] of Object.entries(TAGS)) if (text.includes(tag)) return kind;
  return null;
};

/** Strip the marker tags so they never reach the page. */
const clean = (text) =>
  Object.keys(TAGS).reduce((t, tag) => t.split(tag).join(""), text)
    .replace(/[‌‎‏⁦-⁩]/g, (m) => (m === "‌" ? m : ""))
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** «عنوان» — the publisher quotes titles consistently. */
const quoted = (t) => fold(t).match(/[«"]([^»"]{2,90})[»"]/)?.[1]?.trim();

const after = (t, re) => t.match(re)?.[1]?.trim().replace(/[.،:؛]$/, "");

const FORMS = [
  [/مجموعه[‌\s]*داستان/, "مجموعه داستان"],
  [/نمایشنامه/, "نمایشنامه"],
  [/رمان/, "رمان"],
  [/ناداستان/, "نظریه و پژوهش"],
];

const ORDINALS = {
  یکم: 1, دوم: 2, سوم: 3, چهارم: 4, پنجم: 5, ششم: 6, هفتم: 7, هشتم: 8,
  نهم: 9, دهم: 10, یازدهم: 11, دوازدهم: 12, سیزدهم: 13, چهاردهم: 14,
  پانزدهم: 15, شانزدهم: 16, هفدهم: 17, هجدهم: 18, نوزدهم: 19, بیستم: 20,
};

export function parseBook(text) {
  const t = clean(text);
  const title = quoted(t);
  if (!title) return { ok: false, why: "no «…» title in the post" };
  const f = fold(t);
  const author = trimName(after(f, /(?:نوشته[‌\s]*ی|نوشته|اثر)\s*#?([^\n،.؛]{2,45})/));
  const translator = trimName(after(f, /ترجمه[‌\s]*ی?\s*#?([^\n،.؛]{2,45})/));
  const form = FORMS.find(([re]) => re.test(f))?.[1] ?? "مجموعه داستان";
  return {
    ok: true,
    data: {
      title,
      author: author?.replace(/_/g, " "),
      translator: translator?.replace(/_/g, " "),
      form,
      origin: translator ? "ترجمه" : "تألیف",
    },
  };
}

export function parseIssue(text) {
  const t = clean(text);
  let number;
  const f = fold(t);
  const word = Object.keys(ORDINALS).find((w) => new RegExp(`شماره[‌\\s]*ی?[‌\\s]*${w}`).test(f));
  if (word) number = ORDINALS[word];
  if (!number) {
    const d = digits(f).match(/شماره[‌\s]*ی?[‌\s]*(\d{1,3})/);
    if (d) number = Number(d[1]);
  }
  if (!number) return { ok: false, why: "could not find the issue number" };
  // The theme is usually written as ویژه‌نامهٔ X, but it is also the one thing
  // a post gets wrong by omission — issue 12 named only its inner dossier.
  const play = after(f, /ویژه[‌\s]*نامه[‌\s]*ی?[‌\s]*«?([^»\n،.؛]{2,60})/);
  return { ok: true, data: { number, play: play ?? null } };
}

export function parseNews(text) {
  const t = clean(text);
  const lines = t.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { ok: false, why: "the post has no text" };
  // A headline is the first line, unless that line is a whole paragraph — in
  // which case use its first sentence and keep the rest as the summary.
  let title = lines[0];
  let rest = lines.slice(1).join("\n");
  if (title.length > 90) {
    const cut = title.search(/[.!؟]\s/);
    if (cut > 15) {
      rest = `${title.slice(cut + 1).trim()}\n${rest}`.trim();
      title = title.slice(0, cut + 1).trim();
    } else {
      title = `${title.slice(0, 80).replace(/\s\S*$/, "")}…`;
    }
  }
  const summary = rest.split("\n")[0]?.slice(0, 180) || undefined;
  return { ok: true, data: { title, summary, body: rest || t } };
}

export const slugify = (s, fallback) => {
  const map = { ا:"a",آ:"a",ب:"b",پ:"p",ت:"t",ث:"s",ج:"j",چ:"ch",ح:"h",خ:"kh",
    د:"d",ذ:"z",ر:"r",ز:"z",ژ:"zh",س:"s",ش:"sh",ص:"s",ض:"z",ط:"t",ظ:"z",ع:"a",
    غ:"gh",ف:"f",ق:"gh",ک:"k",گ:"g",ل:"l",م:"m",ن:"n",و:"v",ه:"h",ی:"y",ئ:"y",ء:"" };
  const out = [...s.normalize("NFC")]
    .map((c) => (map[c] !== undefined ? map[c] : /[a-z0-9]/i.test(c) ? c : " "))
    .join("")
    .trim().replace(/\s+/g, "-").toLowerCase().slice(0, 48).replace(/^-|-$/g, "");
  return out || fallback;
};
