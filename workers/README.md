# The Telegram relay

Twenty lines on Cloudflare Workers that let Telegram push instead of being
polled. Everything else stays in this repository.

## Why

GitHub's scheduler is not a clock. A cron asking for every fifteen minutes
fires about **twice a day** on a free public repository, at arbitrary times —
measured over six days in December 2026, during which a tagged post sat unseen
because no run happened to land inside its send window.

Polling is fine for *finding* posts, which can wait. It is useless for
*answering* her, because a tap would sit for hours. So Telegram pushes.

## What it does

| Telegram sends | relay forwards | the workflow then |
|---|---|---|
| `channel_post` | `telegram-post`, no payload | reads the channel and sends her a card |
| `callback_query` | `telegram-tap` **with the tap** | publishes or drops it |

A post carries no payload because the workflow already reads the channel's
public page, which also gives it the cover as a URL rather than a file id.

A tap **must** be forwarded whole. Setting a webhook disables `getUpdates`
completely, so a tap cannot be fetched afterwards — if the relay drops it, it
is gone.

## Two places to put it

`telegram-relay.js` for Cloudflare Workers, `relay.php` for her cPanel. They
do the same thing; pick whichever is less trouble.

| | Cloudflare | her cPanel |
|---|---|---|
| new account | yes | no — already paid for |
| HTTPS | provided | already there, real certificate |
| reachable by Telegram | certainly | **untested** — an Iranian host |
| extra moving part | another service | one file next to the panel |

The cPanel route avoids a new account, and the hosting is paid for either way.
The open question is whether Telegram's servers can reach it. `getWebhookInfo`
answers that within a minute of pointing Telegram at it, so it is worth trying
first rather than guessing.

## Setting it up

1. **Add the bot to the channel as an admin.** Without this Telegram sends no
   `channel_post` at all, and nothing here fires. Read access is enough.

2. **Put the relay somewhere.** Either Cloudflare dashboard → Workers →
   Create → paste `telegram-relay.js`, or upload `relay.php` to the
   `panel.charsoo-mag.ir` document root. Note the URL.

3. **Give it three values.** On Cloudflare these are encrypted variables; on
   cPanel they go in `relay-config.php` beside the script:

   | name | value |
   |---|---|
   | `REPO` / `repo` | `rezaska/charsoopub` |
   | `GITHUB_TOKEN` / `token` | fine-grained PAT, this repo only, **Contents: read & write** |
   | `TELEGRAM_SECRET` / `secret` | any long random string; used again in step 4 |

4. **Point Telegram at it**, with the same secret:

   ```sh
   curl -s "https://api.telegram.org/bot<TOKEN>/setWebhook" \
     -d "url=https://<worker>.workers.dev" \
     -d "secret_token=<TELEGRAM_SECRET>" \
     -d 'allowed_updates=["channel_post","callback_query"]'
   ```

## Checking and undoing it

```sh
curl -s "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"   # url, pending, last error
curl -s "https://api.telegram.org/bot<TOKEN>/deleteWebhook"    # back to polling
```

`getWebhookInfo` is the first place to look if cards stop arriving:
`last_error_message` says whether Telegram could reach the worker at all.

## What this gives up

Polling is forgiving — a failed run is simply picked up by the next one. A
webhook is not: Telegram retries for a while and then drops the update. The
scheduled run stays on as a backstop, but it can only find *posts*. It cannot
recover a lost tap, because with a webhook live there is nothing to poll.

In practice a lost tap costs one more tap. The card keeps its buttons until
something answers it.
