# Privacy

LibreMail has no analytics, advertising, telemetry, payment processing or
project-operated application server.

Mail, contacts, calendar and Drive requests are sent directly to official
Proton services. Authentication and human-verification flows may use Proton's
account and verification origins.

Chrome local storage contains account metadata, preferences and encrypted
session material. Optional Chrome Sync contains preferences and account display
metadata only. Decrypted private keys and message bodies are not intentionally
written to persistent storage; encrypted drafts and message-list caches are
stored only when their corresponding options are enabled.

Users can remove an account to delete its local session material or uninstall
the extension to remove its Chrome-managed storage.

