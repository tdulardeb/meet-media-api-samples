import {MeetMediaApiClientImpl} from '../internal/meetmediaapiclient_impl';
import {MeetConnectionState} from '../types/enums';
import {MeetStreamTrack} from '../types/mediatypes';
import {MeetMediaApiClient, MeetSessionStatus} from '../types/meetmediaapiclient';
import {CalendarService, DetectedMeeting} from './calendar-service';
import {MeetingTracker} from './meeting-tracker';
import {SummaryEngine} from './summary-engine';
import {TranscriptionService} from './transcription-service';

// ── State ──────────────────────────────────────────────────────────────

let calendarService: CalendarService | null = null;
let activeClient: MeetMediaApiClient | null = null;
let activeTracker: MeetingTracker | null = null;
let activeTranscription: TranscriptionService | null = null;
let activeMeetingStartTime = 0;
let activeMeetingCode = '';
let activeMeetingTitle = '';
let lastSpeaker = 'Desconocido';

const summaryEngine = new SummaryEngine();

// ── Audio / Video element assignment ───────────────────────────────────

const AUDIO_IDS = [1, 2, 3];
let availableAudioIds = [...AUDIO_IDS];
const trackIdToElementId = new Map<string, number>();

function handleStreamChange(meetStreamTracks: MeetStreamTrack[]) {
  const localAvailableAudioIds = new Set(AUDIO_IDS);

  meetStreamTracks.forEach((mst: MeetStreamTrack) => {
    if (mst.mediaStreamTrack.kind !== 'audio') return;

    const elementId = trackIdToElementId.get(mst.mediaStreamTrack.id);
    if (elementId) {
      localAvailableAudioIds.delete(elementId);
      return;
    }

    const mediaStream = new MediaStream();
    mediaStream.addTrack(mst.mediaStreamTrack);

    const audioId = availableAudioIds.pop() ?? 1;
    localAvailableAudioIds.delete(audioId);

    const el = document.getElementById(`audio-${audioId}`) as HTMLAudioElement;
    if (el) el.srcObject = mediaStream;
    trackIdToElementId.set(mst.mediaStreamTrack.id, audioId);
  });

  availableAudioIds = [...localAvailableAudioIds];
}

// ── Session status handler ─────────────────────────────────────────────

function handleSessionChange(status: MeetSessionStatus) {
  let statusString: string;
  switch (status.connectionState) {
    case MeetConnectionState.WAITING:
      statusString = 'WAITING';
      break;

    case MeetConnectionState.JOINED:
      statusString = 'JOINED';
      console.log('[BOT] Conectado a la reunión exitosamente');

      if (activeTracker) {
        activeTracker.startTracking();
      }

      activeTranscription = new TranscriptionService(
        () => lastSpeaker,
        'es-ES',
      );
      activeTranscription.start();
      break;

    case MeetConnectionState.DISCONNECTED:
      statusString = 'DISCONNECTED';
      console.log('[BOT] Reunión terminada. Generando resumen...');
      onMeetingEnded();
      break;

    default:
      statusString = 'UNKNOWN';
      break;
  }

  const el = document.getElementById('session-status');
  if (el) el.textContent = `Estado: ${statusString}`;
}

// ── Meeting lifecycle ──────────────────────────────────────────────────

function joinDetectedMeeting(meeting: DetectedMeeting, accessToken: string) {
  if (activeClient) {
    console.log(
      `[BOT] Ya estoy en una reunión. Ignorando: ${meeting.title}`,
    );
    return;
  }

  activeMeetingCode = meeting.meetingCode;
  activeMeetingTitle = meeting.title;
  activeMeetingStartTime = Date.now();

  console.log(
    `[BOT] Reunión detectada: "${meeting.title}" (${meeting.meetingCode})`,
  );
  console.log('[BOT] Uniéndome automáticamente...');

  const el = document.getElementById('bot-status');
  if (el) el.textContent = `En reunión: ${meeting.title}`;

  const client = new MeetMediaApiClientImpl({
    meetingSpaceId: `spaces/${meeting.meetingCode}`,
    numberOfVideoStreams: 0,
    enableAudioStreams: true,
    accessToken,
  });

  activeClient = client;
  activeTracker = new MeetingTracker(client);

  client.sessionStatus.subscribe(handleSessionChange);
  client.meetStreamTracks.subscribe(handleStreamChange);

  // Track last speaker for transcription attribution
  client.mediaEntries.subscribe((entries) => {
    for (const entry of entries) {
      if (entry.audioMuted.get()) continue;
      const participant = entry.participant.get();
      if (participant) {
        const base = participant.participant;
        lastSpeaker =
          base.signedInUser?.displayName ??
          base.anonymousUser?.displayName ??
          base.phoneUser?.displayName ??
          'Desconocido';
      }
    }
  });

  client.joinMeeting().catch((err: unknown) => {
    console.error('[BOT] Error al unirse a la reunión:', err);
    activeClient = null;
    activeTracker = null;
    const statusEl = document.getElementById('bot-status');
    if (statusEl) statusEl.textContent = 'Error al unirse. Esperando...';
  });
}

function onMeetingEnded() {
  if (activeTracker) {
    activeTracker.stopTracking();
  }
  if (activeTranscription) {
    activeTranscription.stop();
  }

  summaryEngine.generate(
    activeTracker!,
    activeTranscription,
    activeMeetingCode,
    activeMeetingTitle,
    activeMeetingStartTime,
  );

  if (calendarService) {
    calendarService.resetJoinedMeeting(activeMeetingCode);
  }

  activeClient = null;
  activeTracker = null;
  activeTranscription = null;
  lastSpeaker = 'Desconocido';

  const el = document.getElementById('bot-status');
  if (el) el.textContent = 'Esperando siguiente reunión...';
}

// ── Public API (called from HTML) ──────────────────────────────────────

export function startBot() {
  // tslint:disable-next-line:no-any
  const tokenResponse = (window as any).tokenResponse;
  if (!tokenResponse) {
    console.error('[BOT] Primero debes hacer login.');
    return;
  }
  const accessToken = tokenResponse.access_token;

  console.log('[BOT] Iniciando bot de reuniones...');
  const el = document.getElementById('bot-status');
  if (el) el.textContent = 'Bot activo - Buscando reuniones...';

  calendarService = new CalendarService(accessToken);
  calendarService.start((meeting) => {
    joinDetectedMeeting(meeting, accessToken);
  });
}

export function stopBot() {
  console.log('[BOT] Deteniendo bot...');
  if (calendarService) {
    calendarService.stop();
    calendarService = null;
  }
  if (activeClient) {
    activeClient.leaveMeeting().catch(() => {});
  }
  const el = document.getElementById('bot-status');
  if (el) el.textContent = 'Bot detenido.';
}

// ── Manual join (fallback) ─────────────────────────────────────────────

export function manualJoin() {
  // tslint:disable-next-line:no-any
  const tokenResponse = (window as any).tokenResponse;
  if (!tokenResponse) {
    console.error('[BOT] Primero debes hacer login.');
    return;
  }

  const input = document.getElementById('meeting-code') as HTMLInputElement;
  const meetingCode = input?.value?.trim();
  if (!meetingCode) {
    console.error('[BOT] Ingresa un código de reunión.');
    return;
  }

  joinDetectedMeeting(
    {
      meetingCode,
      title: `Manual: ${meetingCode}`,
      startTime: new Date(),
    },
    tokenResponse.access_token,
  );
}

export function leaveMeeting() {
  if (activeClient) {
    activeClient.leaveMeeting().catch((err: unknown) => {
      console.error('[BOT] Error al salir:', err);
    });
  }
}
