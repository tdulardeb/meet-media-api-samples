import {MeetConnectionState} from '../types/enums';
import {MediaEntry, MeetStreamTrack, Participant} from '../types/mediatypes';
import {MeetMediaApiClient} from '../types/meetmediaapiclient';

export interface MeetingEvent {
  type: 'join' | 'leave' | 'speak_start' | 'speak_stop';
  participant: string;
  time: number;
}

interface SpeakerState {
  isSpeaking: boolean;
  lastSpokeAt: number;
  totalSpeakingMs: number;
  speakStartedAt: number | null;
}

const SPEAKER_POLL_MS = 500;
const SPEAKER_SILENCE_THRESHOLD_MS = 2000;

export class MeetingTracker {
  private events: MeetingEvent[] = [];
  private knownParticipants = new Map<string, boolean>();
  private speakerStates = new Map<string, SpeakerState>();
  private speakerPollTimer: number | null = null;
  private unsubscribers: Array<() => void> = [];

  constructor(private readonly client: MeetMediaApiClient) {}

  startTracking(): void {
    const unsubParticipants = this.client.participants.subscribe(
      (participants) => this.onParticipantsChanged(participants),
    );
    this.unsubscribers.push(unsubParticipants);

    const unsubMediaEntries = this.client.mediaEntries.subscribe(
      (entries) => this.onMediaEntriesChanged(entries),
    );
    this.unsubscribers.push(unsubMediaEntries);

    this.speakerPollTimer = window.setInterval(
      () => this.pollSpeakers(),
      SPEAKER_POLL_MS,
    );

    console.log('[BOT] Tracking de participantes iniciado.');
  }

  stopTracking(): void {
    if (this.speakerPollTimer !== null) {
      clearInterval(this.speakerPollTimer);
      this.speakerPollTimer = null;
    }
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];

    for (const [name, state] of this.speakerStates) {
      if (state.isSpeaking && state.speakStartedAt !== null) {
        state.totalSpeakingMs += Date.now() - state.speakStartedAt;
        state.isSpeaking = false;
        state.speakStartedAt = null;
      }
    }
  }

  private onParticipantsChanged(participants: Participant[]): void {
    const currentNames = new Set<string>();

    for (const p of participants) {
      const name = getDisplayName(p);
      currentNames.add(name);

      if (!this.knownParticipants.has(name)) {
        this.knownParticipants.set(name, true);
        this.events.push({type: 'join', participant: name, time: Date.now()});
        console.log(`[BOT] ${name} se unió a la reunión`);
      } else if (!this.knownParticipants.get(name)) {
        this.knownParticipants.set(name, true);
        this.events.push({type: 'join', participant: name, time: Date.now()});
        console.log(`[BOT] ${name} volvió a la reunión`);
      }
    }

    for (const [name, present] of this.knownParticipants) {
      if (present && !currentNames.has(name)) {
        this.knownParticipants.set(name, false);
        this.events.push({type: 'leave', participant: name, time: Date.now()});
        console.log(`[BOT] ${name} salió de la reunión`);
      }
    }
  }

  private onMediaEntriesChanged(entries: MediaEntry[]): void {
    for (const entry of entries) {
      const participant = entry.participant.get();
      if (!participant) continue;
      const name = getDisplayName(participant);
      const audioMuted = entry.audioMuted.get();

      if (!this.speakerStates.has(name)) {
        this.speakerStates.set(name, {
          isSpeaking: false,
          lastSpokeAt: 0,
          totalSpeakingMs: 0,
          speakStartedAt: null,
        });
      }

      const state = this.speakerStates.get(name)!;
      if (!audioMuted && !state.isSpeaking) {
        state.isSpeaking = true;
        state.speakStartedAt = Date.now();
        state.lastSpokeAt = Date.now();
        this.events.push({
          type: 'speak_start',
          participant: name,
          time: Date.now(),
        });
        console.log(`[BOT] ${name} está hablando...`);
      }
    }
  }

  private pollSpeakers(): void {
    const now = Date.now();
    const entries = this.client.mediaEntries.get();

    const activeSpeakers = new Set<string>();
    for (const entry of entries) {
      const participant = entry.participant.get();
      if (!participant) continue;
      const name = getDisplayName(participant);
      if (!entry.audioMuted.get()) {
        activeSpeakers.add(name);
      }
    }

    for (const [name, state] of this.speakerStates) {
      if (activeSpeakers.has(name)) {
        state.lastSpokeAt = now;
        if (!state.isSpeaking) {
          state.isSpeaking = true;
          state.speakStartedAt = now;
          this.events.push({
            type: 'speak_start',
            participant: name,
            time: now,
          });
          console.log(`[BOT] ${name} está hablando...`);
        }
      } else if (
        state.isSpeaking &&
        now - state.lastSpokeAt > SPEAKER_SILENCE_THRESHOLD_MS
      ) {
        if (state.speakStartedAt !== null) {
          state.totalSpeakingMs += now - state.speakStartedAt;
        }
        state.isSpeaking = false;
        state.speakStartedAt = null;
        this.events.push({
          type: 'speak_stop',
          participant: name,
          time: now,
        });
      }
    }
  }

  getEvents(): MeetingEvent[] {
    return [...this.events];
  }

  getSpeakingTimes(): Map<string, number> {
    const result = new Map<string, number>();
    for (const [name, state] of this.speakerStates) {
      let total = state.totalSpeakingMs;
      if (state.isSpeaking && state.speakStartedAt !== null) {
        total += Date.now() - state.speakStartedAt;
      }
      result.set(name, total);
    }
    return result;
  }

  getParticipantNames(): string[] {
    return Array.from(this.knownParticipants.keys());
  }
}

export function getDisplayName(p: Participant): string {
  const base = p.participant;
  return (
    base.signedInUser?.displayName ??
    base.anonymousUser?.displayName ??
    base.phoneUser?.displayName ??
    'Desconocido'
  );
}
