## What and why

<!-- What does this change, and why? Link the issue if there is one. -->

## How it was verified

- [ ] `npm run lint && npm run typecheck && npm test`
- [ ] `npm run test:db` (if the database or accounting changed)
- [ ] `npm run test:e2e` (if UI or flows changed)
- [ ] `npm run test:engine` (if slicing changed)
- [ ] Screenshots at desktop and phone widths (if the UI changed)

## Checklist

- [ ] Models, G-code and toolpaths still never leave the device or reach browser storage
- [ ] Accounting changes go through database functions and have database tests
- [ ] New migrations come with a rollback in `supabase/rollbacks/`
- [ ] New dependencies have compatible licences and are listed in `THIRD_PARTY_NOTICES.md`
- [ ] No credentials, personal data, real household data or third-party binaries committed
