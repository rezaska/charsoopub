# Decisions

Answers from the client, and what each one settles. Updated 2026-11-08.

## Settled

**The quarterly is still publishing.** It did not stop after issue 8 — the
website simply stopped reporting it. The current issue number is still to be
confirmed, and any issue after 8 is missing from this repo entirely.

**No online sales.** The model stays as it was: show what is in print, and take
orders by phone, email or Instagram. Retailers remain کتاب‌فروشی پیشگاه،
ایران‌کتاب، پخش گسترش and نشر چشمه.

> No payment gateway, no cart, no stock sync. The `inStock` boolean and the
> `buyLinks` list cover everything required. A book with no `buyLinks` falls
> back to the contact paragraph, which is the normal case.

**Hosting: GitHub Pages.** Confirmed reachable from the client's network in
Tehran — 533 ms, images loading, no VPN. Deploying from `main` on every push.
Resolves the self-signed certificate problem too, since Pages issues HTTPS
automatically once the domain is pointed at it.

**GitHub is reachable**, so the client can sign in to the CMS at `/admin/`.
No fallback backend needed; PocketBase is off the table unless this changes.

**The old self-signed certificate is gone with the move.** GitHub issues HTTPS
for the domain automatically; browsers no longer block the site.

**The four-year gap is filled, from the Telegram channel.** Reading the whole
channel — 482 posts back to June 2020, not just the first page — recovered
issues 9, 10 and 11 and seven books published between 2023 and 2025. The
catalogue now runs to the current issue.

| | |
|---|---|
| Current issue number | **۱۲** — ملاقات بانوی سالخورده, پاییز ۱۴۰۵ |
| The three احمد آرام plays | این یارو آنتیگونه and روایت دیرهنگام یک گلوله…, published together in one volume; the third, پوتزو و مرد ژنده‌پوش, ran inside issue ۱۰ |
| رادیو چارسو | Announced 2025-12-30 as forthcoming, with ققنوس and استودیو رادیو پنجره. No post since confirms a launch, so no sitemap change yet |
| Instagram | **@charsoopub**, confirmed by the client. payamcharsoo.com lapsed in 2020 |

Two things the channel does **not** answer: whether برای یک بار هم که شده، زن باش
was ever published, and the contributor list.

**The repository is public.** Raised as a concern because `archive/` holds
112 MB of print-resolution cover artwork; the publisher was asked directly and
is fine with it. Free Pages requires it, so it stays public while hosted there.

## Still open

Published for the client as brief 02; keep the two in step.

| | Needed for |
|---|---|
| Is برای یک بار هم که شده، زن باش published? | A Booker winner sitting marked forthcoming |
| **Confirmed contributor list** | `/people`, and filling out the About page |
| Is the ۰۲۱ landline still live? | It is on every page; tied to the old office |
| Back-issue PDFs | Real tables of contents instead of a cover and a paragraph |
| Cover originals ۳، ۴، ۵، ۸ + 4 book covers | Below usable resolution, or cropped from promo graphics |

**The domain is pointed.** Done 2026-11-26: the apex now answers from GitHub
Pages and the site is live on `charsoo-mag.ir`. Mail stayed on the old server
untouched, by moving it off the apex first. `docs/domain.md` has the records and
the rollback.

On contributors: the names are recoverable from the archived page text, and
that is where the Peter Brook and Barba interviews were found. But a list
assembled by us from 2017 marketing copy is a poor substitute for one the
publisher confirms — so it is a question, not an inference. `/people` and the
About page both wait on it.
