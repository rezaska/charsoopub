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

export const sendPhotoDraft = (chatId, photo, caption, postId) =>
  call("sendPhoto", {
    chat_id: chatId,
    photo,
    caption,
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [[
        { text: "✅ منتشر کن", callback_data: `ok:${postId}` },
        { text: "❌ نه", callback_data: `no:${postId}` },
      ]],
    },
  });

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
 */
export async function taps(offset) {
  const res = await fetch(`${api("getUpdates")}?offset=${offset + 1}&timeout=0&allowed_updates=["callback_query"]`);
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
