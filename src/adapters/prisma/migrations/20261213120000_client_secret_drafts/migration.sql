-- A supplied OAuth client's secret, kept between the client and owner steps
-- of adding a server (oauth-fixed-clients Q1); the browser holds only its id.
CREATE TABLE "client_secret_drafts" (
    "fleet_id" TEXT NOT NULL,
    "draft_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "client_secret" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "client_secret_drafts_pkey" PRIMARY KEY ("fleet_id", "draft_id")
);
CREATE INDEX "client_secret_drafts_expires_at_idx" ON "client_secret_drafts"("expires_at");
