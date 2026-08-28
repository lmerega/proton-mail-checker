# LibreMail for Proton

LibreMail is a free and open-source Chrome extension for checking and managing
Proton Mail from the browser toolbar. It supports multiple accounts, encrypted
message reading, compose and reply, attachments, notifications and calendar
invitations through a focused LibreMail interface with essential preferences.

> **Early fork notice:** use a dedicated Proton account without sensitive mail
> for the first manual tests. Proton's service interfaces can change and this
> independent project is not affiliated with Proton AG.

## Principles

- Every extension feature is available without a subscription or license key.
- Mail traffic goes directly between the extension and Proton services.
- No analytics, advertising, telemetry or project-owned application server.
- Credentials and session data are never synchronized through Chrome Sync.
- Chrome Manifest V3 with no remotely hosted executable code.

## Development install

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Select **Load unpacked**.
4. Choose this repository folder.

Start with a dedicated test account. See `SECURITY.md` and
`docs/THREAT_MODEL.md` before using an important mailbox.

## Checks and Chrome Web Store package

```powershell
npm run check
npm run package
```

The package command creates `artifacts/libremail-for-proton-<version>-chrome.zip`.

## Attribution and license

This project is a modified MIT-licensed fork of **Mail Checker for Proton Mail
1.13.3** by Bjoern Olausson. See `LICENSE` and `NOTICE.md`.
