import "./instant-mode";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";
import { api, balanceOf, createMatch, createUser, db, naira, shutDown } from "./setup";
import { stopReader } from "../src/lib/ocr";
import { checkSlip } from "../src/lib/ninSlip";

after(async () => {
  await stopReader();
  await shutDown();
});

describe("Payments while testing", () => {
  test("a top-up lands straight away", async () => {
    const user = await createUser();
    const result = await api("POST", "/wallet/topup", user.id, { amountKobo: naira(5000) });
    assert.equal(result.body.status, "SUCCESS");
    assert.equal(await balanceOf(user.id), naira(5000));
  });

  test("paying for a date works with an empty wallet, and never goes below zero", async () => {
    const { a, b, match } = await createMatch(0);
    const url = `/matches/${match.id}/reservation`;
    await api("POST", url, a.id, { restaurantName: "Ile Garden", restaurantAddress: "Lagos", costPerPersonKobo: naira(9000) });
    assert.equal((await api("POST", `${url}/confirm`, a.id)).status, 200);
    assert.equal((await api("POST", `${url}/confirm`, b.id)).body.status, "RESERVED");
    assert.equal(await balanceOf(a.id), 0);
  });
});

const PERSON = { realName: "Amara Okonkwo", dateOfBirth: new Date("1996-01-05"), idVerificationStatus: "UNSUBMITTED" };
const photo = (name: string) =>
  "data:image/jpeg;base64," + fs.readFileSync(path.join(__dirname, "fixtures", name)).toString("base64");
const specimen = photo("specimen-slip.jpg");
// Each run uses its own database rows, so clear the specimen's fingerprint first.
const release = () => db.user.updateMany({ where: { ninHash: { not: null } }, data: { ninHash: null } });
const verify = (userId: string, changes = {}) =>
  api("POST", "/users/me/id-verification", userId, { nin: "1234 567 8901", slipPhoto: specimen, consent: true, ...changes });

describe("Our own NIN check", () => {
  test("a matching slip verifies the person, once, and the NIN isn't kept", async () => {
    await release();
    const amara = await createUser(PERSON);
    const done = await verify(amara.id);
    assert.deepEqual([done.status, done.body], [200, { status: "VERIFIED" }]);

    const saved = JSON.stringify([
      await db.user.findUnique({ where: { id: amara.id } }),
      await db.idVerificationJob.findMany({ where: { userId: amara.id } }),
    ]);
    assert.ok(!saved.includes("12345678901"));
    assert.equal((await api("GET", "/users/me", amara.id)).body.ninHash, undefined);

    const secondAccount = await createUser(PERSON);
    assert.equal((await verify(secondAccount.id)).status, 409);
    const me = await api("GET", "/users/me/id-verification", secondAccount.id);
    assert.equal(me.body.status, "FAILED");
  });

  test("a wrong name, number or birthday is refused with a clear reason", async () => {
    const reasonFor = async (person: object, changes = {}) => {
      const user = await createUser({ ...PERSON, ...person });
      const result = await verify(user.id, changes);
      return `${result.status} ${result.body.error}`;
    };
    assert.match(await reasonFor({ realName: "Chidi Okonkwo" }), /^422 The name on the slip/);
    assert.match(await reasonFor({}, { nin: "12345678902" }), /^422 The number you typed/);
    assert.match(await reasonFor({ dateOfBirth: new Date("1995-01-05") }), /^422 The date of birth/);
    assert.match(await reasonFor({ realName: "Amara" }), /^400 Add your full real name/);
    assert.match(await reasonFor({}, { nin: "123" }), /^400 Invalid nin/);
    assert.match(await reasonFor({}, { consent: false }), /^400 Invalid consent/);
    assert.match(await reasonFor({}, { slipPhoto: "data:image/png;base64,aGVsbG8=" }), /^400 Upload a JPG/);
  });

  test("a tilted phone photo still reads, and a damaged file can't take the server down", async () => {
    await release();
    const user = await createUser(PERSON);
    const damaged = specimen.slice(0, 4000);
    assert.ok([400, 422].includes((await verify(user.id, { slipPhoto: damaged })).status));
    assert.equal((await verify(user.id, { slipPhoto: photo("specimen-tilted.jpg") })).status, 200);
  });

  test("only five tries a day, and you must be signed in", async () => {
    const user = await createUser({ ...PERSON, realName: "Chidi Okonkwo" });
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await verify(user.id)).status);
    assert.deepEqual(codes, [422, 422, 422, 422, 422, 429]);
    assert.equal((await api("POST", "/users/me/id-verification", undefined, {})).status, 401);
  });
});

describe("Reading names from a slip", () => {
  const slip = (names: string, extra = "") => `NIGERIA NIN\n${names}\n1234 567 8901\n${extra}`;
  const check = (text: string, realName: string) =>
    checkSlip(text, { nin: "12345678901", realName, dateOfBirth: new Date("1996-01-05") });

  test("order, accents, hyphens and camera mix-ups are fine", () => {
    assert.ok(check(slip("OKONKWO\nAMARA GRACE"), "Amara Okonkwo").ok);
    assert.ok(check(slip("OK0NKW0 AMARA"), "Amara Okonkwo").ok);
    assert.ok(check(slip("OLUWA-SEUN ADÉ"), "Oluwaseun Ade").ok);
    assert.ok(check(slip("BELLO MUSA", "Date of Birth: 05/01/1996"), "Musa Bello").ok);
  });

  test("a similar name or words printed on the card don't count", () => {
    assert.ok(!check(slip("BELLO ADEOLU"), "Adeola Bello").ok);
    assert.ok(!check(slip("BELLO MUSA"), "Nigeria Bello").ok);
    assert.ok(!check("Just a photo of 1234 567 8901 MUSA BELLO", "Musa Bello").ok);
  });
});
