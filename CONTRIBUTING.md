# Contributing

Thank you for helping improve LibreMail for Proton.

## Before opening an issue

- Search existing issues first.
- Remove email addresses, tokens, message content and other private data from
  screenshots and logs.
- Include the LibreMail version and Chrome version.
- Describe the smallest sequence that reproduces the problem.

Security vulnerabilities must be reported privately as described in
[`SECURITY.md`](SECURITY.md), not in a public issue.

## Pull requests

Keep changes focused and preserve the project's single purpose. New code must
not add advertising, analytics, telemetry, remotely hosted executable code or
unrelated host permissions.

Before submitting:

```powershell
npm run check
npm run package
```

Update documentation and tests when behavior, permissions or data handling
changes. By contributing, you agree that your contribution is provided under
the repository's MIT License.
