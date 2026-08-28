# Security policy

LibreMail handles authentication tokens, encrypted mailbox keys and decrypted
mail content. Treat every release as security-sensitive.

## Responsible reporting

Do not open a public issue containing credentials, tokens, private keys,
message content or diagnostic exports. Use GitHub private vulnerability
reporting once the repository is available.

## Testing guidance

- Start with a dedicated Proton account containing no sensitive mail.
- Never paste passwords, TOTP codes or tokens into issues or test fixtures.
- Review the network allowlist and extension permissions after every change.
- Treat downloaded messages and attachments as untrusted data.

## Current boundary

Secrets are encrypted at rest with AES-GCM, but the wrapping key lives in the
same Chrome profile. This protects against casual storage inspection and
accidental backup exposure, not a compromised device, browser profile or other
malicious extension with equivalent access.

