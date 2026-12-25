# Contributing to KnightForge

Thanks for your interest! Bug reports and ideas are welcome through
[GitHub Issues](https://github.com/MaxMil45/Chess_Project/issues).

## Development setup

```bash
npm install
npm run dev
```

Before opening a pull request:

1. `npm run build` must pass (it type-checks the whole project).
2. If you changed drills, openings or engine code, run `npm run verify-drills`.
3. Test the change in the browser. If it touches anything desktop-specific, also test `npm run app:dev`.

## Things to know

- The web app and the desktop app share all code. The Content-Security-Policy lives in both
  `vercel.json` and `src-tauri/tauri.conf.json`; keep them in sync.
- Database schema (`src/db/database.ts`): never edit an existing `this.version(n)` block. Add a new version.
- Keep the app serverless: no backend, and no outside requests except the Chess.com and Lichess APIs.
- Desktop Rust builds live in `src-tauri/target/`; run `cargo clean` (or `cargo clean --profile dev` to keep release bundles) in `src-tauri/` to clear them.

By contributing, you agree that your contributions are licensed under the GPL-3.0-or-later.
