import crypto from "crypto";
import { env } from "../config/env";
import { readPhoto } from "./ocr";

export type SlipResult =
  | { ok: true; dateOfBirthSeen: boolean }
  | { ok: false; reason: SlipProblem };

export type SlipProblem = "NOT_A_SLIP" | "NIN_NOT_FOUND" | "NAME_MISMATCH" | "DATE_OF_BIRTH_MISMATCH";

/** Words printed on the slip itself, which must never count as someone's name. */
const PRINTED_WORDS = new Set(
  (
    "FEDERAL REPUBLIC OF NIGERIA NATIONAL IDENTITY IDENTIFICATION MANAGEMENT COMMISSION NIMC NUMBER NIN NINS " +
    "SLIP DIGITAL SURNAME NOM FIRST MIDDLE LAST OTHER GIVEN NAME NAMES PRENOMS DATE BIRTH ISSUE ISSUED SEX " +
    "GENDER SEXE MALE FEMALE NATIONALITY ADDRESS STATE TRACKING ID THE AND THIS CARD"
  ).split(" ")
);

const plain = (text: string) =>
  text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();

/**
 * Makes letters that a camera confuses look the same (O and 0, I and 1).
 * Deliberately no looser than that: allowing "one letter different" would let
 * Adeola pass with Adeolu's slip.
 */
const forgiving = (word: string) =>
  word.replace(/[0Q]/g, "O").replace(/[1L|]/g, "I").replace(/5/g, "S").replace(/8/g, "B").replace(/2/g, "Z");

const wordsIn = (text: string) => plain(text).split(/[^A-Z0-9|]+/).filter(Boolean);

/** First name and surname at least, so "Amara O." isn't enough to check. */
export function nameParts(fullName: string): string[] {
  return wordsIn(fullName.replace(/['’`]/g, "")).filter((word) => word.length >= 2);
}

function findDates(text: string): string[] {
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const iso = (y: string, m: number, d: string) =>
    `${y}-${String(m).padStart(2, "0")}-${d.padStart(2, "0")}`;
  const upper = plain(text);
  const found: string[] = [];
  for (const [, d, m, y] of upper.matchAll(/\b(\d{1,2})[\s\-/.]*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[\s\-/.,]*(\d{4})\b/g)) {
    found.push(iso(y, months.indexOf(m) + 1, d));
  }
  for (const [, d, m, y] of upper.matchAll(/\b(\d{1,2})[\-/.](\d{1,2})[\-/.](\d{4})\b/g)) found.push(iso(y, Number(m), d));
  for (const [, y, m, d] of upper.matchAll(/\b(\d{4})[\-/.](\d{1,2})[\-/.](\d{1,2})\b/g)) found.push(iso(y, Number(m), d));
  return found;
}

/** Compares what was read from the slip with what the person told us. */
export function checkSlip(
  slipText: string,
  person: { nin: string; realName: string; dateOfBirth: Date }
): SlipResult {
  const words = wordsIn(slipText);
  const looksLikeSlip = ["NIGERIA", "NIMC", "NIN", "NINS", "IDENTITY", "IDENTIFICATION"].some((w) => words.includes(w));
  if (!looksLikeSlip) return { ok: false, reason: "NOT_A_SLIP" };

  // The number is often printed with gaps: 1234 567 8901.
  const numbers = (slipText.match(/\d[\d \t-]{9,}\d/g) ?? []).map((n) => n.replace(/\D/g, ""));
  if (!numbers.some((n) => n.includes(person.nin))) return { ok: false, reason: "NIN_NOT_FOUND" };

  const names = words.filter((word) => !PRINTED_WORDS.has(word)).map(forgiving);
  // Also accept a name the slip prints with a gap or hyphen in the middle.
  const joined = names.slice(1).map((word, i) => names[i] + word);
  const onSlip = new Set([...names, ...joined]);
  if (!nameParts(person.realName).every((part) => onSlip.has(forgiving(part)))) {
    return { ok: false, reason: "NAME_MISMATCH" };
  }

  // Older slips don't print a date of birth. When it is there, it must match.
  const dates = findDates(slipText);
  const dateOfBirthSeen = dates.includes(person.dateOfBirth.toISOString().slice(0, 10));
  if (!dateOfBirthSeen && words.includes("BIRTH") && dates.length > 0) {
    return { ok: false, reason: "DATE_OF_BIRTH_MISMATCH" };
  }
  return { ok: true, dateOfBirthSeen };
}

/** Reads the photo, and gives the most useful answer if no angle gives a match. */
export async function checkSlipPhoto(
  photo: Buffer,
  person: { nin: string; realName: string; dateOfBirth: Date }
): Promise<SlipResult> {
  const closeness: SlipProblem[] = ["NOT_A_SLIP", "NIN_NOT_FOUND", "NAME_MISMATCH", "DATE_OF_BIRTH_MISMATCH"];
  let best: SlipResult = { ok: false, reason: "NOT_A_SLIP" };

  await readPhoto(photo, (text) => {
    const result = checkSlip(text, person);
    if (result.ok || (!best.ok && closeness.indexOf(result.reason) > closeness.indexOf(best.reason))) best = result;
    return result.ok;
  });
  return best;
}

/**
 * A one-way fingerprint of a NIN. It lets us notice the same NIN being used on
 * two accounts, but the number itself can't be read back from it. The NIN and
 * the photo of the slip are never saved.
 */
export function ninFingerprint(nin: string): string {
  const key = crypto.createHmac("sha256", env.NIN_HASH_SECRET || env.JWT_REFRESH_SECRET).update("gehtta-nin").digest();
  return crypto.createHmac("sha256", key).update(nin).digest("hex");
}
