# Security Policy

## Secrets

Do not commit real secrets, access keys, database URLs, callback tokens, provider tokens, private keys, customer exports, local databases, release bundles, or generated reports.

Use the checked-in example files only:

- `.env.example`
- `.env.pilot.example`
- `.env.preprod.example`
- `.env.production.example`

Real values must be injected by the deployment platform, CI secrets, or the target environment.

## Production Provider Boundary

The application must not store third-party provider secrets in frontend code. POS, CRM, WeCom, TicNote, SMS, payment, and LLM credentials belong in backend environment variables, provider proxy services, or a managed secret store.

Production mode must return `NOT_CONFIGURED` when a real provider is not configured. Mock success must not be treated as real provider success.
