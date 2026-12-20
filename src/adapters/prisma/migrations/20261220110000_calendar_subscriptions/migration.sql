CREATE TYPE "calendar_change_kind" AS ENUM ('created', 'updated', 'cancelled');

CREATE TABLE "calendar_subscriptions" (
    "fleet_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "subscriber_ship_id" TEXT NOT NULL,
    "party" TEXT NOT NULL,
    "calendar_id" TEXT NOT NULL,
    "person_ship_id" TEXT NOT NULL,
    "proxy_ship_id" TEXT NOT NULL,
    "signed_in_at" TIMESTAMPTZ(3) NOT NULL,
    "sync_token" TEXT,
    "next_check_at" TIMESTAMPTZ(3) NOT NULL,
    "missed_at" TIMESTAMPTZ(3),
    "refusal" TEXT,
    CONSTRAINT "calendar_subscriptions_pkey" PRIMARY KEY ("fleet_id", "id")
);

CREATE UNIQUE INDEX "calendar_subscriptions_fleet_id_subscriber_ship_id_party_ca_key"
    ON "calendar_subscriptions" ("fleet_id", "subscriber_ship_id", "party", "calendar_id");
CREATE INDEX "calendar_subscriptions_fleet_id_next_check_at_idx"
    ON "calendar_subscriptions" ("fleet_id", "next_check_at");

CREATE TABLE "calendar_pending_sends" (
    "fleet_id" TEXT NOT NULL,
    "subscription_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "calendar_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "kind" "calendar_change_kind" NOT NULL,
    CONSTRAINT "calendar_pending_sends_pkey" PRIMARY KEY ("fleet_id", "subscription_id", "idempotency_key"),
    CONSTRAINT "calendar_pending_sends_fleet_id_subscription_id_fkey"
        FOREIGN KEY ("fleet_id", "subscription_id") REFERENCES "calendar_subscriptions"("fleet_id", "id")
        ON DELETE CASCADE ON UPDATE CASCADE
);
