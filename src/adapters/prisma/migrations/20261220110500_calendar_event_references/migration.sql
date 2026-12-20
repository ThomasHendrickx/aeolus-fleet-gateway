CREATE TABLE "calendar_event_references" (
    "fleet_id" TEXT NOT NULL,
    "subscription_id" UUID NOT NULL,
    "event_id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    CONSTRAINT "calendar_event_references_pkey" PRIMARY KEY ("fleet_id", "subscription_id", "event_id"),
    CONSTRAINT "calendar_event_references_fleet_id_subscription_id_fkey"
        FOREIGN KEY ("fleet_id", "subscription_id") REFERENCES "calendar_subscriptions"("fleet_id", "id")
        ON DELETE CASCADE ON UPDATE CASCADE
);
