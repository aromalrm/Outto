import "server-only";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { audioExt } from "./ext";

const run = promisify(execFile);

export type VoiceFile = { bytes: Buffer; filename: string; type: string };

async function ffmpegPath(): Promise<string | null> {
  try {
    const mod = (await import("ffmpeg-static")) as unknown as { default?: string | null };
    return mod.default ?? null;
  } catch {
    return null;
  }
}

/**
 * LinkedIn plays voice notes best as AAC in an .m4a file, so convert the sender's recording to that.
 * An .m4a recording goes as is; if ffmpeg is missing or fails, the original file is sent.
 */
export async function toVoiceFile(bytes: Buffer, type: string): Promise<VoiceFile & { converted: boolean }> {
  const ext = audioExt(type);
  const original = { bytes, filename: `voice-note.${ext}`, type: type || "audio/webm", converted: false };
  if (ext === "m4a") return { ...original, type: "audio/mp4" };
  const bin = await ffmpegPath();
  if (!bin) return original;
  const dir = await mkdtemp(join(tmpdir(), "outto-voice-"));
  try {
    const src = join(dir, `in.${ext}`);
    const out = join(dir, "voice-note.m4a");
    await writeFile(src, bytes);
    await run(bin, ["-hide_banner", "-loglevel", "error", "-y", "-i", src, "-t", "60", "-vn", "-ac", "1", "-ar", "44100", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", out], {
      timeout: 30_000,
    });
    return { bytes: await readFile(out), filename: "voice-note.m4a", type: "audio/mp4", converted: true };
  } catch {
    return original;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
