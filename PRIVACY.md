# LibreMail for Proton — Privacy Policy

Last updated: 28 August 2026

LibreMail for Proton ("LibreMail") is an independent, open-source Chrome
extension for accessing Proton Mail. LibreMail is not affiliated with Proton
AG.

## Single purpose

LibreMail's single purpose is to let a user check and manage their own Proton
Mail account from Chrome. Data is handled only when needed for that purpose.

## Data handled by the extension

To provide its features, LibreMail handles the following data:

- Proton username or email address, password, authentication tokens and
  account identifiers;
- email metadata and content, including senders, recipients, subjects,
  message bodies, labels and unread state;
- contacts used for recipient suggestions;
- drafts, replies, attachments, calendar invitations and other content the
  user chooses to create or open;
- extension settings, account display metadata and diagnostic information
  generated locally when diagnostic logging is explicitly enabled.

This includes personal communications, authentication information,
personally identifiable information and user-generated content as those terms
are used by the Chrome Web Store.

## How data is used and transmitted

Data is used only to authenticate with Proton, check mail, display messages,
send user-requested messages, perform user-requested mailbox actions and
provide related features described in the store listing.

Network requests are sent directly from the extension to official Proton
domains over HTTPS. LibreMail has no project-operated application server and
does not route mailbox data through the developer. Data is not sold, used for
advertising, used for creditworthiness or lending, or transferred to data
brokers.

LibreMail does not use analytics, advertising pixels or third-party telemetry.
No human is given access to mailbox data by the extension.

## Local storage and retention

Chrome-managed local storage may contain account metadata, preferences,
authentication/session material, encrypted drafts, pending attachments and an
optional message-list cache. Temporary decrypted keys and message bodies are
kept in memory and are not intentionally written to persistent storage.

If Chrome Sync is enabled by the user inside LibreMail, only extension
preferences and account display settings are synchronized through Chrome
Sync. Passwords, authentication tokens, private keys and message bodies are
not intentionally placed in Chrome Sync.

Locally stored data remains until the user removes an account, clears the
relevant cache/data option, or uninstalls the extension. Chrome may retain
synced preferences according to the user's Google/Chrome Sync settings.

## Browser access

LibreMail runs content scripts only on `*.proton.me` pages. That access is used
for Proton authentication, CAPTCHA and security-key flows, and for opening the
correct Proton Mail account. LibreMail does not collect general browsing
history.

## Security

LibreMail uses HTTPS for Proton communications and Chrome extension storage
APIs for local state. The extension does not load remote executable code.
Security reports can be submitted using the instructions in
[`SECURITY.md`](../SECURITY.md).

## User choices and deletion

Users can remove an account in LibreMail to delete its local session material,
clear local caches from the extension preferences, disable Chrome Sync, or
uninstall LibreMail to remove Chrome-managed extension storage.

## Changes

Material changes to these practices will be documented in this policy and in
the extension's release notes before publication.

## Contact

Privacy questions may be submitted through the repository's public issue
tracker: <https://github.com/lmerega/proton-mail-checker/issues>.
