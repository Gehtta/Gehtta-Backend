import { Prisma, User } from "@prisma/client";
import { db } from "../../db/client";
import { AppError } from "../../middleware/errorHandler";
import { getPresignedUploadUrl, UploadFolder } from "../../lib/r2";
import { preparePhoto } from "../../lib/ocr";
import { checkSlipPhoto, nameParts, ninFingerprint, SlipProblem, SlipResult } from "../../lib/ninSlip";
import { isAdult, MINIMUM_AGE } from "../../lib/age";
import { haveBothRevealed } from "../matches/reveal";
import { deriveHeadlineAndTags, QUIZ_QUESTIONS, scoreQuiz } from "./quiz";

export async function getMyProfile(userId: string) {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError("User not found.", 404);

  return withoutSecrets(user);
}

/** The one place that decides what "my profile" looks like to the app. */
function withoutSecrets(user: User) {
  const { passwordHash, otpCodeHash, refreshTokenHash, ninHash, ...safe } = user;
  return safe;
}

export async function updateProfile(userId: string, data: Prisma.UserUpdateInput) {
  if (data.dateOfBirth instanceof Date && !isAdult(data.dateOfBirth)) {
    throw new AppError(`You must be ${MINIMUM_AGE} or older to use Gehtta.`, 400);
  }

  // These two were compared with the NIN slip, so changing them afterwards
  // would make the check meaningless.
  if (data.dateOfBirth instanceof Date || typeof data.realName === "string") {
    const current = await db.user.findUnique({ where: { id: userId } });
    if (current?.idVerificationStatus === "VERIFIED") {
      const birthdayChanged =
        data.dateOfBirth instanceof Date && data.dateOfBirth.getTime() !== current.dateOfBirth?.getTime();
      const nameChanged = typeof data.realName === "string" && data.realName !== current.realName;
      if (birthdayChanged || nameChanged) {
        throw new AppError("Your real name and date of birth can't be changed after your ID is verified.", 409);
      }
    }
  }

  try {
    const user = await db.user.update({ where: { id: userId }, data });
    return withoutSecrets(user);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new AppError("That secret name is already taken.", 409);
    }
    throw err;
  }
}

export async function submitQuiz(userId: string, answers: Record<string, string>) {
  const answeredCount = Object.keys(answers).length;
  if (answeredCount < QUIZ_QUESTIONS.length) {
    throw new AppError(
      `Please answer all ${QUIZ_QUESTIONS.length} questions (only ${answeredCount} received).`,
      400
    );
  }

  let scores;
  try {
    scores = scoreQuiz(answers);
  } catch (err) {
    throw new AppError(err instanceof Error ? err.message : "Invalid quiz answers.", 400);
  }

  const { headline, tags } = deriveHeadlineAndTags(scores);

  await db.user.update({
    where: { id: userId },
    data: {
      compatibilityAnswers: answers,
      compatibilityScores: scores as unknown as Prisma.InputJsonValue,
      compatibilityTags: tags,
    },
  });

  return { headline, tags };
}

export async function getCompatibilityResult(userId: string) {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user || !user.compatibilityScores) {
    throw new AppError("Quiz not completed yet.", 404);
  }

  const scores = user.compatibilityScores as Record<string, number>;
  const { headline, tags } = deriveHeadlineAndTags(scores as any);
  return { headline, tags };
}

const MAX_TRIES_PER_DAY = 5;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const SLIP_MESSAGES: Record<SlipProblem, string> = {
  NOT_A_SLIP: "We couldn't read a NIN slip in that photo. Lay it flat in good light and try again.",
  NIN_NOT_FOUND: "The number you typed doesn't match the slip. Check all 11 digits, or take a clearer photo.",
  NAME_MISMATCH: "The name on the slip doesn't match your profile. Your real name must be spelled as it is on your NIN.",
  DATE_OF_BIRTH_MISMATCH: "The date of birth on the slip doesn't match your profile.",
};

/** Turns the uploaded photo into a cleaned-up picture, refusing anything that isn't one. */
async function decodeSlipPhoto(dataUrl: string): Promise<Buffer> {
  const upload = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
  if (upload.length > MAX_IMAGE_BYTES) throw new AppError("That photo is too large. The limit is 8 MB.", 413);
  const photo = await preparePhoto(upload);
  if (!photo) throw new AppError("Upload a JPG or PNG photo of your NIN slip.", 400);
  return photo;
}

