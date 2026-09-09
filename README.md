# LibreMail for Proton

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-lmerega-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black)](https://buymeacoffee.com/lmerega)

[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/libremail-for-proton/gchdlakigbokddaiabpcjdianapmodha) · [Official website](https://www.lucamerega.it/libremailforproton/) · [Privacy policy](https://www.lucamerega.it/libremailforproton/privacy/) · [Report an issue](https://github.com/lmerega/proton-mail-checker/issues)

LibreMail is an unofficial, free and open-source Chrome extension that lets
you check and manage Proton Mail from the browser toolbar.

> LibreMail is an independent community project. It is not affiliated with,
> endorsed by or sponsored by Proton AG. Proton and Proton Mail are trademarks
> of their respective owner.

## Highlights

- Multiple Proton Mail accounts in one dark, compact inbox.
- Background unread checks and optional desktop notifications.
- Local message preview, reply, compose and attachment handling.
- Mark as read, archive, snooze, move, label, star and delete actions.
- Calendar invitation support and verification-code detection.
- No subscription, advertising, analytics or project-operated mail server.
- Chrome Manifest V3; no remotely hosted executable code.

All mail traffic goes directly between the extension and Proton services.
LibreMail does not proxy or copy messages through a server operated by this
project.

## Configuration on another computer

Export/import and Chrome Sync transfer preferences and account display
identities, never passwords, tokens or encryption keys. Each computer keeps
its own independent Proton session.

- **Export** downloads a readable JSON backup containing the current
  preferences and mailbox identities. Keep the file private and delete it when
  it is no longer needed.
- **Import** applies a JSON backup without disconnecting mailboxes already
  authenticated on that computer. Imported mailboxes that are missing locally
  appear as **waiting for sign-in**; choose **Sign in** once and LibreMail
  automatically applies their imported settings.
- **Sync** uses the signed-in Chrome profile. Enable it separately on every
  computer using the same Chrome profile. LibreMail first merges mailbox
  identities already stored by Chrome, then uploads the combined configuration.
- If two computers initially contain different accounts, connected local
  accounts remain untouched and the accounts received from the other computer
  appear as waiting for sign-in. Their identities and display preferences are
  shared, but authentication is always completed separately on each computer.

## Install

Install LibreMail from its official [Chrome Web Store listing](https://chromewebstore.google.com/detail/libremail-for-proton/gchdlakigbokddaiabpcjdianapmodha).

### Install from source

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode**.
4. Choose **Load unpacked** and select the repository root.

For an early test, use a dedicated Proton account that does not contain
sensitive mail. Proton's private service interfaces can change independently
of this project.

## Privacy and security

- [Privacy policy](PRIVACY.md)
- [Security policy](SECURITY.md)

Credentials, tokens and mailbox data are used only to provide the extension's
mail features. The project has no analytics, advertising or telemetry backend.
See the privacy policy for the complete data-handling description.

## Project status

LibreMail is under active development. Bug reports and focused pull requests
are welcome.

## License and attribution

LibreMail is a modified fork of **Mail Checker for Proton Mail 1.13.3** by
Bjoern Olausson. It is independent and is not affiliated with, endorsed by or
sponsored by Proton AG. Proton and the related product names are trademarks of
their respective owner.

MIT License

Copyright (c) 2025-2026 Bjoern Olausson

Copyright (c) 2026 LibreMail contributors

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do
so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Third-party code includes OpenPGP.js (LGPL-3.0-or-later) and bcrypt.js
(Apache-2.0); their upstream notices remain in the distributed source files.
