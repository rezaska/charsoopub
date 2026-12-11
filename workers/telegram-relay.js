/**
 * A relay between Telegram and GitHub Actions. Deploy on Cloudflare Workers.
 *
 * Why this exists: GitHub's scheduler is not dependable enough to be the
 * clock. A cron asking for every fifteen minutes fires roughly twice a day on
 * a free public repository, so a tap could wait half a day before anything
 * happened. Telegram will push instead of being polled, but pushing needs
 * something always listening, and a scheduled job is not that.
 *
 * It is deliberately stupid. It verifies the request really came from
 * Telegram, pokes GitHub, and returns. All parsing and publishing stays in the
 * repository where it can be read and changed, rather than being split across
 * two places.
 *
 * Note that setting a webhook disables getUpdates completely — Telegram offers
 * one or the other. That is why a tap is forwarded in full: it cannot be
 * fetched afterwards. A channel post is not, because the workflow already
 * reads the channel's public page and will find it.
 *
 * Secrets (wrangler secret put, or the dashboard):
 *   TELEGRAM_SECRET  the same string given to setWebhook
 *   GITHUB_TOKEN     fine-grained PAT, this repo only, Contents: read & write
 *   REPO             rezaska/charsoopub
 */
export default {
  async fetch(request, env) {
    if (request.method !== "POST") return new Response("ok");

    // Telegram echoes this header back on every call. Anyone can find the
    // URL; only Telegram knows the secret.
    if (request.headers.get("x-telegram-bot-api-secret-token") !== env.TELEGRAM_SECRET)
      return new Response("forbidden", { status: 403 });

    let update;
    try { update = await request.json(); } catch { return new Response("ok"); }

    let event_type = null, client_payload = {};
    if (update.callback_query) {
      event_type = "telegram-tap";
      const q = update.callback_query;
      client_payload = {
        tap: JSON.stringify({
          tapId: q.id,
          data: q.data,
          messageId: q.message?.message_id,
          chatId: q.message?.chat?.id,
          hasPhoto: Boolean(q.message?.photo),
        }),
      };
    } else if (update.channel_post || update.edited_channel_post) {
      // Nothing to forward: the workflow reads the channel itself, which also
      // gives it the cover image as a URL rather than a file id.
      event_type = "telegram-post";
    }

    if (!event_type) return new Response("ok");

    // Always 200 to Telegram, even if GitHub is having a bad day — a non-2xx
    // makes Telegram retry the same update for hours.
    try {
      await fetch(`https://api.github.com/repos/${env.REPO}/dispatches`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.GITHUB_TOKEN}`,
          accept: "application/vnd.github+json",
          "content-type": "application/json",
          "user-agent": "charsoo-telegram-relay",
        },
        body: JSON.stringify({ event_type, client_payload }),
      });
    } catch (e) {
      console.log("dispatch failed:", e.message);
    }
    return new Response("ok");
  },
};
