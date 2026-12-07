create table "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" boolean not null, "image" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "session" ("id" text not null primary key, "expiresAt" timestamptz not null, "token" text not null unique, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);

create table "account" ("id" text not null primary key, "issuer" text not null, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz, "scope" text, "password" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null);

create table "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" timestamptz not null, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmCompany" ("id" text not null primary key, "scopeId" text not null, "name" text not null, "description" text, "domain" text, "industry" text, "website" text, "phone" text, "ownerUserId" text references "user" ("id") on delete set null, "version" integer, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmContact" ("id" text not null primary key, "scopeId" text not null, "firstName" text, "lastName" text, "email" text, "phone" text, "jobTitle" text, "description" text, "ownerUserId" text references "user" ("id") on delete set null, "linkedUserId" text references "user" ("id") on delete set null, "companyId" text references "crmCompany" ("id") on delete set null, "version" integer, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmDeal" ("id" text not null primary key, "scopeId" text not null, "name" text not null, "pipeline" text not null, "stage" text not null, "status" text not null, "amount" integer, "currency" text, "expectedCloseDate" timestamptz, "closedAt" timestamptz, "description" text, "ownerUserId" text references "user" ("id") on delete set null, "companyId" text references "crmCompany" ("id") on delete set null, "version" integer, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmDealContact" ("id" text not null primary key, "dealId" text not null references "crmDeal" ("id") on delete cascade, "contactId" text not null references "crmContact" ("id") on delete cascade, "role" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmActivity" ("id" text not null primary key, "scopeId" text not null, "contactId" text references "crmContact" ("id") on delete cascade, "companyId" text references "crmCompany" ("id") on delete cascade, "dealId" text references "crmDeal" ("id") on delete cascade, "type" text not null, "properties" jsonb, "occurredAt" timestamptz default CURRENT_TIMESTAMP not null, "actorUserId" text references "user" ("id") on delete set null, "createdAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmActivityRecord" ("id" text not null primary key, "scopeId" text not null, "type" text not null, "title" text not null, "description" text, "status" text, "dueAt" timestamptz, "completedAt" timestamptz, "occurredAt" timestamptz default CURRENT_TIMESTAMP not null, "ownerUserId" text references "user" ("id") on delete set null, "contactId" text references "crmContact" ("id") on delete set null, "companyId" text references "crmCompany" ("id") on delete set null, "dealId" text references "crmDeal" ("id") on delete set null, "version" integer, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmNote" ("id" text not null primary key, "scopeId" text not null, "contactId" text references "crmContact" ("id") on delete cascade, "companyId" text references "crmCompany" ("id") on delete cascade, "dealId" text references "crmDeal" ("id") on delete cascade, "authorUserId" text references "user" ("id") on delete set null, "content" text not null, "version" integer, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmTag" ("id" text not null primary key, "scopeId" text not null, "name" text not null, "slug" text not null, "color" text, "description" text, "version" integer, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmContactTag" ("id" text not null primary key, "contactId" text not null references "crmContact" ("id") on delete cascade, "tagId" text not null references "crmTag" ("id") on delete cascade, "createdAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmCompanyTag" ("id" text not null primary key, "companyId" text not null references "crmCompany" ("id") on delete cascade, "tagId" text not null references "crmTag" ("id") on delete cascade, "createdAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmDealTag" ("id" text not null primary key, "dealId" text not null references "crmDeal" ("id") on delete cascade, "tagId" text not null references "crmTag" ("id") on delete cascade, "createdAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmActivityRecordTag" ("id" text not null primary key, "activityId" text not null references "crmActivityRecord" ("id") on delete cascade, "tagId" text not null references "crmTag" ("id") on delete cascade, "createdAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmAttributeDefinition" ("id" text not null primary key, "scopeId" text not null, "entityType" text not null, "key" text not null, "label" text not null, "type" text not null, "options" jsonb, "version" integer, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmAttributeValue" ("id" text not null primary key, "scopeId" text not null, "definitionId" text not null references "crmAttributeDefinition" ("id") on delete cascade, "contactId" text references "crmContact" ("id") on delete cascade, "companyId" text references "crmCompany" ("id") on delete cascade, "dealId" text references "crmDeal" ("id") on delete cascade, "valueString" text, "valueNumber" bigint, "valueBoolean" boolean, "valueDate" timestamptz);

create table "crmSegment" ("id" text not null primary key, "scopeId" text not null, "entityType" text not null, "name" text not null, "description" text, "filter" jsonb not null, "createdByUserId" text references "user" ("id") on delete set null, "version" integer, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmWebhook" ("id" text not null primary key, "scopeId" text not null, "url" text not null, "description" text, "events" jsonb not null, "enabled" boolean not null, "secret" text not null, "previousSecret" text, "previousSecretExpiresAt" timestamptz, "secretRotatedAt" timestamptz, "createdByUserId" text references "user" ("id") on delete set null, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmOutbox" ("id" text not null primary key, "scopeId" text not null, "eventId" text not null unique, "event" text not null, "payload" jsonb not null, "status" text not null, "attempts" integer not null, "availableAt" timestamptz not null, "lockToken" text, "lastError" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "crmWebhookDelivery" ("id" text not null primary key, "scopeId" text not null, "webhookId" text not null references "crmWebhook" ("id") on delete cascade, "outboxId" text not null references "crmOutbox" ("id") on delete cascade, "eventId" text not null, "event" text not null, "status" text not null, "attempts" integer not null, "responseStatus" integer, "lastError" text, "nextAttemptAt" timestamptz, "deliveredAt" timestamptz, "lockToken" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create index "session_userId_idx" on "session" ("userId");

create index "account_userId_idx" on "account" ("userId");

create index "verification_identifier_idx" on "verification" ("identifier");

create index "crmCompany_scopeId_idx" on "crmCompany" ("scopeId");

create index "crmCompany_domain_idx" on "crmCompany" ("domain");

create index "crmCompany_ownerUserId_idx" on "crmCompany" ("ownerUserId");

create index "crmContact_scopeId_idx" on "crmContact" ("scopeId");

create index "crmContact_email_idx" on "crmContact" ("email");

create index "crmContact_ownerUserId_idx" on "crmContact" ("ownerUserId");

create index "crmContact_linkedUserId_idx" on "crmContact" ("linkedUserId");

create index "crmContact_companyId_idx" on "crmContact" ("companyId");

create index "crmDeal_scopeId_idx" on "crmDeal" ("scopeId");

create index "crmDeal_pipeline_idx" on "crmDeal" ("pipeline");

create index "crmDeal_stage_idx" on "crmDeal" ("stage");

create index "crmDeal_status_idx" on "crmDeal" ("status");

create index "crmDeal_ownerUserId_idx" on "crmDeal" ("ownerUserId");

create index "crmDeal_companyId_idx" on "crmDeal" ("companyId");

create index "crmDealContact_dealId_idx" on "crmDealContact" ("dealId");

create index "crmDealContact_contactId_idx" on "crmDealContact" ("contactId");

create index "crmActivity_scopeId_idx" on "crmActivity" ("scopeId");

create index "crmActivity_contactId_idx" on "crmActivity" ("contactId");

create index "crmActivity_companyId_idx" on "crmActivity" ("companyId");

create index "crmActivity_dealId_idx" on "crmActivity" ("dealId");

create index "crmActivity_type_idx" on "crmActivity" ("type");

create index "crmActivityRecord_scopeId_idx" on "crmActivityRecord" ("scopeId");

create index "crmActivityRecord_type_idx" on "crmActivityRecord" ("type");

create index "crmActivityRecord_status_idx" on "crmActivityRecord" ("status");

create index "crmActivityRecord_ownerUserId_idx" on "crmActivityRecord" ("ownerUserId");

create index "crmActivityRecord_contactId_idx" on "crmActivityRecord" ("contactId");

create index "crmActivityRecord_companyId_idx" on "crmActivityRecord" ("companyId");

create index "crmActivityRecord_dealId_idx" on "crmActivityRecord" ("dealId");

create index "crmNote_scopeId_idx" on "crmNote" ("scopeId");

create index "crmNote_contactId_idx" on "crmNote" ("contactId");

create index "crmNote_companyId_idx" on "crmNote" ("companyId");

create index "crmNote_dealId_idx" on "crmNote" ("dealId");

create index "crmTag_scopeId_idx" on "crmTag" ("scopeId");

create index "crmTag_slug_idx" on "crmTag" ("slug");

create index "crmContactTag_tagId_idx" on "crmContactTag" ("tagId");

create index "crmCompanyTag_tagId_idx" on "crmCompanyTag" ("tagId");

create index "crmDealTag_tagId_idx" on "crmDealTag" ("tagId");

create index "crmActivityRecordTag_tagId_idx" on "crmActivityRecordTag" ("tagId");

create index "crmAttributeDefinition_scopeId_idx" on "crmAttributeDefinition" ("scopeId");

create index "crmAttributeDefinition_entityType_idx" on "crmAttributeDefinition" ("entityType");

create index "crmAttributeDefinition_key_idx" on "crmAttributeDefinition" ("key");

create index "crmAttributeValue_scopeId_idx" on "crmAttributeValue" ("scopeId");

create index "crmAttributeValue_definitionId_idx" on "crmAttributeValue" ("definitionId");

create index "crmAttributeValue_contactId_idx" on "crmAttributeValue" ("contactId");

create index "crmAttributeValue_companyId_idx" on "crmAttributeValue" ("companyId");

create index "crmAttributeValue_dealId_idx" on "crmAttributeValue" ("dealId");

create index "crmAttributeValue_valueString_idx" on "crmAttributeValue" ("valueString");

create index "crmSegment_scopeId_idx" on "crmSegment" ("scopeId");

create index "crmSegment_entityType_idx" on "crmSegment" ("entityType");

create index "crmWebhook_scopeId_idx" on "crmWebhook" ("scopeId");

create index "crmOutbox_scopeId_idx" on "crmOutbox" ("scopeId");

create index "crmWebhookDelivery_scopeId_idx" on "crmWebhookDelivery" ("scopeId");

create index "crmWebhookDelivery_webhookId_idx" on "crmWebhookDelivery" ("webhookId");

create index "crmWebhookDelivery_outboxId_idx" on "crmWebhookDelivery" ("outboxId");

create unique index "account_issuer_accountId_uidx" on "account" ("issuer", "accountId");

create index "crmCompany_scopeId_domain_idx" on "crmCompany" ("scopeId", "domain");

create index "crmContact_scopeId_email_idx" on "crmContact" ("scopeId", "email");

create index "crmContact_scopeId_linkedUserId_idx" on "crmContact" ("scopeId", "linkedUserId");

create index "crmDeal_pipeline_stage_idx" on "crmDeal" ("pipeline", "stage");

create unique index "crmDealContact_dealId_contactId_uidx" on "crmDealContact" ("dealId", "contactId");

create index "crmActivity_contactId_occurredAt_idx" on "crmActivity" ("contactId", "occurredAt");

create index "crmActivity_companyId_occurredAt_idx" on "crmActivity" ("companyId", "occurredAt");

create index "crmActivity_dealId_occurredAt_idx" on "crmActivity" ("dealId", "occurredAt");

create index "crmActivityRecord_contactId_occurredAt_idx" on "crmActivityRecord" ("contactId", "occurredAt");

create index "crmActivityRecord_companyId_occurredAt_idx" on "crmActivityRecord" ("companyId", "occurredAt");

create index "crmActivityRecord_dealId_occurredAt_idx" on "crmActivityRecord" ("dealId", "occurredAt");

create index "crmNote_contactId_createdAt_idx" on "crmNote" ("contactId", "createdAt");

create index "crmNote_companyId_createdAt_idx" on "crmNote" ("companyId", "createdAt");

create index "crmNote_dealId_createdAt_idx" on "crmNote" ("dealId", "createdAt");

create unique index "crmTag_scopeId_slug_uidx" on "crmTag" ("scopeId", "slug");

create unique index "crmContactTag_contactId_tagId_uidx" on "crmContactTag" ("contactId", "tagId");

create unique index "crmCompanyTag_companyId_tagId_uidx" on "crmCompanyTag" ("companyId", "tagId");

create unique index "crmDealTag_dealId_tagId_uidx" on "crmDealTag" ("dealId", "tagId");

create unique index "crmActivityRecordTag_activityId_tagId_uidx" on "crmActivityRecordTag" ("activityId", "tagId");

create unique index "crmAttributeDefinition_scopeId_entityType_key_uidx" on "crmAttributeDefinition" ("scopeId", "entityType", "key");

create index "crmAttributeValue_definitionId_valueString_idx" on "crmAttributeValue" ("definitionId", "valueString");

create index "crmAttributeValue_definitionId_valueNumber_idx" on "crmAttributeValue" ("definitionId", "valueNumber");

create index "crmAttributeValue_definitionId_valueDate_idx" on "crmAttributeValue" ("definitionId", "valueDate");

create index "crmSegment_scopeId_entityType_idx" on "crmSegment" ("scopeId", "entityType");

create index "crmOutbox_status_availableAt_idx" on "crmOutbox" ("status", "availableAt");

create index "crmOutbox_status_updatedAt_idx" on "crmOutbox" ("status", "updatedAt");

create index "crmOutbox_scopeId_createdAt_idx" on "crmOutbox" ("scopeId", "createdAt");

create index "crmWebhookDelivery_status_nextAttemptAt_idx" on "crmWebhookDelivery" ("status", "nextAttemptAt");

create index "crmWebhookDelivery_status_updatedAt_idx" on "crmWebhookDelivery" ("status", "updatedAt");

create unique index "crmWebhookDelivery_webhookId_eventId_uidx" on "crmWebhookDelivery" ("webhookId", "eventId");