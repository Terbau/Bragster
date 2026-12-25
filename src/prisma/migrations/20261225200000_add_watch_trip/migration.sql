-- CreateTable
CREATE TABLE "WatchTrip" (
    "userId" TEXT NOT NULL,
    "state" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WatchTrip_pkey" PRIMARY KEY ("userId")
);

-- AddForeignKey
ALTER TABLE "WatchTrip" ADD CONSTRAINT "WatchTrip_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
