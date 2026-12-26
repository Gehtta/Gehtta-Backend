import { app } from "./app";
import { env, paymentsAreInstant } from "./config/env";

app.listen(env.PORT, () => {
  console.log(`Gehtta API running on port ${env.PORT} (${env.NODE_ENV})`);
  if (paymentsAreInstant) console.log("Payments are in TEST mode: every payment succeeds, no real money moves.");
});
