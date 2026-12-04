import { useCallback, useEffect, useRef, useState } from "react";
import { bcp47For } from "@/lib/languages";

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: unknown) => void) | null;
  start: () => void;
  stop: () => void;
};

export function useVoiceRecognition(language: string) {
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [supported, setSupported] = useState(true);
  const recogRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) { setSupported(false); return; }
    const r = new Ctor();
    r.lang = bcp47For(language);
    r.continuous = false;
    r.interimResults = true;
    r.onresult = (e) => {
      let text = "";
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      setTranscript(text);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    recogRef.current = r;
    return () => { try { r.stop(); } catch { /* noop */ } };
  }, [language]);

  const start = useCallback(() => {
    if (!recogRef.current) return;
    setTranscript("");
    try { recogRef.current.start(); setListening(true); } catch { /* noop */ }
  }, []);
  const stop = useCallback(() => {
    recogRef.current?.stop();
    setListening(false);
  }, []);

  return { listening, transcript, supported, start, stop };
}

let currentAudio: HTMLAudioElement | null = null;
let playbackSeq = 0;

function fallbackBrowserSpeak(text: string, language: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = bcp47For(language);
  u.rate = 0.95;
  synth.speak(u);
}

const ARMENIAN_RE = /[\u0530-\u058F\uFB13-\uFB17]/;

export async function speak(text: string, language: string) {
  if (typeof window === "undefined") return;
  const trimmed = text?.trim();
  if (!trimmed) return;
  const seq = ++playbackSeq;

  // Stop any in-flight playback
  try {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.src = "";
      currentAudio = null;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  } catch {
    /* noop */
  }

  // Armenian: use Microsoft Azure Speech neural voices (hy-AM) for natural,
  // accurate pronunciation. Fall back to OS voice if Azure fails.
  const isArmenian =
    language.toLowerCase() === "armenian" || ARMENIAN_RE.test(trimmed);
  if (isArmenian) {
    try {
      const { azureTtsSpeak } = await import("@/lib/azureTts.functions");
      const result = await azureTtsSpeak({
        data: { text: trimmed, voice: "hy-AM-AnahitNeural" },
      });
      if (seq !== playbackSeq) return;
      if (!result.ok || !result.audio || !result.mime) {
        // Azure unavailable: try ElevenLabs (multilingual) before OS voice,
        // since most devices have no Armenian system voice.
        try {
          const { ttsSpeak } = await import("@/lib/tts.functions");
          const el = await ttsSpeak({
            data: { text: trimmed, voice: "George", languageCode: "hy" },
          });
          if (seq !== playbackSeq) return;
          if (el.ok && el.audio && el.mime) {
            const a = new Audio(`data:${el.mime};base64,${el.audio}`);
            currentAudio = a;
            await a.play();
            return;
          }
        } catch { /* noop */ }
        if (seq !== playbackSeq) return;
        fallbackBrowserSpeak(trimmed, "Armenian");
        return;
      }
      const url = `data:${result.mime};base64,${result.audio}`;
      const audio = new Audio(url);
      currentAudio = audio;
      await audio.play();
    } catch {
      if (seq !== playbackSeq) return;
      fallbackBrowserSpeak(trimmed, "Armenian");
    }
    return;
  }

  try {
    const { ttsSpeak } = await import("@/lib/tts.functions");
    const result = await ttsSpeak({ data: { text: trimmed, voice: "George" } });
    if (seq !== playbackSeq) return;
    if (!result.ok || !result.audio || !result.mime) {
      fallbackBrowserSpeak(trimmed, language);
      return;
    }
    const url = `data:${result.mime};base64,${result.audio}`;
    const audio = new Audio(url);
    currentAudio = audio;
    await audio.play();
  } catch {
    if (seq !== playbackSeq) return;
    fallbackBrowserSpeak(trimmed, language);
  }
}
