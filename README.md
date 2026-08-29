# LibreMail for Proton

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-lmerega-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black)](https://buymeacoffee.com/lmerega)

[Official website](https://www.lucamerega.it/libremailforproton/) · [Privacy policy](https://www.lucamerega.it/libremailforproton/privacy/) · [Report an issue](https://github.com/lmerega/proton-mail-checker/issues)

LibreMail is an unofficial, free and open-source Chrome extension that lets
you check and manage Proton Mail from the browser toolbar.

> LibreMail is an independent community project. It is not affiliated with,
> endorsed by or sponsored by Proton AG. Proton and Proton Mail are trademarks
> of their respective owner.

![LibreMail inbox](store-listing/assets/screenshots/01-dark-inbox.png)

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

## Install from source

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode**.
4. Choose **Load unpacked** and select the repository root.

For an early test, use a dedicated Proton account that does not contain
sensitive mail. Proton's private service interfaces can change independently
of this project.

## Build the Chrome Web Store package

Requires Node.js 22 or newer and PowerShell:

```powershell
npm run check
npm run package
```

The package is written to
`artifacts/libremail-for-proton-<version>-chrome.zip`, with `manifest.json` at
the ZIP root.

## Privacy and security

- [Privacy policy](docs/PRIVACY.md)
- [Security policy](SECURITY.md)
- [Threat model](docs/THREAT_MODEL.md)
- [Chrome permissions explained](store-listing/PERMISSIONS.md)

Credentials, tokens and mailbox data are used only to provide the extension's
mail features. The project has no analytics, advertising or telemetry backend.
See the privacy policy for the complete data-handling description.

## Project status

LibreMail is under active development. Bug reports and focused pull requests
are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before contributing.

## License and attribution

This project is distributed under the MIT License. It is a modified fork of
**Mail Checker for Proton Mail 1.13.3** by Bjoern Olausson. See [LICENSE](LICENSE)
and [NOTICE.md](NOTICE.md).