/**
 * Our own ID check, with no outside service. Reads the photo of the NIN slip
 * on this server and compares it with the profile: the number, the name, and
 * the date of birth when the slip shows one.
 *
 * What it can't do is ask NIMC whether the slip is genuine, so an edited slip
 * can pass. NIMC only allows that lookup through its approved partners.
 *
 * The photo lives in memory while it's read and is then gone. Neither it nor
 * the NIN is ever saved or logged.
 */
export async function verifyNinSlip(userId: string, nin: string, slipPhoto: string) {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError("User not found.", 404);
  if (user.idVerificationStatus === "VERIFIED") throw new AppError("Your ID is already verified.", 409);
  if (!user.realName || nameParts(user.realName).length < 2) {
    throw new AppError("Add your full real name to your profile first, as it appears on your NIN.", 400);
  }
  if (!user.dateOfBirth) throw new AppError("Add your date of birth to your profile first.", 400);

  const triesToday = await db.idVerificationJob.count({
    where: { userId, createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
  });
  if (triesToday >= MAX_TRIES_PER_DAY) {
    throw new AppError("You've tried a few times today. Please try again tomorrow.", 429);
  }
  const photo = await decodeSlipPhoto(slipPhoto);

  // Saved before reading, so repeated tries count even if they're sent together.
  const job = await db.idVerificationJob.create({ data: { userId } });

  const finish = (status: "VERIFIED" | "FAILED", resultJson: Prisma.InputJsonValue, extra = {}) =>
    db.$transaction([
      db.user.update({ where: { id: userId }, data: { idVerificationStatus: status, ...extra } }),
      db.idVerificationJob.update({ where: { id: job.id }, data: { status, resultJson } }),
    ]);

  let result: SlipResult;
  try {
    result = await checkSlipPhoto(photo, { nin, realName: user.realName, dateOfBirth: user.dateOfBirth });
  } catch (err) {
    console.error("NIN slip reader failed:", err instanceof Error ? err.message : err);
    // Our fault, not theirs, so it doesn't use up a try.
    await db.idVerificationJob.delete({ where: { id: job.id } });
    throw new AppError("We couldn't read the photo just now. Please try again in a minute.", 503);
  }

  if (!result.ok) {
    await finish("FAILED", { reason: result.reason });
    throw new AppError(SLIP_MESSAGES[result.reason], 422);
  }

  try {
    await finish(
      "VERIFIED",
      { dateOfBirthSeen: result.dateOfBirthSeen },
      { ninHash: ninFingerprint(nin), ninConsentAt: new Date() }
    );
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      await finish("FAILED", { reason: "NIN_ALREADY_USED" });
      throw new AppError("This NIN has already been used to verify a Gehtta account.", 409);
    }
    throw err;
  }
  return { status: "VERIFIED" as const };
}

export async function getIdVerificationStatus(userId: string) {
  const user = await db.user.findUnique({ where: { id: userId } });
  return { status: user?.idVerificationStatus ?? "UNSUBMITTED" };
}

export async function getUploadUrl(userId: string, folder: UploadFolder, fileExtension: string) {
  return getPresignedUploadUrl(folder, userId, fileExtension);
}

export async function confirmUpload(
  userId: string,
  folder: "profile-photos" | "voice-intros",
  publicUrl: string
) {
  const field = folder === "profile-photos" ? "profilePhotoUrl" : "voiceIntroUrl";
  await db.user.update({ where: { id: userId }, data: { [field]: publicUrl } });
  return { [field]: publicUrl };
}

/**
 * What OTHER users are allowed to see: no email, no real name, nothing private.
 * The photo is only filled in once both people have chosen to reveal.
 */
export async function getPublicProfile(viewerId: string, userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      secretName: true,
      bio: true,
      traits: true,
      profilePhotoUrl: true,
      voiceIntroUrl: true,
      gender: true,
      compatibilityTags: true,
    },
  });
  if (!user) throw new AppError("User not found.", 404);

  const canSeePhoto = viewerId === userId || (await haveBothRevealed(viewerId, userId));
  return { ...user, profilePhotoUrl: canSeePhoto ? user.profilePhotoUrl : null };
}
