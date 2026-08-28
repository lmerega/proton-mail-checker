# Threat model

## Assets

- Proton credentials while authentication is in progress.
- Access and refresh tokens.
- Mailbox key passwords and decrypted private keys.
- Decrypted message bodies, drafts and attachments.
- Contact, calendar and account metadata.

## Trust boundaries

- LibreMail extension pages and service worker.
- Chrome extension storage and the local browser profile.
- Official Proton HTTPS services under `proton.me`.
- Untrusted message HTML, links, remote images and attachments.

## Controls

- Chrome Manifest V3 and a restrictive content security policy.
- No remotely hosted executable code.
- No analytics, advertising, telemetry, license server or project backend.
- Host permission restricted to Proton services.
- SRP authentication; the plaintext password is not persisted after login.
- TOTP and FIDO2 flows are executed only through extension UI or official
  Proton origins.
- AES-GCM encrypted storage for session material and unsent drafts.
- Decrypted private keys and message bodies remain in memory where practical.
- HTML messages render in a sandbox with script removal, protocol filtering and
  remote-content controls.
- Destructive actions require explicit identifiers; permanent deletion asks
  for confirmation.
- Chrome Sync contains preferences and display metadata only, never secrets.

## Residual risks

- Proton's private web-service interfaces can change without notice.
- A compromised Chrome profile or device can access both encrypted values and
  their local wrapping key.
- Bugs in mail actions can alter or delete server-side data.
- Supply-chain vulnerabilities may exist in bundled cryptographic libraries.
- The extension is an independent client and has not been audited by Proton.

