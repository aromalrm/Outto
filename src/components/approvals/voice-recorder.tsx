"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { removeVoiceNote, saveVoiceNote } from "@/lib/services/draft-actions";
import { VOICE_SECONDS_MAX } from "@/lib/campaigns/steps";

type Voice = { senderName: string | null; mine: boolean; audioUrl: string | null; seconds: number | null };

/** Records a LinkedIn voice note in the sender's own voice, for one lead. Stops itself at a minute. */
export function VoiceRecorder({ draftId, voice, notes, leadName }: { draftId: string; voice: Voice; notes: string; leadName: string }) {
  const router = useRouter();
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAt = useRef(0);

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
      rec.current?.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  function stop() {
    if (timer.current) clearInterval(timer.current);
    if (rec.current?.state === "recording") rec.current.stop();
    setRecording(false);
  }

  async function record() {
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      return setError("Couldn't use the microphone. Allow it for this site in the browser.");
    }
    // LinkedIn prefers .m4a: record AAC where the browser can (Safari), else the server converts
    const type = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
    const r = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 96_000 } : undefined);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const secs = Math.round((Date.now() - startedAt.current) / 1000);
      const mime = (r.mimeType || type || "audio/webm").split(";")[0];
      const form = new FormData();
      form.set("id", draftId);
      form.set("seconds", String(Math.min(secs, VOICE_SECONDS_MAX)));
      form.set("audio", new File(chunks, "voice-note", { type: mime }));
      start(async () => {
        const res = await saveVoiceNote(form);
        if (!res.ok) return setError(res.error);
        router.refresh();
      });
    };
    rec.current = r;
    startedAt.current = Date.now();
    r.start();
    setRecording(true);
    setSeconds(0);
    timer.current = setInterval(() => {
      const s = Math.round((Date.now() - startedAt.current) / 1000);
      setSeconds(s);
      if (s >= VOICE_SECONDS_MAX) stop();
    }, 250);
  }

  return (
    <div className="mt-4">
      {notes.trim() && (
        <div className="bg-fill p-3 text-[13px] leading-relaxed">
          <div className="text-[12px] font-medium text-muted">What to say</div>
          <p className="mt-1 whitespace-pre-wrap">{notes}</p>
        </div>
      )}

      {voice.audioUrl ? (
        <div className="mt-3">
          <audio controls src={voice.audioUrl} className="w-full max-w-[460px]" />
          <div className="mt-1 text-[12px] text-muted">
            Recorded{voice.seconds ? `, ${voice.seconds}s` : ""}. Approve to send it to {leadName} from {voice.mine ? "your" : `${voice.senderName ?? "the sender"}'s`} LinkedIn.
          </div>
          {voice.mine && (
            <button
              type="button"
              className="link mt-2 text-[13px]"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const res = await removeVoiceNote({ id: draftId });
                  if (!res.ok) return setError(res.error);
                  router.refresh();
                })
              }
            >
              Delete and record again
            </button>
          )}
        </div>
      ) : voice.mine ? (
        <div className="mt-3 flex items-center gap-3">
          {recording ? (
            <Button type="button" onClick={stop}>
              Stop · {seconds}s / {VOICE_SECONDS_MAX}s
            </Button>
          ) : (
            <Button type="button" variant="secondary" onClick={record} disabled={pending}>
              {pending ? "Saving…" : "Record voice note"}
            </Button>
          )}
          <span className="text-[12px] text-muted">Up to a minute. Speak as you would on a call.</span>
        </div>
      ) : (
        <p className="mt-3 bg-fill p-3 text-[13px]">
          Waiting for {voice.senderName ?? "the sender"} to record this. Voice notes go out in the sender&apos;s own voice, so only they can record them.
        </p>
      )}
      {error && <p className="mt-2 border-l-2 border-ink pl-3 text-[13px]">{error}</p>}
    </div>
  );
}
