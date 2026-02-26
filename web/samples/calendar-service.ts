interface CalendarEvent {
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  conferenceData?: {
    entryPoints?: Array<{
      entryPointType: string;
      uri: string;
    }>;
  };
  hangoutLink?: string;
}

interface CalendarListResponse {
  items?: CalendarEvent[];
}

export interface DetectedMeeting {
  meetingCode: string;
  title: string;
  startTime: Date;
  endTime?: Date;
}

const POLL_INTERVAL_MS = 30_000;
const LOOKAHEAD_MS = 2 * 60_000;

export class CalendarService {
  private pollTimer: number | null = null;
  private joinedMeetings = new Set<string>();

  constructor(private readonly accessToken: string) {}

  start(onMeetingFound: (meeting: DetectedMeeting) => void): void {
    console.log('[BOT] Buscando reuniones en tu calendario...');
    this.poll(onMeetingFound);
    this.pollTimer = window.setInterval(
      () => this.poll(onMeetingFound),
      POLL_INTERVAL_MS,
    );
  }

  stop(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.joinedMeetings.clear();
    console.log('[BOT] Calendar polling detenido.');
  }

  private async poll(
    onMeetingFound: (meeting: DetectedMeeting) => void,
  ): Promise<void> {
    try {
      const now = new Date();
      const soon = new Date(now.getTime() + LOOKAHEAD_MS);

      const params = new URLSearchParams({
        timeMin: now.toISOString(),
        timeMax: soon.toISOString(),
        singleEvents: 'true',
        orderBy: 'startTime',
      });

      const response = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`,
        {headers: {Authorization: `Bearer ${this.accessToken}`}},
      );

      if (!response.ok) {
        console.error(
          '[BOT] Error al consultar Calendar API:',
          response.status,
          await response.text(),
        );
        return;
      }

      const data = (await response.json()) as CalendarListResponse;

      for (const event of data.items ?? []) {
        const meetingCode = this.extractMeetingCode(event);
        if (!meetingCode) continue;
        if (this.joinedMeetings.has(meetingCode)) continue;

        this.joinedMeetings.add(meetingCode);

        const startTime = event.start?.dateTime
          ? new Date(event.start.dateTime)
          : new Date();
        const endTime = event.end?.dateTime
          ? new Date(event.end.dateTime)
          : undefined;

        onMeetingFound({
          meetingCode,
          title: event.summary ?? 'Sin título',
          startTime,
          endTime,
        });
      }
    } catch (err) {
      console.error('[BOT] Error en calendar polling:', err);
    }
  }

  private extractMeetingCode(event: CalendarEvent): string | null {
    const videoEntry = event.conferenceData?.entryPoints?.find(
      (ep) => ep.entryPointType === 'video',
    );
    const uri = videoEntry?.uri ?? event.hangoutLink;
    if (!uri) return null;

    const match = uri.match(/meet\.google\.com\/([a-z\-]+)/);
    return match ? match[1] : null;
  }

  resetJoinedMeeting(meetingCode: string): void {
    this.joinedMeetings.delete(meetingCode);
  }
}
