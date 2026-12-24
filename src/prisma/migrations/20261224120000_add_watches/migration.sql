-- CreateTable
CREATE TABLE "Watch" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "code" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "userId" TEXT,
    "linkedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Watch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PinnedBusStop" (
    "userId" TEXT NOT NULL,
    "stopId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "PinnedBusStop_pkey" PRIMARY KEY ("userId","stopId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Watch_tokenHash_key" ON "Watch"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "Watch_code_key" ON "Watch"("code");

-- CreateIndex
CREATE INDEX "Watch_userId_idx" ON "Watch"("userId");

-- AddForeignKey
ALTER TABLE "Watch" ADD CONSTRAINT "Watch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PinnedBusStop" ADD CONSTRAINT "PinnedBusStop_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
