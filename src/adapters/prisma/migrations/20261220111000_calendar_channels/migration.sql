CREATE TABLE "calendar_channels" (
    "fleet_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "verification_hash" TEXT NOT NULL,
    "provider_calendar_id" TEXT,
    "resource_id" TEXT,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "calendar_channels_pkey" PRIMARY KEY ("fleet_id", "id"),
    CONSTRAINT "calendar_channels_fleet_id_subscription_id_fkey"
        FOREIGN KEY ("fleet_id", "subscription_id") REFERENCES "calendar_subscriptions"("fleet_id", "id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "calendar_channels_fleet_id_subscription_id_expires_at_idx"
    ON "calendar_channels" ("fleet_id", "subscription_id", "expires_at");
