# 0003. Framework agnosticism

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Better Auth runs on Next.js, SvelteKit, Nuxt, Astro, Hono, Express, Elysia,
plain Node, Bun, Deno and edge runtimes through a Fetch-API `handler`. A CRM
plugin that imported any framework would exclude the others.

## Decision

The plugin depends only on `better-auth` (peer) and `zod`. Its endpoints are
Better Auth endpoints and are served by `auth.handler`. It is built with
`platform: "neutral"` and uses no Node-only APIs at runtime.

## Consequences

- Framework integration is Better Auth's responsibility.
- Node-only APIs may be used in tests and tooling only. `node:sqlite` is used
  in tests.
