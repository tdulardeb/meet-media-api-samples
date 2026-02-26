import {MeetingTracker} from './meeting-tracker';
import {TranscriptionService} from './transcription-service';

export class SummaryEngine {
  generate(
    tracker: MeetingTracker,
    transcription: TranscriptionService | null,
    meetingCode: string,
    meetingTitle: string,
    startTime: number,
  ): void {
    const endTime = Date.now();
    const durationMs = endTime - startTime;
    const durationMin = Math.round(durationMs / 60_000);
    const events = tracker.getEvents();
    const speakingTimes = tracker.getSpeakingTimes();
    const participants = tracker.getParticipantNames();

    const lines: string[] = [];
    const separator = '='.repeat(50);

    lines.push('');
    lines.push(separator);
    lines.push('  RESUMEN DE REUNIÓN');
    lines.push(`  Título: ${meetingTitle}`);
    lines.push(`  Código: ${meetingCode}`);
    lines.push(
      `  Inicio: ${new Date(startTime).toLocaleTimeString('es-ES')}`,
    );
    lines.push(`  Fin: ${new Date(endTime).toLocaleTimeString('es-ES')}`);
    lines.push(`  Duración: ${durationMin} minutos`);
    lines.push(separator);
    lines.push('');

    lines.push('PARTICIPANTES:');
    if (participants.length === 0) {
      lines.push('  (ninguno detectado)');
    } else {
      for (const name of participants) {
        const joinEvent = events.find(
          (e) => e.type === 'join' && e.participant === name,
        );
        const leaveEvent = events
          .filter((e) => e.type === 'leave' && e.participant === name)
          .pop();

        const joinTime = joinEvent
          ? new Date(joinEvent.time).toLocaleTimeString('es-ES')
          : '?';
        const leaveTime = leaveEvent
          ? new Date(leaveEvent.time).toLocaleTimeString('es-ES')
          : new Date(endTime).toLocaleTimeString('es-ES');

        const speakMs = speakingTimes.get(name) ?? 0;
        const speakMin = Math.round(speakMs / 60_000);

        lines.push(
          `  - ${name} (entró: ${joinTime}, salió: ${leaveTime}) -- habló ~${speakMin} min`,
        );
      }
    }
    lines.push('');

    if (transcription) {
      const segments = transcription.getSegments();
      if (segments.length > 0) {
        lines.push('TRANSCRIPCIÓN:');
        for (const seg of segments) {
          const time = new Date(seg.timestamp).toLocaleTimeString('es-ES');
          lines.push(`  [${time}] ${seg.speaker}: ${seg.text}`);
        }
        lines.push('');
      }
    }

    lines.push(separator);
    lines.push('');

    console.log(lines.join('\n'));
  }
}
