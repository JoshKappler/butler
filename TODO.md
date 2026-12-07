# TODO

Open work, newest first. Read this before starting on Butler. Delete an item once it ships.

## 1. Finish phone errands (code is done, not deployed)

Errands email a party until a human replies, then push the reply to the phone. Code is in
`remote/` (commit f6fa2d6); see `remote/README.md`. The Vercel project `butler-remote` is
created and linked from `remote/`. What is left, in order:

- [ ] Josh accepts the Upstash marketplace terms. Running the install command below prints
      the link if they are still unaccepted.
- [ ] Create the Redis database (auto-upgrade off, so it cannot start billing), run in `remote/`:
      `vercel --non-interactive integration add upstash/upstash-kv -n butler-redis -m primaryRegion=iad1 -m autoUpgrade=false -m eviction=false --no-env-pull`
- [ ] Josh adds these production values himself (`vercel env add NAME production --sensitive`
      in his own terminal; it prompts for the value). Never handle the values yourself.
      - `BUTLER_PASSCODE` (8+ characters, the phone sign-in)
      - `GMAIL_USER`, `GMAIL_APP_PASSWORD` (still open: which Gmail account sends)
      - `OPENAI_API_KEY` (the same key as in `%APPDATA%\Butler\.env`)
      - optional `BUTLER_SIGN_NAME`, `BUTLER_ABOUT` (name and unit, so drafts include them)
- [ ] Already set, do not regenerate: `BUTLER_TZ`, `BUTLER_DRAFT_MODEL`, `VAPID_PUBLIC_KEY`,
      `VAPID_PRIVATE_KEY`, `CRON_SECRET`, `BUTLER_PC_TOKEN` (also in Butler's `.env`),
      `BUTLER_SESSION_SECRET`.
- [ ] Deploy to production. Check that the `errands` schedule in `remote/vercel.json`
      (every 30 minutes) registers on the Hobby plan.
- [ ] Set `"relay": { "url": "https://<production url>" }` in `%APPDATA%\Butler\config.json`.
      Restart Butler from its Startup shortcut, not from an agent shell (the shell's job
      object kills it when the terminal closes).
- [ ] Verify for real, then screenshot the phone UI:
      - drafting works with the model in `BUTLER_DRAFT_MODEL` (untested; swap it if it fails)
      - one test errand to an address Josh picks, never the real recipient
      - a reply to that test is detected and the errand stops
      - push alerts arrive on the iPhone home-screen app

Rules that stay: nothing is sent until Josh presses Start; a reply is never fed to a model
that can act; daily and 14-day caps stay on.

## 2. Voice as a gateway to a stronger model

The voice model hands real tasks to headless Claude Code on Opus at high effort (Max plan,
no API key), and reports back.

## 3. Butler runs Claude Code sessions with full access

Examples Josh named: set up a Google Meet, go through his email and text him summaries.
Calendar and Meet access is unverified.

## 4. Job applications from a text

A text to Butler starts an agent that fills an application from the jobhunt repo and
uploads the resume.

## 5. One portal to all of Josh's APIs

Not designed yet. Ask Josh what it means before building.

## Known test failure

`recipes resolve their working folders` fails on Windows (a path joined with `/`). It
failed before the errands work too.
