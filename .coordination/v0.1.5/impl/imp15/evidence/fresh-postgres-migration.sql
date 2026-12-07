create table "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" boolean not null, "image" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "session" ("id" text not null primary key, "expiresAt" timestamptz not null, "token" text not null unique, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);

create table "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz, "scope" text, "password" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null);

create table "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" timestamptz not null, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmContact" ("id" text not null primary key, "scopeId" text not null, "firstName" text, "lastName" text, "email" text, "phone" text, "jobTitle" text, "description" text, "ownerUserId" text references "user" ("id") on delete set null, "linkedUserId" text references "user" ("id") on delete set null, "version" integer, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmWebhook" ("id" text not null primary key, "scopeId" text not null, "url" text not null, "description" text, "events" jsonb not null, "enabled" boolean not null, "secret" text not null, "previousSecret" text, "previousSecretExpiresAt" timestamptz, "secretRotatedAt" timestamptz, "createdByUserId" text references "user" ("id") on delete set null, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmOutbox" ("id" text not null primary key, "scopeId" text not null, "eventId" text not null unique, "event" text not null, "payload" jsonb not null, "status" text not null, "attempts" integer not null, "availableAt" timestamptz not null, "lockToken" text, "lastError" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmWebhookDelivery" ("id" text not null primary key, "scopeId" text not null, "webhookId" text not null references "crmWebhook" ("id") on delete cascade, "outboxId" text not null references "crmOutbox" ("id") on delete cascade, "eventId" text not null, "event" text not null, "status" text not null, "attempts" integer not null, "responseStatus" integer, "lastError" text, "nextAttemptAt" timestamptz, "deliveredAt" timestamptz, "lockToken" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create index "session_userId_idx" on "session" ("userId");

create index "account_userId_idx" on "account" ("userId");

create index "verification_identifier_idx" on "verification" ("identifier");

create index "crmContact_scopeId_idx" on "crmContact" ("scopeId");

create index "crmContact_email_idx" on "crmContact" ("email");

create index "crmContact_ownerUserId_idx" on "crmContact" ("ownerUserId");

create index "crmContact_linkedUserId_idx" on "crmContact" ("linkedUserId");

create index "crmWebhook_scopeId_idx" on "crmWebhook" ("scopeId");

create index "crmOutbox_scopeId_idx" on "crmOutbox" ("scopeId");

create index "crmWebhookDelivery_scopeId_idx" on "crmWebhookDelivery" ("scopeId");

create index "crmWebhookDelivery_webhookId_idx" on "crmWebhookDelivery" ("webhookId");

create index "crmWebhookDelivery_outboxId_idx" on "crmWebhookDelivery" ("outboxId");

create index "crmContact_scopeId_email_idx" on "crmContact" ("scopeId", "email");

create index "crmContact_scopeId_linkedUserId_idx" on "crmContact" ("scopeId", "linkedUserId");

create index "crmOutbox_status_availableAt_idx" on "crmOutbox" ("status", "availableAt");

create index "crmOutbox_status_updatedAt_idx" on "crmOutbox" ("status", "updatedAt");

create index "crmOutbox_scopeId_createdAt_idx" on "crmOutbox" ("scopeId", "createdAt");

create index "crmWebhookDelivery_status_nextAttemptAt_idx" on "crmWebhookDelivery" ("status", "nextAttemptAt");

create index "crmWebhookDelivery_status_updatedAt_idx" on "crmWebhookDelivery" ("status", "updatedAt");

create unique index "crmWebhookDelivery_webhookId_eventId_uidx" on "crmWebhookDelivery" ("webhookId", "eventId");