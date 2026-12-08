import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import Editor from '@monaco-editor/react';
import { Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { socket } from '../utils/socket';
import { useAuthStore } from '../store/authStore';
import { useRoomStore } from '../store/roomStore';
import MonacoEditor from '../components/MonacoEditor';
import CollaborativeCanvas from '../components/ExcalidrawCanvas';
import JudgingOverlay from '../components/JudgingOverlay';
import ArenaLeaderboard from '../components/leaderBoard';
import VoiceCall from '../components/VoiceCall';
import { JUDGE0_LANGUAGES } from '../constants/languages';
import api from '../utils/axios';
import { formatTime } from '../utils/time';

const parseCanvasElements = (canvas) => {
  try {
    const parsed = JSON.parse(canvas || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const parseTimeInput = (value) => {
  const parts = String(value).split(':');
  let seconds;
  if (parts.length === 3) {
    seconds = (Number.parseInt(parts[0], 10) * 3600)
      + (Number.parseInt(parts[1], 10) * 60)
      + Number.parseInt(parts[2], 10);
  } else if (parts.length === 2) {
    seconds = (Number.parseInt(parts[0], 10) * 60) + Number.parseInt(parts[1], 10);
  } else {
    seconds = Number.parseInt(parts[0], 10) || 0;
  }
  return Number.isFinite(seconds) ? seconds : null;
};

function QuestionBrief({ question }) {
  if (!question) {
    return (
      <p className="text-xs text-slate-500 uppercase tracking-wider">
        Preparing your question...
      </p>
    );
  }

  const sampleCases = (question.testCases || []).filter((tc) => !tc.isHidden).slice(0, 3);
  const isSystemDesign = String(question.topic || '').toLowerCase() === 'system-design';

  return (
    <div className="space-y-4 text-left">
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xxs font-black uppercase tracking-wider text-slate-300">
            {isSystemDesign ? 'System Design' : 'DSA'}
          </span>
          <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xxs font-black uppercase tracking-wider text-slate-300">
            {question.difficulty || 'medium'}
          </span>
        </div>
        <h2 className="text-base font-black leading-snug text-slate-100">
          {question.title}
        </h2>
      </div>

      <p className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-300">
        {question.prompt}
      </p>

      {question.constraints && (
        <div className="border-l-2 border-slate-700 pl-3">
          <p className="mb-1 text-xxs font-bold uppercase tracking-wider text-slate-500">
            Constraints
          </p>
          <p className="whitespace-pre-wrap font-mono text-[11px] text-slate-400">
            {question.constraints}
          </p>
        </div>
      )}

      {sampleCases.length > 0 && (
        <div className="space-y-2">
          <p className="text-xxs font-bold uppercase tracking-wider text-slate-500">
            {isSystemDesign ? 'Design Checkpoints' : 'Sample Test Cases'}
          </p>
          {sampleCases.map((tc, index) => (
            <div key={index} className="overflow-hidden rounded border border-slate-800 bg-slate-950">
              <div className="border-b border-slate-800 bg-slate-900 px-3 py-1">
                <span className="text-xxs font-black uppercase tracking-wider text-slate-500">
                  {isSystemDesign ? 'Checkpoint' : 'Example'} {index + 1}
                </span>
              </div>
              <div className="space-y-2 p-3">
                <div>
                  <span className="text-xxs font-bold uppercase text-slate-600">Input</span>
                  <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded bg-slate-900/60 p-2 font-mono text-[11px] text-slate-300">
                    {tc.input || '(empty)'}
                  </pre>
                </div>
                <div>
                  <span className="text-xxs font-bold uppercase text-slate-600">
                    {isSystemDesign ? 'Expected Coverage' : 'Output'}
                  </span>
                  <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded bg-slate-900/60 p-2 font-mono text-[11px] text-emerald-300">
                    {tc.expectedOutput || '(empty)'}
                  </pre>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {question.timeLimitMs && (
        <p className="border-t border-slate-800 pt-2 text-xxs uppercase tracking-wider text-slate-600">
          ⏱ Time limit: {(question.timeLimitMs / 1000).toFixed(0)}s per test case
        </p>
      )}
    </div>
  );
}

function RoomChat({ open, onToggle, messages, input, onInputChange, onSend }) {
  return (
    <>
      <button
        onClick={onToggle}
        aria-label={open ? 'Close room chat' : 'Open room chat'}
        className="fixed bottom-4 right-4 z-[70] rounded-full bg-indigo-600 p-3 text-white shadow-lg hover:bg-indigo-500"
      >
        💬
      </button>
      {open && (
        <aside className="fixed bottom-0 right-0 top-0 z-[70] flex w-80 max-w-[90vw] shrink-0 flex-col border-l border-slate-800 bg-slate-900 shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-800 p-4">
            <h3 className="text-xs font-black uppercase text-slate-400">Room Chat</h3>
            <button onClick={onToggle} className="text-slate-500 hover:text-white">✕</button>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages.map((message, index) => (
              <div key={`${message.timestamp || ''}-${index}`} className="break-words text-sm">
                <span className="font-bold text-indigo-400">{message.username}: </span>
                <span className="text-slate-300">{message.message}</span>
              </div>
            ))}
          </div>
          <form onSubmit={onSend} className="flex gap-2 border-t border-slate-800 p-4">
            <input
              type="text"
              value={input}
              onChange={(event) => onInputChange(event.target.value)}
              maxLength={1000}
              className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
              placeholder="Type a message..."
            />
            <button type="submit" className="rounded bg-indigo-600 px-4 text-xs font-bold uppercase text-white">
              Send
            </button>
          </form>
        </aside>
      )}
    </>
  );
}

export default function Room() {
  const { inviteCode } = useParams();
  const navigate = useNavigate();
  const [isVerified, setIsVerified] = useState(false);
  const [verifying, setVerifying] = useState(true);
  const user = useAuthStore((state) => state.user);
  const store = useRoomStore();

  const roomCode = inviteCode?.toUpperCase() || '';

  const [matchState, setMatchState] = useState('waiting');
  const [settings, setSettings] = useState({
    topic: 'dsa',
    difficulty: 'medium',
    rounds: 3,
    codeTimeSec: 180,
    explainTimeSec: 90,
    maxPlayers: 4,
  });
  const [myQuestion, setMyQuestion] = useState(null);
  const [buildTimeLeft, setBuildTimeLeft] = useState(0);
  const [explainTimeLeft, setExplainTimeLeft] = useState(0);
  const [hasSubmittedBuild, setHasSubmittedBuild] = useState(false);
  const [pitchData, setPitchData] = useState(null);
  const [pitchResults, setPitchResults] = useState(null);
  const [selectedLanguage, setSelectedLanguage] = useState('javascript');
  const [summaryData, setSummaryData] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [isReady, setIsReady] = useState(false);
  const [hostId, setHostId] = useState(null);
  const [currentRound, setCurrentRound] = useState(1);
  const [submittedNotice, setSubmittedNotice] = useState('');
  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [chatOpen, setChatOpen] = useState(false);
  const [timeDrafts, setTimeDrafts] = useState({});
  const [copied, setCopied] = useState(false);

  const editorRef = useRef(null);
  const canvasRef = useRef(null);
  const hasSubmittedRef = useRef(false);
  const noticeTimerRef = useRef(null);

  const applyRoomSnapshot = useCallback((data) => {
    if (!data) return;
    setParticipants(data.participants || []);
    setSettings((previous) => ({ ...previous, ...(data.settings || {}) }));
    const normalizedHostId = data.hostId?._id || data.hostId;
    setHostId(normalizedHostId ? String(normalizedHostId) : null);
    const myParticipant = data.participants?.find(
      (participant) => String(participant.userId) === String(user?._id)
    );
    setIsReady(Boolean(myParticipant?.isReady));
    setCurrentRound(data.currentRound || 1);
    setMatchState(data.matchState || 'waiting');
  }, [user?._id]);

  useEffect(() => {
    let cancelled = false;
    const checkAccess = async () => {
      try {
        await api.get(`/rooms/${inviteCode}/verify`);
        if (!cancelled) setIsVerified(true);
      } catch {
        if (!cancelled) navigate('/dashboard');
      } finally {
        if (!cancelled) setVerifying(false);
      }
    };
    checkAccess();
    return () => {
      cancelled = true;
    };
  }, [inviteCode, navigate]);

  useEffect(() => {
    if (!isVerified) return undefined;
    if (!inviteCode) return;
    const roomToken = inviteCode.toUpperCase();
    socket.roomId = roomToken;

    const requestState = () => {
      socket.emit('request-build-state', { inviteCode: roomToken }, (state) => {
        if (!state?.success) return;

        if (state.matchState === 'build_phase') {
          setMatchState('build_phase');
          setMyQuestion(state.question || null);
          setBuildTimeLeft(Number(state.durationSec) || 0);
          hasSubmittedRef.current = Boolean(state.hasSubmitted);
          setHasSubmittedBuild(Boolean(state.hasSubmitted));
          setPitchData(null);
          setPitchResults(null);
          setCurrentRound(state.currentRound || 1);
        } else if (state.matchState === 'pitch_phase' && state.pitch) {
          setMatchState('pitch_phase');
          setPitchData(state.pitch);
          setExplainTimeLeft(Number(state.pitch.explainTimeSec) || 0);
          setPitchResults(null);
          setCurrentRound(state.currentRound || 1);
        } else if (state.matchState === 'finished') {
          setMatchState('finished');
        }
      });
    };

    const joinRoom = () => {
      socket.emit('join-room', {
        inviteCode: roomToken,
      }, (res) => {
        if (res?.success) {
          applyRoomSnapshot(res.data);
          store.initRoomSession(res.data);
          requestState();
        } else {
          if (res?.error?.toLowerCase().includes('spectator')) {
            alert(res.error);
          }
          navigate('/dashboard');
        }
      });
    };
    if (socket.connected) joinRoom();
    socket.on('connect', joinRoom);
    socket.on('room-started', joinRoom);

    socket.on('build-phase-started', (data) => {
      setMatchState('build_phase');
      setBuildTimeLeft(Number(data.durationSec) || 0);
      hasSubmittedRef.current = Boolean(data.hasSubmitted);
      setHasSubmittedBuild(Boolean(data.hasSubmitted));
      setPitchData(null);
      setPitchResults(null);
      setSubmittedNotice('');
      if (data.currentRound) setCurrentRound(data.currentRound);

      // The room event intentionally contains no question. Request just this
      // player's prompt so private questions never enter the shared broadcast.
      socket.emit('request-my-question', { inviteCode: roomToken }, (res) => {
        if (!res?.success) {
          console.error('Could not load private build question:', res?.error);
          return;
        }
        setMyQuestion(res.question || null);
        setBuildTimeLeft(Number(res.durationSec) || 0);
        hasSubmittedRef.current = Boolean(res.hasSubmitted);
        setHasSubmittedBuild(Boolean(res.hasSubmitted));
        if (res.currentRound) setCurrentRound(res.currentRound);
      });
    });

    socket.on('player-submitted-build', (data) => {
      setSubmittedNotice(`${data.username || 'A player'} submitted`);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = setTimeout(() => setSubmittedNotice(''), 3000);
    });

    socket.on('pitch-phase-started', (data) => {
      setMatchState('pitch_phase');
      setPitchData(data);
      setExplainTimeLeft(Number(data.explainTimeSec) || 0);
      setPitchResults(null);
      setSubmittedNotice('');
      if (data.currentRound) setCurrentRound(data.currentRound);
    });

    socket.on('pitch-results', (data) => {
      setPitchResults(data);
    });

    socket.on('round-ended', (data) => {
      setMatchState('waiting');
      setCurrentRound(data.currentRound || 1);
      if (data.participants) {
        setParticipants(data.participants);
        const myParticipant = data.participants.find(
          (participant) => String(participant.userId) === String(user?._id)
        );
        setIsReady(Boolean(myParticipant?.isReady));
      }
      setMyQuestion(null);
      setBuildTimeLeft(0);
      hasSubmittedRef.current = false;
      setHasSubmittedBuild(false);
      setPitchData(null);
      setPitchResults(null);
    });

    socket.on('build-phase-failed', (data) => {
      setMatchState('waiting');
      alert(data?.error || 'Could not start the build phase');
    });

    socket.on('match-summary-ready', (data) => {
      setMatchState('finished');
      setSummaryData(data);
    });

    socket.on('user-joined', (data) => {
      if (data.participants) setParticipants(data.participants);
    });

    socket.on('user-left', (data) => {
      if (data.participants) setParticipants(data.participants);
    });

    socket.on('room-updated', (data) => {
      if (data.participants) {
        setParticipants(data.participants);
        const myParticipant = data.participants.find(
          (participant) => String(participant.userId) === String(user?._id)
        );
        setIsReady(Boolean(myParticipant?.isReady));
      }
      if (data.settings) {
        setSettings((previous) => ({ ...previous, ...data.settings }));
      }
    });

    if (!socket.connected) socket.connect();

    return () => {
      if (socket.connected) socket.emit('leave-room', { inviteCode: roomToken });

      socket.off('connect', joinRoom);
      socket.off('room-started', joinRoom);
      socket.off('build-phase-started');
      socket.off('player-submitted-build');
      socket.off('pitch-phase-started');
      socket.off('pitch-results');
      socket.off('round-ended');
      socket.off('build-phase-failed');
      socket.off('match-summary-ready');
      socket.off('user-joined');
      socket.off('user-left');
      socket.off('room-updated');

      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      store.clearRoomStore();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inviteCode, isVerified, navigate]);

  useEffect(() => {
    if (!isVerified) return undefined;
    const handleReceiveMessage = (message) => {
      setMessages((previous) => [...previous, message]);
    };

    socket.on('receive-message', handleReceiveMessage);
    return () => socket.off('receive-message', handleReceiveMessage);
  }, [isVerified]);

  const handleSubmitBuild = useCallback((isAuto = false) => {
    if (matchState !== 'build_phase' || hasSubmittedRef.current) return;

    const code = editorRef.current ? editorRef.current.getValue() : '';
    const canvas = canvasRef.current
      ? JSON.stringify(canvasRef.current.getSceneElements())
      : '[]';

    const languageId = JUDGE0_LANGUAGES[selectedLanguage] || JUDGE0_LANGUAGES.javascript;
    socket.emit('submit-build', { inviteCode: roomCode, code, canvas, languageId }, (res) => {
      if (res?.success) {
        hasSubmittedRef.current = true;
        setHasSubmittedBuild(true);
      } else if (!isAuto) {
        alert(res?.error || 'Could not submit build');
      }
    });
  }, [matchState, roomCode, selectedLanguage]);

  // Build countdown. When it reaches zero the local client auto-submits its
  // progress; the backend timer is the final fallback if the client is gone.
  useEffect(() => {
    if (matchState !== 'build_phase' || hasSubmittedBuild) return;

    if (buildTimeLeft <= 0) {
      handleSubmitBuild(true);
      return;
    }

    const timer = setTimeout(() => {
      setBuildTimeLeft((prev) => Math.max(0, prev - 1));
    }, 1000);

    return () => clearTimeout(timer);
  }, [matchState, buildTimeLeft, hasSubmittedBuild, handleSubmitBuild]);

  useEffect(() => {
    if (matchState !== 'pitch_phase' || explainTimeLeft <= 0) return undefined;
    const timer = setInterval(() => {
      setExplainTimeLeft((previous) => Math.max(0, previous - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [matchState, explainTimeLeft]);

  const handleNextPitch = () => {
    socket.emit('next-pitch', { inviteCode: roomCode }, (res) => {
      if (!res?.success) alert(res?.error || 'Could not advance the pitch');
    });
  };

  const toggleReady = () => {
    socket.emit('toggle-ready', { inviteCode: roomCode }, (res) => {
      if (res?.success) setIsReady(Boolean(res.isReady));
      else alert(res?.error || 'Could not update ready status');
    });
  };

  const startMatch = () => {
    socket.emit('start-room-session', { inviteCode: roomCode }, (res) => {
      if (!res?.success) alert(res?.error || 'Could not start the match');
    });
  };

  const handleUpdateSettings = (key, value) => {
    if (typeof value === 'number' && !Number.isFinite(value)) return;
    const newSettings = { ...settings, [key]: value };
    setSettings(newSettings);
    socket.emit('update-settings', {
      inviteCode: roomCode,
      settings: newSettings,
    }, (res) => {
      if (res?.success) {
        setSettings((previous) => ({ ...previous, ...(res.settings || {}) }));
      } else {
        setSettings(settings);
      }
    });
  };

  const handleTimeDraftChange = (key, value, maxSeconds) => {
    setTimeDrafts((previous) => ({ ...previous, [key]: value }));
    const seconds = parseTimeInput(value);
    if (seconds === null) return;
    const clamped = Math.max(30, Math.min(maxSeconds, seconds));
    handleUpdateSettings(key, clamped);
  };

  const handleTimeDraftBlur = (key) => {
    setTimeDrafts((previous) => {
      const next = { ...previous };
      delete next[key];
      return next;
    });
  };

  const handleSendMessage = (event) => {
    event.preventDefault();
    const message = chatInput.trim();
    if (!message) return;

    socket.emit('send-message', { roomId: roomCode, message });
    setMessages((previous) => [
      ...previous,
      { userId: user?._id, username: user?.username || 'You', message, timestamp: new Date() },
    ]);
    setChatInput('');
  };

  const handleLeave = () => {
    navigate('/dashboard');
  };

  const handleLeaveLobby = () => {
    socket.emit('leave-room', { inviteCode });
    socket.disconnect();
    navigate('/dashboard');
  };

  const isHost = Boolean(hostId) && String(hostId) === String(user?._id);
  const isActivePlayer = String(pitchData?.activePlayerId) === String(user?._id);
  const isSystemDesign = String(pitchData?.question?.topic || '').toLowerCase() === 'system-design';
  const pitchLanguage = Object.entries(JUDGE0_LANGUAGES)
    .find(([, languageId]) => Number(languageId) === Number(pitchData?.submission?.languageId))?.[0]
    || 'javascript';

  if (verifying) {
    return <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center font-mono">Verifying Room Access...</div>;
  }
  if (!isVerified) return null;

  if (matchState === 'finished') {
    if (summaryData) {
      return (
        <>
          <ArenaLeaderboard summaryData={summaryData} onLeave={handleLeave} />
          <RoomChat
            open={chatOpen}
            onToggle={() => setChatOpen((open) => !open)}
            messages={messages}
            input={chatInput}
            onInputChange={setChatInput}
            onSend={handleSendMessage}
          />
        </>
      );
    }

    return (
      <>
        <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-950 text-slate-200">
          <div className="h-10 w-10 animate-spin rounded-full border-[3px] border-slate-700 border-t-amber-500" />
          <p className="text-xs font-black uppercase tracking-widest text-amber-400">
            Compiling arena standings...
          </p>
        </div>
        <RoomChat
          open={chatOpen}
          onToggle={() => setChatOpen((open) => !open)}
          messages={messages}
          input={chatInput}
          onInputChange={setChatInput}
          onSend={handleSendMessage}
        />
      </>
    );
  }

  if (matchState === 'build_phase') {
    return (
      <div className="flex h-screen flex-col bg-slate-950 font-mono text-slate-200">
        <header className="flex shrink-0 flex-col justify-between gap-3 border-b border-slate-800 bg-slate-900 p-4 sm:flex-row sm:items-center">
          <div className="min-w-0 text-left">
            <div className="text-xxs font-black uppercase tracking-widest text-slate-500">
              Build Phase · Round {currentRound}
            </div>
            <h2 className="truncate text-xl font-bold text-white">
              {myQuestion?.title || 'Preparing your question...'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {submittedNotice && (
              <span className="text-xxs font-bold uppercase tracking-wider text-emerald-400">
                {submittedNotice}
              </span>
            )}
            <div className={`text-3xl font-mono font-black tracking-widest ${buildTimeLeft < 60 ? 'text-red-500 animate-pulse' : 'text-amber-500'}`}>
              {formatTime(buildTimeLeft)}
            </div>
            <button
              onClick={() => handleSubmitBuild(false)}
              disabled={hasSubmittedBuild}
              className={`rounded px-6 py-2 text-xs font-black uppercase tracking-wider transition ${
                hasSubmittedBuild
                  ? 'cursor-not-allowed bg-slate-800 text-slate-500'
                  : 'bg-emerald-600 text-white hover:bg-emerald-500'
              }`}
            >
              {hasSubmittedBuild ? 'Submitted' : 'Submit Build'}
            </button>
            <button
              onClick={handleLeave}
              className="rounded border border-slate-700 bg-slate-800/40 px-3 py-2 text-xxs font-black uppercase tracking-wider text-slate-400 hover:border-red-900 hover:bg-red-950 hover:text-red-400"
            >
              Leave
            </button>
          </div>
        </header>

        <div className="flex flex-1 gap-3 overflow-hidden p-3">
          <aside className="hidden w-80 shrink-0 overflow-y-auto rounded border-2 border-slate-800 bg-slate-900 p-4 lg:block">
            <QuestionBrief question={myQuestion} />
          </aside>

          <div className="flex min-w-0 flex-1 flex-col gap-3 xl:flex-row">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded border-2 border-slate-800 bg-slate-900">
              <div className="flex shrink-0 items-center gap-2 border-b border-slate-800 bg-slate-950 px-3 py-2">
                <label htmlFor="build-language" className="text-xxs font-black uppercase tracking-wider text-slate-500">
                  Language
                </label>
                <select
                  id="build-language"
                  value={selectedLanguage}
                  onChange={(event) => setSelectedLanguage(event.target.value)}
                  disabled={hasSubmittedBuild}
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white disabled:opacity-50"
                >
                  <option value="javascript">JavaScript</option>
                  <option value="python">Python</option>
                  <option value="cpp">C++</option>
                  <option value="java">Java</option>
                  <option value="go">Go</option>
                  <option value="rust">Rust</option>
                </select>
              </div>
              <div className="relative min-h-0 flex-1">
                <MonacoEditor
                  roomId={roomCode}
                  language={selectedLanguage}
                  languageId={JUDGE0_LANGUAGES[selectedLanguage]}
                  readOnly={hasSubmittedBuild}
                  isIsolated
                  defaultStdin={(myQuestion?.testCases || []).find((tc) => !tc.isHidden)?.input ?? ''}
                  onMount={(editor) => { editorRef.current = editor; }}
                />
                {hasSubmittedBuild && (
                  <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-2 bg-slate-950/75">
                    <span className="text-lg font-black uppercase tracking-widest text-emerald-400">
                      Build Submitted
                    </span>
                    <span className="text-xs uppercase tracking-wider text-slate-400">
                      Waiting for the other players...
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="relative flex-1 overflow-hidden rounded border-2 border-slate-800 bg-slate-900">
              <CollaborativeCanvas
                roomId={roomCode}
                isIsolated
                onMount={(api) => { canvasRef.current = api; }}
              />
              {hasSubmittedBuild && (
                <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-2 bg-slate-950/75">
                  <span className="text-lg font-black uppercase tracking-widest text-emerald-400">
                    Canvas Submitted
                  </span>
                  <span className="text-xs uppercase tracking-wider text-slate-400">
                    Waiting for the other players...
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
        <RoomChat
          open={chatOpen}
          onToggle={() => setChatOpen((open) => !open)}
          messages={messages}
          input={chatInput}
          onInputChange={setChatInput}
          onSend={handleSendMessage}
        />
      </div>
    );
  }

  if (matchState === 'pitch_phase' && pitchData) {
    return (
      <div className="flex h-screen flex-col gap-3 overflow-hidden bg-slate-950 p-3 font-mono text-slate-200">
        <header className="flex shrink-0 flex-col justify-between gap-3 rounded-lg border-2 border-slate-800 bg-slate-900 p-4 sm:flex-row sm:items-center">
          <div className="min-w-0 text-left">
            <div className="text-xxs font-black uppercase tracking-widest text-slate-500">
              Pitch Phase · Round {currentRound} · {pitchData.currentTurnIndex + 1}/{pitchData.totalPlayers}
            </div>
            <h2 className="truncate text-xl font-black text-white">
              {pitchData.question?.title || 'Pitch'}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              <span className="font-black text-amber-400">{pitchData.activeUsername}</span>
              {' '}is explaining
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="text-2xl font-mono font-black text-amber-500 tracking-widest">
              {formatTime(explainTimeLeft)}
            </div>
            <VoiceCall
              roomName={roomCode}
              matchState={matchState}
              activePlayerId={pitchData.activePlayerId}
              myUserId={user?._id}
            />
            {isHost && (
              <button
                onClick={handleNextPitch}
                className="rounded bg-indigo-600 px-4 py-2 text-xxs font-black uppercase tracking-wider text-white hover:bg-indigo-500"
              >
                Next Player's Pitch →
              </button>
            )}
            <button
              onClick={handleLeave}
              className="rounded border border-slate-700 bg-slate-800/40 px-3 py-2 text-xxs font-black uppercase tracking-wider text-slate-400 hover:border-red-900 hover:bg-red-950 hover:text-red-400"
            >
              Leave
            </button>
          </div>
        </header>

        {pitchResults && (
          <div className="shrink-0 rounded border border-emerald-700/40 bg-emerald-950/30 px-4 py-2 text-xs font-bold text-emerald-300">
            Pitch scored · AI base {pitchResults.aiScore} + peer {pitchResults.peerScore.toFixed(1)}
            {' '}= {pitchResults.totalMatchScore} total match points
          </div>
        )}

        <div className="flex min-h-0 flex-1 gap-3">
          <aside className="hidden w-80 shrink-0 overflow-y-auto rounded-lg border-2 border-slate-800 bg-slate-900 p-4 lg:block">
            <QuestionBrief question={pitchData.question} />
          </aside>

          <div className="min-w-0 flex-1 overflow-hidden rounded-lg border-2 border-slate-800 bg-slate-900">
            {isSystemDesign ? (
              <Excalidraw
                key={pitchData.activePlayerId}
                initialData={{
                  elements: parseCanvasElements(pitchData.submission?.canvas),
                  appState: { viewModeEnabled: true },
                }}
                viewModeEnabled
                theme="dark"
              />
            ) : (
              <Editor
                height="100%"
                theme="vs-dark"
                language={pitchLanguage}
                value={pitchData.submission?.code || '// No code submitted.'}
                options={{
                  readOnly: true,
                  minimap: { enabled: false },
                  scrollBeyondLastLine: false,
                  wordWrap: 'on',
                  automaticLayout: true,
                  padding: { top: 12 },
                }}
              />
            )}
          </div>
        </div>

        {isHost && !isActivePlayer && (
          <button
            onClick={handleNextPitch}
            className="fixed right-4 top-4 z-[60] rounded bg-indigo-600 px-4 py-2 text-xxs font-black uppercase tracking-wider text-white shadow-2xl hover:bg-indigo-500"
          >
            Next Player's Pitch →
          </button>
        )}

        {!isActivePlayer && (
          <JudgingOverlay
            key={pitchData.activePlayerId}
            roomId={roomCode}
            activePlayerId={pitchData.activePlayerId}
            activePlayerName={pitchData.activeUsername}
            participants={participants}
            myUserId={user?._id}
          />
        )}
        <RoomChat
          open={chatOpen}
          onToggle={() => setChatOpen((open) => !open)}
          messages={messages}
          input={chatInput}
          onInputChange={setChatInput}
          onSend={handleSendMessage}
        />
      </div>
    );
  }

  if (matchState === 'waiting') {
    const maxPlayers = Number(settings.maxPlayers) || 4;

    const handleCopyCode = () => {
      navigator.clipboard.writeText(inviteCode);
      setCopied(true);
      setTimeout(() => {
        setCopied(false);
      }, 2000);
    };

    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 font-mono p-8 flex flex-col items-center">
        <div className="max-w-6xl w-full flex flex-col lg:flex-row gap-8 items-start">
          <div className="flex-1 w-full">
            <div className="w-full bg-slate-900 border-4 border-slate-950 rounded-xl p-6 shadow-2xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b-4 border-slate-950 pb-4 mb-6 gap-4">
              <div className="text-left">
                <div className="text-xxs font-black uppercase tracking-widest text-slate-500">SESSION_NODE</div>
                <h2 className="text-xl font-black text-white uppercase tracking-tight">Match Lobby</h2>
              </div>
              <div className="flex items-center bg-slate-950 px-4 py-2 border-2 border-slate-800 rounded-lg shadow-inner">
                <div className="mr-6 text-left">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">ROOM CODE</span>
                  <span className="text-xl font-mono font-black tracking-widest text-emerald-400">{inviteCode}</span>
                </div>
                <button
                  onClick={handleCopyCode}
                  className={`px-3 py-1 text-xs font-black rounded border-2 transition-all duration-200 uppercase cursor-pointer ${
                    copied
                      ? 'bg-emerald-500 border-emerald-400 text-white shadow-[0_0_10px_rgba(16,185,129,0.5)]'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                  }`}
                >
                  {copied ? 'Copied!' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="mb-3 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-400 px-1">
              <span>Players: {participants.length} / {maxPlayers}</span>
              <span className="text-blue-400">ready For Battle Folks🔥</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
              {participants.map((player) => {
                const playerIsHost = String(player.userId) === String(hostId);

                return (
                  <div
                    key={player.userId}
                    className={`flex items-center justify-between p-3 rounded-lg border-4 border-slate-950 shadow-md transform transition ${
                    playerIsHost ? 'bg-amber-500 text-slate-950' : 'bg-emerald-600 text-white'
                  }`}>
                    <div className="flex items-center gap-3 text-left">
                      <div className={`h-10 w-10 rounded-full border-2 border-slate-950 flex items-center justify-center text-lg overflow-hidden shrink-0 ${
                        playerIsHost ? 'bg-amber-600' : 'bg-emerald-700'
                      }`}>
                        <img
                          src={`https://api.dicebear.com/7.x/bottts/svg?seed=${player.username}`}
                          alt="avatar"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div>
                        <div className="font-black text-sm uppercase truncate max-w-[140px]">
                          {player.username}
                        </div>
                        <div className={`text-[10px] font-bold uppercase tracking-wide ${
                          playerIsHost ? 'text-amber-950' : 'text-emerald-200'
                        }`}>
                          {playerIsHost ? 'Lobby Host' : player.isReady ? 'Ready to Brawl' : 'Not Ready'}
                        </div>
                      </div>
                    </div>
                    {playerIsHost ? (
                      <span className="text-xs font-black tracking-widest bg-amber-600/30 px-2 py-0.5 rounded border border-amber-600 text-amber-950 uppercase">
                        Host
                      </span>
                    ) : (
                      <div className={`h-6 w-6 rounded-full border-2 border-slate-950 flex items-center justify-center font-black text-xs shadow-sm select-none ${
                        player.isReady ? 'bg-emerald-400 text-slate-950' : 'bg-red-600 text-white'
                      }`}>
                        {player.isReady ? '✓' : '✕'}
                      </div>
                    )}
                  </div>
                );
              })}
              {Array.from({ length: Math.max(0, maxPlayers - participants.length) }).map((_, index) => (
                <div
                  key={`empty-${index}`}
                  className="flex items-center justify-between p-3 rounded-lg border-4 border-dashed border-slate-800 bg-slate-950/40 text-slate-600 select-none"
                >
                  <div className="flex items-center gap-3 text-left">
                    <div className="h-10 w-10 rounded-full border-2 border-dashed border-slate-800 flex items-center justify-center text-slate-700 text-xl font-black">
                      ?
                    </div>
                    <div>
                      <div className="font-bold text-sm uppercase tracking-wider text-slate-700">Open Slot</div>
                      <div className="text-[10px] font-bold uppercase text-slate-800">Awaiting Connection...</div>
                    </div>
                  </div>
                  <button
                    onClick={handleCopyCode}
                    className="h-6 w-6 rounded-full bg-slate-800 border-2 border-slate-950 flex items-center justify-center text-slate-400 font-black text-md hover:bg-slate-700 hover:text-white transition cursor-pointer"
                  >
                    +
                  </button>
                </div>
              ))}
            </div>

            <div className="border-t-4 border-slate-950 pt-4 mt-4 flex gap-4">
              <div className="flex-1">
                {isHost ? (
                  <button
                    onClick={startMatch}
                    className="w-full rounded-lg border-4 border-slate-950 py-3 text-sm font-black tracking-widest uppercase transition bg-blue-600 hover:bg-blue-500 text-white cursor-pointer shadow-md"
                  >
                    Launch Workspace Session ⚔️
                  </button>
                ) : (
                  <button
                    onClick={toggleReady}
                    className={`w-full rounded-lg border-4 border-slate-950 py-3 text-sm font-black tracking-widest uppercase transition ${
                      isReady
                        ? 'bg-emerald-700 hover:bg-emerald-600 text-white cursor-pointer'
                        : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 cursor-pointer'
                    }`}
                  >
                    {isReady ? '✓ Ready — Click to Unready' : 'Ready Up'}
                  </button>
                )}
              </div>
              <button
                onClick={handleLeaveLobby}
                className="px-6 rounded-lg bg-slate-950 border-4 border-slate-950 py-3 text-sm font-black text-slate-400 tracking-widest uppercase transition hover:bg-red-950 hover:text-red-400 hover:border-red-900 cursor-pointer shadow-md"
              >
                Leave
              </button>
            </div>
            </div>
          </div>

          {isHost && (
            <aside className="h-fit w-full space-y-4 rounded-xl border-2 border-slate-800 bg-slate-900 p-6 shadow-xl md:w-72">
              <h3 className="border-b border-slate-800 pb-2 text-center text-xs font-black uppercase tracking-widest text-slate-400">
                Match Settings
              </h3>

              <label className="block">
                <span className="text-[10px] font-bold uppercase text-slate-500">Topic</span>
                <select
                  value={settings.topic}
                  onChange={(event) => handleUpdateSettings('topic', event.target.value)}
                  className="mt-1 w-full cursor-pointer rounded border border-slate-700 bg-slate-950 p-2 text-xs text-white"
                >
                  <option value="dsa">DSA (Code)</option>
                  <option value="system-design">System Design</option>
                </select>
              </label>

              <label className="block">
                <span className="text-[10px] font-bold uppercase text-slate-500">Difficulty</span>
                <select
                  value={settings.difficulty}
                  onChange={(event) => handleUpdateSettings('difficulty', event.target.value)}
                  className="mt-1 w-full cursor-pointer rounded border border-slate-700 bg-slate-950 p-2 text-xs text-white"
                >
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </label>

              <label className="block">
                <span className="text-[10px] font-bold uppercase text-slate-500">Rounds</span>
                <input
                  type="number"
                  min="1"
                  max="5"
                  value={settings.rounds}
                  onChange={(event) => handleUpdateSettings('rounds', Number.parseInt(event.target.value, 10))}
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 p-2 text-xs text-white"
                />
              </label>

              <div>
                <label htmlFor="build-time-input" className="text-[10px] font-bold uppercase text-slate-500">Build Time (HH:MM:SS)</label>
                <input
                  id="build-time-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  spellCheck="false"
                  placeholder="00:03:00"
                  value={timeDrafts.codeTimeSec ?? formatTime(settings.codeTimeSec)}
                  onFocus={() => setTimeDrafts((previous) => ({ ...previous, codeTimeSec: formatTime(settings.codeTimeSec) }))}
                  onChange={(event) => handleTimeDraftChange('codeTimeSec', event.target.value, 600)}
                  onBlur={() => handleTimeDraftBlur('codeTimeSec')}
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 p-2 text-xs text-white font-mono"
                />
              </div>

              <div>
                <label htmlFor="pitch-time-input" className="text-[10px] font-bold uppercase text-slate-500">Pitch Time (HH:MM:SS)</label>
                <input
                  id="pitch-time-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  spellCheck="false"
                  placeholder="00:01:30"
                  value={timeDrafts.explainTimeSec ?? formatTime(settings.explainTimeSec)}
                  onFocus={() => setTimeDrafts((previous) => ({ ...previous, explainTimeSec: formatTime(settings.explainTimeSec) }))}
                  onChange={(event) => handleTimeDraftChange('explainTimeSec', event.target.value, 300)}
                  onBlur={() => handleTimeDraftBlur('explainTimeSec')}
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 p-2 text-xs text-white font-mono"
                />
              </div>
            </aside>
          )}
        </div>

        <RoomChat
          open={chatOpen}
          onToggle={() => setChatOpen((open) => !open)}
          messages={messages}
          input={chatInput}
          onInputChange={setChatInput}
          onSend={handleSendMessage}
        />
      </div>
    );
  }

  return (
    <>
      <div className="p-8 text-white">Rejoining match...</div>
      <RoomChat
        open={chatOpen}
        onToggle={() => setChatOpen((open) => !open)}
        messages={messages}
        input={chatInput}
        onInputChange={setChatInput}
        onSend={handleSendMessage}
      />
    </>
  );
}
