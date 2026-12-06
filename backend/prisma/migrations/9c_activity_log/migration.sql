-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isTester" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "UserActiveDay" ADD COLUMN     "appVersion" TEXT,
ADD COLUMN     "client" TEXT,
ADD COLUMN     "device" TEXT,
ADD COLUMN     "firstAt" TIMESTAMP(3),
ADD COLUMN     "lastAt" TIMESTAMP(3),
ADD COLUMN     "opens" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "SignInEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "method" TEXT NOT NULL,
    "client" TEXT,
    "appVersion" TEXT,
    "device" TEXT,

    CONSTRAINT "SignInEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SignInEvent_userId_at_idx" ON "SignInEvent"("userId", "at");

-- CreateIndex
CREATE INDEX "SignInEvent_at_idx" ON "SignInEvent"("at");
