# Notes for the Chrome Web Store reviewer

LibreMail's single purpose is to let users check and manage their own Proton
Mail account from the Chrome toolbar.

## Basic review flow

1. Install the submitted ZIP and pin LibreMail to the Chrome toolbar.
2. Open the popup, choose **Menu → Mailboxes — Add account** and sign in with a
   Proton test account.
3. The popup displays unread messages. Open a message to test preview/reply, or
   use **Write** to test composition.
4. Open **Menu → Preferences** to test polling and notification settings.
5. Remove the test account from the mailbox management screen.

The extension has no license key, trial, subscription, payment or external
LibreMail account. All network requests used for mail functionality go directly
to official `*.proton.me` services.

Because authentication is required to demonstrate mailbox functionality, a
dedicated Proton test account may be supplied privately in the reviewer notes
field if the dashboard requests credentials. Never place reviewer credentials
in the public repository or store description.

Permission-by-permission explanations are available in
[`PERMISSIONS.md`](PERMISSIONS.md); privacy disclosures are in
[`PRIVACY-DISCLOSURES.md`](PRIVACY-DISCLOSURES.md).
