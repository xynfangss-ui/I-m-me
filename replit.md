# Discord Moderation Bot

A Discord bot that provides private support tickets, moderation commands, audit logs, and persistent server leveling.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string
- Required secret: `DISCORD_BOT_TOKEN` — Discord bot token

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/api-server/src/discord/bot.ts` — Discord client, commands, event handlers, and permissions
- `lib/db/src/schema/index.ts` — PostgreSQL tables for guild settings, XP, and moderation cases
- `artifacts/api-server/src/routes/health.ts` — health and bot status endpoints

## Architecture decisions

- Slash commands are registered globally on startup so the bot works across every server it joins.
- Discord IDs are stored as text because Discord snowflakes exceed safe 32-bit integer ranges.
- XP is persisted in PostgreSQL and awarded once per member per minute to avoid spam farming.
- Ticket channels use Discord permission overwrites so each ticket is private by default.

## Product

- `/ticket setup log_channel:#channel` configures audit logs.
- `/ticket create` opens a private ticket; `/ticket close` closes it.
- `/warn`, `/mute`, `/kick`, `/ban`, and `/clear` provide permission-checked moderation.
- `/rank` and `/leaderboard` expose server XP progress.
- Moderation actions, ticket events, and level-ups are written to the configured log channel.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- The bot needs the `Guilds`, `Guild Messages`, and `Message Content` privileged intent enabled in the Discord Developer Portal.
- Invite the bot with the `bot` and `applications.commands` scopes and permissions for managing channels, messages, members, timeouts, and bans as needed.
- Run `/ticket setup` once in every server before expecting audit logs.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
