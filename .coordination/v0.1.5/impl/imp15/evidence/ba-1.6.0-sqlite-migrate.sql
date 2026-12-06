create table "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null);

create table "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);

create table "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null);

create table "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);

create table "crmCompany" ("id" text not null primary key, "scopeId" text not null, "name" text not null, "description" text, "domain" text, "industry" text, "website" text, "phone" text, "ownerUserId" text references "user" ("id") on delete set null, "version" integer, "createdAt" date not null, "updatedAt" date not null);

create table "crmContact" ("id" text not null primary key, "scopeId" text not null, "firstName" text, "lastName" text, "email" text, "phone" text, "jobTitle" text, "description" text, "ownerUserId" text references "user" ("id") on delete set null, "linkedUserId" text references "user" ("id") on delete set null, "companyId" text references "crmCompany" ("id") on delete set null, "version" integer, "createdAt" date not null, "updatedAt" date not null);

create table "crmDeal" ("id" text not null primary key, "scopeId" text not null, "name" text not null, "pipeline" text not null, "stage" text not null, "status" text not null, "amount" integer, "currency" text, "expectedCloseDate" date, "closedAt" date, "description" text, "ownerUserId" text references "user" ("id") on delete set null, "companyId" text references "crmCompany" ("id") on delete set null, "version" integer, "createdAt" date not null, "updatedAt" date not null);

create table "crmDealContact" ("id" text not null primary key, "dealId" text not null references "crmDeal" ("id") on delete cascade, "contactId" text not null references "crmContact" ("id") on delete cascade, "role" text, "createdAt" date not null);

create table "crmActivity" ("id" text not null primary key, "scopeId" text not null, "contactId" text references "crmContact" ("id") on delete cascade, "companyId" text references "crmCompany" ("id") on delete cascade, "dealId" text references "crmDeal" ("id") on delete cascade, "type" text not null, "properties" text, "occurredAt" date not null, "actorUserId" text references "user" ("id") on delete set null, "createdAt" date not null);

create table "crmActivityRecord" ("id" text not null primary key, "scopeId" text not null, "type" text not null, "title" text not null, "description" text, "status" text, "dueAt" date, "completedAt" date, "occurredAt" date not null, "ownerUserId" text references "user" ("id") on delete set null, "contactId" text references "crmContact" ("id") on delete set null, "companyId" text references "crmCompany" ("id") on delete set null, "dealId" text references "crmDeal" ("id") on delete set null, "version" integer, "createdAt" date not null, "updatedAt" date not null);

create table "crmNote" ("id" text not null primary key, "scopeId" text not null, "contactId" text references "crmContact" ("id") on delete cascade, "companyId" text references "crmCompany" ("id") on delete cascade, "dealId" text references "crmDeal" ("id") on delete cascade, "authorUserId" text references "user" ("id") on delete set null, "content" text not null, "version" integer, "createdAt" date not null, "updatedAt" date not null);

create table "crmTag" ("id" text not null primary key, "scopeId" text not null, "name" text not null, "slug" text not null, "color" text, "description" text, "version" integer, "createdAt" date not null, "updatedAt" date not null);

create table "crmContactTag" ("id" text not null primary key, "contactId" text not null references "crmContact" ("id") on delete cascade, "tagId" text not null references "crmTag" ("id") on delete cascade, "createdAt" date not null);

create table "crmCompanyTag" ("id" text not null primary key, "companyId" text not null references "crmCompany" ("id") on delete cascade, "tagId" text not null references "crmTag" ("id") on delete cascade, "createdAt" date not null);

create table "crmDealTag" ("id" text not null primary key, "dealId" text not null references "crmDeal" ("id") on delete cascade, "tagId" text not null references "crmTag" ("id") on delete cascade, "createdAt" date not null);

create table "crmActivityRecordTag" ("id" text not null primary key, "activityId" text not null references "crmActivityRecord" ("id") on delete cascade, "tagId" text not null references "crmTag" ("id") on delete cascade, "createdAt" date not null);

create table "crmAttributeDefinition" ("id" text not null primary key, "scopeId" text not null, "entityType" text not null, "key" text not null, "label" text not null, "type" text not null, "options" text, "version" integer, "createdAt" date not null, "updatedAt" date not null);

create table "crmAttributeValue" ("id" text not null primary key, "scopeId" text not null, "definitionId" text not null references "crmAttributeDefinition" ("id") on delete cascade, "contactId" text references "crmContact" ("id") on delete cascade, "companyId" text references "crmCompany" ("id") on delete cascade, "dealId" text references "crmDeal" ("id") on delete cascade, "valueString" text, "valueNumber" bigint, "valueBoolean" integer, "valueDate" date);

create table "crmSegment" ("id" text not null primary key, "scopeId" text not null, "entityType" text not null, "name" text not null, "description" text, "filter" text not null, "createdByUserId" text references "user" ("id") on delete set null, "version" integer, "createdAt" date not null, "updatedAt" date not null);

create table "crmWebhook" ("id" text not null primary key, "scopeId" text not null, "url" text not null, "description" text, "events" text not null, "enabled" integer not null, "secret" text not null, "previousSecret" text, "previousSecretExpiresAt" date, "secretRotatedAt" date, "createdByUserId" text references "user" ("id") on delete set null, "createdAt" date not null, "updatedAt" date not null);

create table "crmOutbox" ("id" text not null primary key, "scopeId" text not null, "eventId" text not null unique, "event" text not null, "payload" text not null, "status" text not null, "attempts" integer not null, "availableAt" date not null, "lockToken" text, "lastError" text, "createdAt" date not null, "updatedAt" date not null);

create table "crmWebhookDelivery" ("id" text not null primary key, "scopeId" text not null, "webhookId" text not null references "crmWebhook" ("id") on delete cascade, "outboxId" text not null references "crmOutbox" ("id") on delete cascade, "eventId" text not null, "event" text not null, "status" text not null, "attempts" integer not null, "responseStatus" integer, "lastError" text, "nextAttemptAt" date, "deliveredAt" date, "lockToken" text, "createdAt" date not null, "updatedAt" date not null);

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