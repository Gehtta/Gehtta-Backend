-- Our own NIN slip check replaces MetaMap. Only a one-way fingerprint of the NIN is kept.
ALTER TABLE "users" ADD COLUMN     "ninHash" TEXT,
ADD COLUMN     "ninConsentAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "users_ninHash_key" ON "users"("ninHash");

ALTER TABLE "id_verification_jobs" ALTER COLUMN "provider" SET DEFAULT 'nin_slip';

-- Anyone left waiting on a MetaMap result that will never arrive can start again.
UPDATE "users" SET "idVerificationStatus" = 'UNSUBMITTED' WHERE "idVerificationStatus" = 'PENDING';
