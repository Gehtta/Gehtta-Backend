import path from "path";
import sharp from "sharp";
import { createWorker, PSM, type Worker } from "tesseract.js";

/**
 * Reads the text out of a photo on OUR OWN server. Nothing is sent to anyone
 * else: the reading engine and its English language file are both installed
 * with the app (tesseract.js and @tesseract.js-data/eng).
 */
const LANGUAGE_FOLDER = path.join(
  path.dirname(require.resolve("@tesseract.js-data/eng/package.json")),
  "4.0.0_best_int"
);
const TIME_LIMIT_MS = 45_000;
const MAX_PIXELS = 50_000_000;

// People hold phones at an angle, or sideways. Most photos are read first time.
const ANGLES = [0, 6, -6, 12, -12, 90, 270, 180];

let worker: Promise<Worker> | null = null;
let queue: Promise<unknown> = Promise.resolve();

function getWorker() {
  worker ??= createWorker("eng", 1, {
    langPath: LANGUAGE_FOLDER,
    cacheMethod: "none",
    gzip: true,
    // Without this, one damaged photo would crash the whole server.
    errorHandler: (err) => console.error("Slip reader:", err),
  })
    .then(async (created) => {
      await created.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
      return created;
    })
    .catch((err) => {
      worker = null; // let the next person try again
      throw err;
    });
  return worker;
}

/** Stops the engine. Used after a photo takes too long, and by the tests. */
export async function stopReader() {
  const current = worker;
  worker = null;
  await current?.then((w) => w.terminate()).catch(() => undefined);
}

/** Checks the upload really is a JPG, PNG or WebP picture of a sensible size, and cleans it up for reading. */
export async function preparePhoto(upload: Buffer): Promise<Buffer | null> {
  try {
    const { format } = await sharp(upload, { limitInputPixels: MAX_PIXELS }).metadata();
    if (!["jpeg", "png", "webp"].includes(format ?? "")) return null;
    return await sharp(upload, { limitInputPixels: MAX_PIXELS })
      .rotate() // use the direction the phone recorded
      .resize(2000, 2000, { fit: "inside" })
      .greyscale()
      .normalise()
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}

async function readOnce(photo: Buffer): Promise<string> {
  let timer: NodeJS.Timeout | undefined;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Reading the photo took too long")), TIME_LIMIT_MS);
  });
  try {
    const active = await getWorker();
    const result = await Promise.race([active.recognize(photo), tooLong]);
    return result.data.text;
  } catch (err) {
    await stopReader();
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function readAtAngles(photo: Buffer, isEnough: (text: string) => boolean) {
  for (const angle of ANGLES) {
    const turned = angle === 0 ? photo : await sharp(photo).rotate(angle, { background: "#fff" }).png().toBuffer();
    if (isEnough(await readOnce(turned))) return;
  }
}

/**
 * Reads a prepared photo, trying a few angles until `isEnough` says stop.
 * One photo at a time, so a busy evening can't use up the server's memory.
 */
export function readPhoto(photo: Buffer, isEnough: (text: string) => boolean): Promise<void> {
  const next = queue.then(() => readAtAngles(photo, isEnough));
  queue = next.catch(() => undefined);
  return next;
}
