---
"@gosiedigital/better-auth-crm": patch
---

**Webhook security hardening (0.1.4).** No API or schema changes in this part; stricter by default.

- **SSRF: IPv4-translated IPv6 bypass fixed.** Webhook URLs and DNS answers such as `[::ffff:0:7f00:1]` (IPv4-translated loopback) or `[::ffff:0:a9fe:a9fe]` (cloud metadata) were accepted. IPv6 is now classified by allowlist: only global unicast `2000::/3` can pass, minus Teredo/IETF, documentation (`2001:db8::/32`, `3fff::/20`) and 6to4. IPv4-compatible, IPv4-translated, NAT64, SRv6 and unallocated addresses are refused. IPv4-mapped addresses are still judged as their IPv4 address. Addresses with an IPv6 zone identifier, and ambiguous IPv4 spellings such as `010.0.0.1`, are refused. IPv6 parsing now goes through the WHATWG URL parser's canonical form.
- **SSRF: the connected peer is checked.** The default Node transport now also classifies `socket.remoteAddress` once connected and closes the socket before any request byte is written, in addition to the guarded DNS lookup.
- **`verifyCrmWebhookSignature` never throws for its input.** An empty or missing secret used to throw `DataError: Zero-length key is not supported`, and a header array a `TypeError`. These now return `false`. A `NaN`, infinite or negative `toleranceSeconds`, or an invalid `now`, used to disable the replay-window check; they now reject every request. Only well-formed `v1=<64 hex>` entries are compared (constant time, every entry), and signature headers over 4,096 characters are rejected. `signCrmWebhookPayload` throws a `TypeError` (without the secret) for an empty secret.
- **Docs.** The edge `crmFetchWebhookTransport` limitations (no DNS or connected-address validation, so no DNS-rebinding protection) and the NAT64 limitation are stated explicitly, and the dependency-free Node verification example in the webhooks guide now rejects empty secrets and malformed timestamps.
