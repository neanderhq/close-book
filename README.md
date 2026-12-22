# Neander Month-End Close

Run month-end close from a recurring checklist or a prior close. Assign preparers and reviewers, collect private supporting files, resolve blockers, and sign off before closing the period.

## Run in Neander

Import the repository as a Neander project and launch the preview from the checkout you want to test. The project declares managed PostgreSQL, Identity Platform, Google Cloud Storage, SES, and EventBridge Scheduler in `.neander/compose.yaml`. The launcher supplies preview bindings. Run the migration with the preview's managed database before first use. Normal Publish runs the declared migration profile.

1. Create a verified account and set up a close workspace.
2. Invite preparers and reviewers from Team. Each invited person verifies the same email address before joining.
3. Start a close period. Choose tasks from the recurring checklist, or choose a prior month to copy its assignment and due-date offsets.
4. Assign work. The preparer records blockers, uploads evidence, and submits. The reviewer can return a task with feedback or sign off.
5. Close the period after every task is signed off. The activity records stay visible.

Reminders are optional per workspace. Enable them from Team after the app has an HTTPS origin the managed scheduler can reach. The reminder uses the current responsible person's email one day before the due date in UTC. Scheduled callbacks into a private preview require a reachable authorized origin. For a controlled Staging test, set the deployment's optional recipient allowlist to the designated test mailboxes before submitting email actions.

## Development

Use Node **24.22.3** and pnpm **11.18.0** from `mise.toml`.

```sh
pnpm install --frozen-lockfile
pnpm run migrate
pnpm dev
```

Use the launcher-provided runtime environment and keep any local secrets in ignored environment files. The root route can load without providers and explains when managed sign-in is unavailable. `/api/health` checks process liveness. `/api/ready` requires the migrated schema.

```sh
pnpm verify
pnpm audit --prod --audit-level high
pnpm exec playwright install chromium
pnpm test:product
```

The product test exercises the production Next.js build with disposable PostgreSQL and loopback provider protocol fixtures. By default it starts an isolated Docker PostgreSQL container. The template runner exercises the built publishing image with fictional seed and a persistence check. Run `neander-template check` and `neander-template verify` with the pinned tooling from Clone Lab for catalog preparation.

### Gallery

Run `pnpm gallery` in a clean checkout after the frozen dependency install and Playwright Chromium setup above. Use the same Linux and Chromium versions as CI for pixel comparisons. The command builds the standalone app and uses Docker PostgreSQL, loopback providers, and the fictional Aster & Finch workspace. It shuts down the app and database when the capture finishes.

The command writes the open close checklist, reviewer task, and closed period activity in manifest order to `.neander/screenshots/`. The Project checks workflow validates the manifest order on both fresh builds and compares the PNG files byte for byte. The PR's workflow run retains the successful set in the `close-book-gallery` artifact. Review those captures and add them to the application PR before merging.

`.neander/Dockerfile` pins Node and the managed `alpine-3-24` runtime base profile. Work in feature branches and use the required CI and protected-main workflow for changes. Keep application source private.
