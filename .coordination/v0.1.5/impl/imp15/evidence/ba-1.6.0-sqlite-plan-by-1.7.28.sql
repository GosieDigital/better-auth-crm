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

create index "crmWebhookDelivery_status_nextAttemptAt_idx" on "crmWebhookDelivery" ("status", "nextAttemptAt");

create index "crmWebhookDelivery_status_updatedAt_idx" on "crmWebhookDelivery" ("status", "updatedAt");

create unique index "crmWebhookDelivery_webhookId_eventId_uidx" on "crmWebhookDelivery" ("webhookId", "eventId");