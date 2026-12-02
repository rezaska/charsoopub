/**
 * The slice of the Telegram Bot API this needs.
 *
 * There is no server here, so approvals cannot arrive by webhook. Instead each
 * scheduled run asks for anything that happened since last time (getUpdates
 * with an offset) and acts on it. That is why the schedule is minutes rather
 * than daily: the gap between her tapping and the site changing is however
 * long until the next run.
 */
const api = (method) => `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`;

async function call(method, body) {
  const res = await fetch(api(method), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!json.ok) throw new Error(`${method}: ${json.description ?? res.status}`);
  return json.result;
}

export const sendDraft = (chatId, text, postId) =>
  call("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [[
        { text: "✅ منتشر کن", callback_data: `ok:${postId}` },
        { text: "❌ نه", callback_data: `no:${postId}` },
      ]],
    },
  });

/**
 * The cover has to be uploaded, not linked.
 *
 * Telegram's own CDN serves the channel's images from cdn*.telesco.pe, but the
 * Bot API cannot fetch those URLs — sendPhoto answers "failed to get HTTP URL
 * content". So the bytes are pulled here and posted as a file. If that fails
 * for any reason the draft still goes out as text, because losing the picture
 * is better than losing the card.
 */
export async function sendPhotoDraft(chatId, photoUrl, caption, postId) {
  const keyboard = {
    inline_keyboard: [[
      { text: "✅ منتشر کن", callback_data: `ok:${postId}` },
      { text: "❌ نه", callback_data: `no:${postId}` },
    ]],
  };
  try {
    const img = await fetch(photoUrl, { headers: { "user-agent": "Mozilla/5.0" } });
    if (!img.ok) throw new Error(`cdn ${img.status}`);
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", caption);
    form.append("parse_mode", "HTML");
    form.append("reply_markup", JSON.stringify(keyboard));
    form.append("photo", new Blob([await img.arrayBuffer()]), "cover.jpg");
    const res = await fetch(api("sendPhoto"), { method: "POST", body: form });
    const json = await res.json().catch(() => ({}));
    if (!json.ok) throw new Error(json.description ?? `http ${res.status}`);
    return json.result;
  } catch (e) {
    console.log(`[telegram] cover not sent (${e.message}); sending text only`);
    return call("sendMessage", {
      chat_id: chatId, text: caption, parse_mode: "HTML",
      disable_web_page_preview: true, reply_markup: keyboard,
    });
  }
}

/** Stops the spinner on her button. Telegram sulks if this never comes. */
export const ackTap = (id, text) =>
  call("answerCallbackQuery", { callback_query_id: id, text }).catch(() => {});

/** Replaces the buttons with the outcome, so an old message cannot be re-tapped. */
export async function settle(chatId, messageId, text, isPhoto) {
  const method = isPhoto ? "editMessageCaption" : "editMessageText";
  const body = { chat_id: chatId, message_id: messageId, parse_mode: "HTML", reply_markup: { inline_keyboard: [] } };
  if (isPhoto) body.caption = text; else body.text = text;
  await call(method, body).catch(() => {});
}

export const notify = (chatId, text) =>
  call("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }).catch(() => {});

/**
 * Everything since `offset`. Telegram keeps undelivered updates for 24 hours,
 * so a run that fails loses nothing — the next one still sees the taps.
 *
 * `message` is listed even though only taps are acted on. allowed_updates is
 * not a filter applied at read time: Telegram remembers it and stops queueing
 * the types left out. Asking for callback_query alone meant that after the
 * first run the bot could no longer see anyone's /start — a new person could
 * message it, get two delivery ticks, and be silently discarded, which is
 * precisely what happened while setting this up. Messages are read and thrown
 * away here, but the offset still advances past them so nothing accumulates.
 */
export async function taps(offset) {
  const res = await fetch(`${api("getUpdates")}?offset=${offset + 1}&timeout=0&allowed_updates=${encodeURIComponent('["message","callback_query"]')}`);
  const json = await res.json().catch(() => ({}));
  if (!json.ok) return { items: [], highest: offset };
  let highest = offset;
  const items = [];
  for (const u of json.result ?? []) {
    highest = Math.max(highest, u.update_id);
    const q = u.callback_query;
    if (!q?.data) continue;
    const [verb, postId] = q.data.split(":");
    items.push({ tapId: q.id, verb, postId, messageId: q.message?.message_id, chatId: q.message?.chat?.id });
  }
  return { items, highest };
}
