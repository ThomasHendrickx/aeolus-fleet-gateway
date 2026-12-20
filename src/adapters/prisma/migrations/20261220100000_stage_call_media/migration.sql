CREATE TABLE "call_media" (
  "delivery_id" TEXT NOT NULL,
  "fleet_id" TEXT NOT NULL,
  "ordinal" INTEGER NOT NULL,
  "data" TEXT NOT NULL,
  CONSTRAINT "call_media_pkey" PRIMARY KEY ("delivery_id", "ordinal"),
  CONSTRAINT "call_media_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "calls"("delivery_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "call_media_fleet_id_idx" ON "call_media"("fleet_id");
