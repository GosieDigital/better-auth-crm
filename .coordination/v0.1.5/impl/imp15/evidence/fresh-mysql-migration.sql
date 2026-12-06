create table `user` (`id` varchar(36) not null primary key, `name` varchar(255) not null, `email` varchar(255) not null unique, `emailVerified` boolean not null, `image` text, `createdAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null, `updatedAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null);

create table `session` (`id` varchar(36) not null primary key, `expiresAt` timestamp(3) not null, `token` varchar(255) not null unique, `createdAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null, `updatedAt` timestamp(3) not null, `ipAddress` text, `userAgent` text, `userId` varchar(36) not null references `user` (`id`) on delete cascade);

create table `account` (`id` varchar(36) not null primary key, `accountId` text not null, `providerId` text not null, `userId` varchar(36) not null references `user` (`id`) on delete cascade, `accessToken` text, `refreshToken` text, `idToken` text, `accessTokenExpiresAt` timestamp(3), `refreshTokenExpiresAt` timestamp(3), `scope` text, `password` text, `createdAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null, `updatedAt` timestamp(3) not null);

create table `verification` (`id` varchar(36) not null primary key, `identifier` varchar(255) not null, `value` text not null, `expiresAt` timestamp(3) not null, `createdAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null, `updatedAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null);

create table `crmContact` (`id` varchar(36) not null primary key, `scopeId` varchar(191) not null, `firstName` text, `lastName` text, `email` varchar(191), `phone` text, `jobTitle` text, `description` text, `ownerUserId` varchar(36) references `user` (`id`) on delete set null, `linkedUserId` varchar(36) references `user` (`id`) on delete set null, `version` integer, `createdAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null, `updatedAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null);

create table `crmWebhook` (`id` varchar(36) not null primary key, `scopeId` varchar(255) not null, `url` text not null, `description` text, `events` json not null, `enabled` boolean not null, `secret` text not null, `previousSecret` text, `previousSecretExpiresAt` timestamp(3), `secretRotatedAt` timestamp(3), `createdByUserId` varchar(36) references `user` (`id`) on delete set null, `createdAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null, `updatedAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null);

create table `crmOutbox` (`id` varchar(36) not null primary key, `scopeId` varchar(191) not null, `eventId` varchar(255) not null unique, `event` text not null, `payload` json not null, `status` varchar(191) not null, `attempts` integer not null, `availableAt` timestamp(3) not null, `lockToken` text, `lastError` text, `createdAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null, `updatedAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null);

create table `crmWebhookDelivery` (`id` varchar(36) not null primary key, `scopeId` varchar(255) not null, `webhookId` varchar(36) not null references `crmWebhook` (`id`) on delete cascade, `outboxId` varchar(36) not null references `crmOutbox` (`id`) on delete cascade, `eventId` varchar(191) not null, `event` text not null, `status` varchar(191) not null, `attempts` integer not null, `responseStatus` integer, `lastError` text, `nextAttemptAt` timestamp(3), `deliveredAt` timestamp(3), `lockToken` text, `createdAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null, `updatedAt` timestamp(3) default CURRENT_TIMESTAMP(3) not null);

create index `session_userId_idx` on `session` (`userId`);

create index `account_userId_idx` on `account` (`userId`);

create index `verification_identifier_idx` on `verification` (`identifier`);

create index `crmContact_scopeId_idx` on `crmContact` (`scopeId`);

create index `crmContact_email_idx` on `crmContact` (`email`);

create index `crmContact_ownerUserId_idx` on `crmContact` (`ownerUserId`);

create index `crmContact_linkedUserId_idx` on `crmContact` (`linkedUserId`);

create index `crmWebhook_scopeId_idx` on `crmWebhook` (`scopeId`);

create index `crmOutbox_scopeId_idx` on `crmOutbox` (`scopeId`);

create index `crmWebhookDelivery_scopeId_idx` on `crmWebhookDelivery` (`scopeId`);

create index `crmWebhookDelivery_webhookId_idx` on `crmWebhookDelivery` (`webhookId`);

create index `crmWebhookDelivery_outboxId_idx` on `crmWebhookDelivery` (`outboxId`);

create index `crmContact_scopeId_email_idx` on `crmContact` (`scopeId`, `email`);

create index `crmContact_scopeId_linkedUserId_idx` on `crmContact` (`scopeId`, `linkedUserId`);

create index `crmOutbox_status_availableAt_idx` on `crmOutbox` (`status`, `availableAt`);

create index `crmOutbox_status_updatedAt_idx` on `crmOutbox` (`status`, `updatedAt`);

create index `crmOutbox_scopeId_createdAt_idx` on `crmOutbox` (`scopeId`, `createdAt`);

create index `crmWebhookDelivery_status_nextAttemptAt_idx` on `crmWebhookDelivery` (`status`, `nextAttemptAt`);

create index `crmWebhookDelivery_status_updatedAt_idx` on `crmWebhookDelivery` (`status`, `updatedAt`);

create unique index `crmWebhookDelivery_webhookId_eventId_uidx` on `crmWebhookDelivery` (`webhookId`, `eventId`);