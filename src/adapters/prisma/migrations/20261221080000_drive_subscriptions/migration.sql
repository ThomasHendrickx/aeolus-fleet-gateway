CREATE TYPE "drive_membership" AS ENUM ('inside', 'outside', 'unknown');
CREATE TYPE "drive_change_kind" AS ENUM ('movedIn', 'movedOut', 'removed', 'updated');

CREATE TABLE "drive_subscriptions" (
    "fleet_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "subscriber_ship_id" TEXT NOT NULL,
    "party" TEXT NOT NULL,
    "folder_id" TEXT NOT NULL,
    "person_ship_id" TEXT NOT NULL,
    "proxy_ship_id" TEXT NOT NULL,
    "signed_in_at" TIMESTAMPTZ(3) NOT NULL,
    "position" TEXT,
    "next_check_at" TIMESTAMPTZ(3) NOT NULL,
    "missed_at" TIMESTAMPTZ(3),
    "refusal" TEXT,
    CONSTRAINT "drive_subscriptions_pkey" PRIMARY KEY ("fleet_id", "id")
);

CREATE UNIQUE INDEX "drive_subscriptions_fleet_id_subscriber_ship_id_party_fo_key"
    ON "drive_subscriptions" ("fleet_id", "subscriber_ship_id", "party", "folder_id");
CREATE INDEX "drive_subscriptions_fleet_id_next_check_at_idx"
    ON "drive_subscriptions" ("fleet_id", "next_check_at");

CREATE TABLE "drive_pending_sends" (
    "fleet_id" TEXT NOT NULL,
    "subscription_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "file_id" TEXT NOT NULL,
    "kind" "drive_change_kind" NOT NULL,
    CONSTRAINT "drive_pending_sends_pkey" PRIMARY KEY ("fleet_id", "subscription_id", "idempotency_key"),
    CONSTRAINT "drive_pending_sends_fleet_id_subscription_id_fkey"
        FOREIGN KEY ("fleet_id", "subscription_id") REFERENCES "drive_subscriptions"("fleet_id", "id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "drive_file_memberships" (
    "fleet_id" TEXT NOT NULL,
    "subscription_id" UUID NOT NULL,
    "file_id" TEXT NOT NULL,
    "membership" "drive_membership" NOT NULL,
    CONSTRAINT "drive_file_memberships_pkey" PRIMARY KEY ("fleet_id", "subscription_id", "file_id"),
    CONSTRAINT "drive_file_memberships_fleet_id_subscription_id_fkey"
        FOREIGN KEY ("fleet_id", "subscription_id") REFERENCES "drive_subscriptions"("fleet_id", "id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "drive_channels" (
    "fleet_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "verification_hash" TEXT NOT NULL,
    "resource_id" TEXT,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "drive_channels_pkey" PRIMARY KEY ("fleet_id", "id"),
    CONSTRAINT "drive_channels_fleet_id_subscription_id_fkey"
        FOREIGN KEY ("fleet_id", "subscription_id") REFERENCES "drive_subscriptions"("fleet_id", "id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "drive_channels_fleet_id_subscription_id_expires_at_idx"
    ON "drive_channels" ("fleet_id", "subscription_id", "expires_at");

ALTER TABLE "drive_subscriptions"
ADD COLUMN "synced_at" TIMESTAMPTZ(3),
ADD COLUMN "missed_since" TIMESTAMPTZ(3),
ADD COLUMN "missed_reason" TEXT;
