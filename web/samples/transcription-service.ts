export interface TranscriptSegment {
  speaker: string;
  text: string;
  timestamp: number;
}

interface SpeechRecognitionEvent {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}

interface SpeechRecognitionResultList {
  length: number;
  item(index: number): SpeechRecognitionResult;
  [index: number]: SpeechRecognitionResult;
}

interface SpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  item(index: number): SpeechRecognitionAlternative;
  [index: number]: SpeechRecognitionAlternative;
}

interface SpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface SpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: {error: string}) => void) | null;
  onend: (() => void) | null;
}

declare const webkitSpeechRecognition: {
  new (): SpeechRecognition;
};

export class TranscriptionService {
  private recognition: SpeechRecognition | null = null;
  private segments: TranscriptSegment[] = [];
  private currentSpeakerFn: () => string;
  private isRunning = false;

  constructor(getCurrentSpeaker: () => string, private lang = 'es-ES') {
    this.currentSpeakerFn = getCurrentSpeaker;
  }

  start(): boolean {
    const SpeechRecognitionClass =
      (window as any).SpeechRecognition ??
      (window as any).webkitSpeechRecognition;

    if (!SpeechRecognitionClass) {
      console.warn(
        '[BOT] Web Speech API no disponible en este navegador. ' +
          'Transcripción deshabilitada. Usa Chrome.',
      );
      return false;
    }

    const recognition: SpeechRecognition = new SpeechRecognitionClass();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = this.lang;

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          const text = result[0].transcript.trim();
          if (text) {
            const speaker = this.currentSpeakerFn();
            this.segments.push({speaker, text, timestamp: Date.now()});
            console.log(`[BOT] [Transcripción] ${speaker}: "${text}"`);
          }
        }
      }
    };

    recognition.onerror = (event: {error: string}) => {
      if (event.error === 'no-speech') return;
      console.error('[BOT] Error en transcripción:', event.error);
    };

    recognition.onend = () => {
      if (this.isRunning) {
        try {
          recognition.start();
        } catch (_e) {
          // Already started, ignore
        }
      }
    };

    this.recognition = recognition;

    try {
      recognition.start();
      this.isRunning = true;
      console.log(`[BOT] Transcripción iniciada (idioma: ${this.lang})`);
      return true;
    } catch (err) {
      console.error('[BOT] No se pudo iniciar transcripción:', err);
      return false;
    }
  }

  stop(): void {
    this.isRunning = false;
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Already stopped
      }
      this.recognition = null;
    }
  }

  getSegments(): TranscriptSegment[] {
    return [...this.segments];
  }

  getFullTranscript(): string {
    return this.segments.map((s) => `${s.speaker}: ${s.text}`).join('\n');
  }
}
