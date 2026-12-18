# Security policy

## How the token is handled

- Telegram Bot Manager is a static site. It has no backend and no analytics.
- The bot token is used only in the browser to call the Bot API server (`https://api.telegram.org` by default, or the server set in “Advanced: API server”).
- The token is kept in `sessionStorage` (current tab) or, if “Remember on this device” is checked, in `localStorage`. “Disconnect” removes it.
- The portable HTML permits only its embedded scripts and styles through CSP hashes; it does not load external scripts.
- The optional Cloudflare Worker rejects requests whose `Origin` is not listed in `ALLOWED_ORIGIN` (and requests without an `Origin`) with 403; `ALLOWED_ORIGIN="*"` is an explicit opt-in to a public proxy.

## Reporting a vulnerability

For issues in this portable edition, use the repository's available [GitHub security reporting options](https://github.com/EdelweissFlower/telegram-bot-manager-portable/security). Do not include real tokens, environment files, or unredacted network traces in public issues. Issues affecting the upstream project can also be reported to [upstream security](https://github.com/f1devbin/telegram-bot-manager/security).

Localization discoveries are cached in localStorage by bot ID, API base URL, profile/command kind, and command scope. The cache stores language codes and no bot tokens. Disconnect clears tokens but retains this cache and the theme. The cache can be refreshed explicitly from the UI.

If you believe a bot token was exposed, revoke it immediately with [@BotFather](https://t.me/BotFather) → `/revoke`.
