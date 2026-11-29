import { useEffect, useRef, useState } from 'react';
import { Room, RoomEvent } from 'livekit-client';
import api from '../utils/axios';

export default function VoiceCall({ roomName, matchState = 'waiting', activePlayerId, myUserId }) {
  const roomRef = useRef(null);
  const [joined, setJoined] = useState(false);
  const [muted, setMuted] = useState(true);
  const [participants, setParticipants] = useState([]);

  const joinCall = async () => {
    try {
      const res = await api.get(`/users/voice-token?roomName=${roomName}`);
      const { token, url } = res.data;

      const room = new Room();
      roomRef.current = room;

      room.on(RoomEvent.ParticipantConnected, () => {
        setParticipants([...room.remoteParticipants.values()]);
      });

      room.on(RoomEvent.ParticipantDisconnected, () => {
        setParticipants([...room.remoteParticipants.values()]);
      });

      await room.connect(url, token);
      // Do not briefly publish audio before the phase-based mute policy runs.
      await room.localParticipant.setMicrophoneEnabled(false);
      setMuted(true);
      setJoined(true);
      console.log('🎙️ joined LiveKit room:', roomName);
    } catch (err) {
      console.error('❌ voice join error:', err.message);
    }
  };

  const toggleMute = async () => {
    if (matchState === 'pitch_phase' && String(myUserId) !== String(activePlayerId)) return;
    const shouldEnable = muted;
    await roomRef.current?.localParticipant.setMicrophoneEnabled(shouldEnable);
    setMuted(!shouldEnable);
  };

  useEffect(() => {
    return () => {
      if (roomRef.current) {
        roomRef.current.disconnect();
        roomRef.current = null;
      }
      setJoined(false);
      setMuted(true);
      setParticipants([]);
    };
  }, [roomName]);

  useEffect(() => {
    const localParticipant = roomRef.current?.localParticipant;
    if (!localParticipant || !joined) return;

    const shouldUnmute = matchState === 'pitch_phase'
      && String(myUserId) === String(activePlayerId);
    localParticipant.setMicrophoneEnabled(shouldUnmute);
    setMuted(!shouldUnmute);
  }, [matchState, activePlayerId, joined, myUserId]);

  return (
    <div className="flex items-center gap-2">
      {!joined ? (
        <button
          onClick={joinCall}
          className="cursor-pointer rounded border border-emerald-700 bg-emerald-600 px-3 py-1 text-xxs font-black uppercase tracking-wider text-white transition hover:bg-emerald-500"
        >
          🎙️ Join Voice
        </button>
      ) : (
        <div className="flex items-center gap-2">
          {participants.length > 0 && (
            <div className="flex items-center gap-1 text-xxs font-black text-emerald-400">
              🔊 {participants.length + 1} in call
            </div>
          )}

          <button
            onClick={toggleMute}
            disabled={matchState === 'pitch_phase' && String(myUserId) !== String(activePlayerId)}
            className={`cursor-pointer rounded border px-3 py-1 text-xxs font-black uppercase tracking-wider transition ${
              muted
                ? 'border-red-700 bg-red-600 text-white'
                : 'border-slate-600 bg-slate-700 text-slate-200 hover:bg-slate-600'
            }`}
          >
            {muted ? '🔇 Unmute' : '🎙️ Mute'}
          </button>
        </div>
      )}
    </div>
  );
}
