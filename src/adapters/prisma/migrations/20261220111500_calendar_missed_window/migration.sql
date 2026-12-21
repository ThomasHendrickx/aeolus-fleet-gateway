ALTER TABLE "calendar_subscriptions"
ADD COLUMN "synced_at" TIMESTAMPTZ(3),
ADD COLUMN "missed_since" TIMESTAMPTZ(3),
ADD COLUMN "missed_reason" TEXT;
