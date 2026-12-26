/**
 * Run ONCE, right before switching PAYMENTS_MODE to "paystack":
 *   npm run job:clear-test-money
 *
 * Empties every wallet and closes open table bookings, so nobody can spend
 * pretend money from testing. Refuses to run if anyone has ever paid for real.
 */
import { db } from "../db/client";

async function main() {
  const realTopUps = await db.walletTransaction.count({
    where: { type: "TOPUP", status: "SUCCESS", NOT: { reference: { startsWith: "test-topup-" } } },
  });
  if (realTopUps > 0) {
    throw new Error(`Found ${realTopUps} real top-up(s). Nothing was changed.`);
  }

  const [tables, , wallets] = await db.$transaction([
    db.dateReservation.updateMany({
      where: { status: { in: ["PENDING", "RESERVED"] } },
      data: { status: "CANCELLED", userAConfirmed: false, userBConfirmed: false, userAPaidKobo: 0, userBPaidKobo: 0 },
    }),
    db.walletTransaction.deleteMany({}),
    db.user.updateMany({ where: { walletBalanceKobo: { not: 0 } }, data: { walletBalanceKobo: 0 } }),
  ]);
  console.log(`Emptied ${wallets.count} wallet(s) and closed ${tables.count} booking(s).`);
}

main()
  .catch((err) => {
    console.error("clearTestMoney failed:", err.message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
