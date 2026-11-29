import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { socket } from '../utils/socket';
import { useAuthStore } from '../store/authStore';
import { useRoomStore } from '../store/roomStore';
import api from '../utils/axios';
import ArenaLeaderboard from '../components/leaderBoard';

import RoomHeader from '../components/RoomHeader';
import WorkspaceLayout from '../components/WorkspaceLayout';
import SidebarManager from '../components/SideBarManager';
import JudgingOverlay from '../components/JudgingOverlay';

export default function RoomPage() {
  const { inviteCode } = useParams();
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const store = useRoomStore();

  const roomCode = inviteCode?.toUpperCase() || '';

  const [viewMode, setViewMode] = useState('canvas');
  const [chatOpen, setChatOpen] = useState(false);
  const [questionPanelOpen, setQuestionPanelOpen] = useState(true);
  const [messages, setMessages] = useState([]);
  const [textInput, setTextInput] = useState('');
  const [arenaSummary, setArenaSummary] = useState(null);
  const [roomPassword, setRoomPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const roomPasswordRef = useRef('');
  const joinRoomRef = useRef(null);
  // Apply the topic-aware default layout only once; reconnects must not override
  // a view mode the player has since chosen manually.
  const viewInitializedRef = useRef(false);

  // Match State Machine (mirrors the server's room.matchState)
  const [matchState, setMatchState] = useState('waiting');
  const [activePlayerId, setActivePlayerId] = useState(null);

  useEffect(() => {
    if (!inviteCode) return;
    const roomToken = inviteCode.toUpperCase();
    socket.roomId = roomToken;

    // The Submit button needs store.activeQuestion. The question panel fetches the
    // question on its own, so without this a refreshed player would see the problem
    // but get "No active question" when submitting.
    const syncActiveQuestion = async () => {
      try {
        const round = useRoomStore.getState().currentRound;
        const res = await api.get(`/questions/${roomToken}/${round}`);
        if (res.data?.data) store.setActiveQuestion(res.data.data);
      } catch {
        // 404 = host hasn't started a round yet; nothing to sync.
      }
    };

    // Joining is idempotent on the server. It runs on mount AND on every socket
    // (re)connect: a reconnected socket is a brand-new socket that is no longer in
    // the room, so without this the player silently stops receiving every event.
    const joinRoom = () => {
      socket.emit("join-room", {
        inviteCode: roomToken,
        password: roomPasswordRef.current,
      }, (res) => {
        if (res?.success) {
          setNeedsPassword(false);
          setPasswordError('');
          store.initRoomSession(res.data);
          setMatchState(res.data.matchState || 'waiting');
          setActivePlayerId(res.data.activePlayerId ? String(res.data.activePlayerId) : null);
          if (!viewInitializedRef.current) {
            viewInitializedRef.current = true;
            setViewMode(res.data.settings?.topic === 'system-design' ? 'canvas' : 'editor');
          }
          syncActiveQuestion();
        } else {
          if (res?.error === "ROOM_PASSWORD_REQUIRED" || res?.error === "Invalid room password") {
            setNeedsPassword(true);
            setPasswordError(res.error === "Invalid room password" ? res.error : '');
            return;
          }
          // The server locks the room once a match starts. Anyone who is not
          // already a participant is rejected here and sent back to the lobby.
          if (res?.error?.toLowerCase().includes('spectator')) {
            alert(res.error);
          }
          navigate('/dashboard');
        }
      });
    };
    joinRoomRef.current = joinRoom;

    if (socket.connected) joinRoom();
    socket.on("connect", joinRoom);

    // Host started the match while this player was already on the room page.
    socket.on("room-started", joinRoom);

    socket.on("user-joined", (data) => {
      if (data.participants) store.setParticipants(data.participants);
    });

    socket.on("user-left", (data) => {
      // Prefer the server's authoritative roster; fall back to filtering locally.
      if (data.participants) {
        store.setParticipants(data.participants);
        return;
      }
      const currentParticipants = useRoomStore.getState().participants;
      store.setParticipants(currentParticipants.filter(p => p.userId !== data.userId));
    });

    // Host setting changes (normally lobby-only, but keeps late joiners in sync).
    socket.on("room-updated", (data) => {
      if (data.participants) store.setParticipants(data.participants);
      if (data.settings) store.setSettings(data.settings);
    });

    socket.on("receive-message", (data) => {
      setMessages((prev) => [...prev, {
        senderId: data.userId,
        username: data.username,
        text: data.message,
        timestamp: new Date(data.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      }]);
    });

    socket.on("round-question-ready", (questionData) => {
      store.setActiveQuestion(questionData);
    });

    // Coding -> Explaining -> Judging transitions from the game loop.
    socket.on("phase-changed", (data) => {
      setMatchState(data.matchState);
      if (data.activePlayerId) setActivePlayerId(String(data.activePlayerId));
      store.syncPhase(data);
    });

    // Judging -> next player's Coding (or Finished) after the tally.
    socket.on("turn-results", (data) => {
      const nextState = data.nextMatchState || 'coding';
      const nextActivePlayerId = data.nextActivePlayerId ? String(data.nextActivePlayerId) : null;
      setMatchState(nextState);
      setActivePlayerId(nextActivePlayerId);
      store.syncPhase({ matchState: nextState, activePlayerId: nextActivePlayerId });
    });

    socket.on("turn-started", (data) => {
      store.syncTurnStart(data);
    });

    // 🚀 FIXED: Re-injected active listener parameters for round advancement hooks
    socket.on("turn-ended", (data) => {
      store.syncTurnEnd(data);
    });

    socket.on("turn-skipped", () => {
      const currentTurnIndex = useRoomStore.getState().turnIndex;
      store.syncTurnEnd({ turnIndex: currentTurnIndex });
    });

    socket.on("all-turns-complete", () => {
      console.log("📥 FRONTEND: 'all-turns-complete' received! Mounting loading screen overlay...");
      store.setAllTurnsComplete();
      setArenaSummary({ loading: true, leaderboard: [], winnerName: null, feedback: "" });

      // Safety net: if match-summary-ready never arrives in 45s, dismiss spinner
      const fallbackTimer = setTimeout(() => {
        setArenaSummary((prev) => {
          if (prev?.loading) {
            return {
              leaderboard: [],
              feedback: "Score compilation timed out. Check with the host.",
              winnerName: null,
            };
          }
          return prev;
        });
      }, 45000);

      // Clear timer as soon as real summary arrives
      socket.once("match-summary-ready", () => clearTimeout(fallbackTimer));
    });

    socket.on("match-summary-ready", (data) => {
      console.log("🏆 FRONTEND: 'match-summary-ready' arrived with payload:", data);
      setArenaSummary(data);
    });

    // Phase-2 AI scoring events
    socket.on("phase2-reviewing", (data) => {
      store.setPhase2Reviewing(data);
    });

    socket.on("phase2-complete", (data) => {
      store.setPhase2Complete(data);
    });

    socket.on("phase2-failed", (data) => {
      store.setPhase2Failed(data);
      // Ensure spinner is dismissed even if leaderboard never arrives
      setArenaSummary((prev) => {
        if (prev?.loading) {
          return {
            leaderboard: [],
            feedback: "AI scoring failed — showing provisional scores.",
            winnerName: null,
          };
        }
        return prev;
      });
    });

    return () => {
      // Tell the server (and everyone else) we left: Leave button, back button or
      // any navigation away. A closed tab/refresh is covered by the server's
      // disconnect grace period instead.
      if (socket.connected) socket.emit("leave-room", { inviteCode: roomToken });

      socket.off("connect", joinRoom);
      socket.off("room-started", joinRoom);
      socket.off("user-joined");
      socket.off("user-left");
      socket.off("room-updated");
      socket.off("receive-message");
      socket.off("round-question-ready");
      socket.off("phase-changed");
      socket.off("turn-results");
      socket.off("turn-started");
      socket.off("turn-ended");
      socket.off("turn-skipped");
      socket.off("all-turns-complete");
      socket.off("match-summary-ready");
      socket.off("phase2-reviewing");
      socket.off("phase2-complete");
      socket.off("phase2-failed");
      joinRoomRef.current = null;
      store.clearRoomStore();
    };
  }, [inviteCode, navigate]);

  const handleSendMessage = (e) => {
    e.preventDefault();
    if (!textInput.trim() || !inviteCode) return;
    const text = textInput.trim();
    socket.emit("send-message", { roomId: inviteCode.toUpperCase(), message: text });
    setMessages((prev) => [...prev, {
      senderId: user?._id,
      username: user?.username,
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }]);
    setTextInput('');
  };

  const handleLeave = () => {
    navigate('/dashboard');
  };

  const isActivePlayer = String(activePlayerId) === String(user?._id);
  const isExplainingPhase = matchState === 'explaining';
  const activePlayerName = store.participants.find(
    (p) => String(p.userId) === String(activePlayerId)
  )?.username || 'Player';

  if (needsPassword) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 p-4">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            joinRoomRef.current?.();
          }}
          className="bg-slate-900 p-8 rounded-lg border border-slate-700 max-w-sm w-full space-y-4"
        >
          <h2 className="text-xl font-black text-white text-center">Private Room</h2>
          <p className="text-xs text-slate-400 text-center">This room requires a password to enter.</p>
          <input
            type="password"
            placeholder="Password"
            value={roomPassword}
            onChange={(event) => {
              setRoomPassword(event.target.value);
              roomPasswordRef.current = event.target.value;
              setPasswordError('');
            }}
            autoFocus
            className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-white"
          />
          {passwordError && <p className="text-xs text-red-400">{passwordError}</p>}
          <button
            type="submit"
            className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-2 rounded"
          >
            Enter Room
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-slate-950 text-slate-200 antialiased overflow-hidden relative">
      <RoomHeader
        user={user}
        viewMode={viewMode}
        onViewChange={setViewMode}
        onToggleProblem={() => setQuestionPanelOpen(!questionPanelOpen)}
        onToggleChat={() => setChatOpen(!chatOpen)}
        questionPanelOpen={questionPanelOpen}
        chatOpen={chatOpen}
        onLeave={handleLeave}
        socket={socket}
        isActivePlayer={isActivePlayer}
        isExplainingPhase={isExplainingPhase}
      />

      <div className="flex-1 flex relative bg-slate-950 w-full overflow-hidden p-2 gap-2">
        <SidebarManager
          questionPanelOpen={questionPanelOpen}
          chatOpen={chatOpen}
          setChatOpen={setChatOpen}
          messages={messages}
          textInput={textInput}
          setTextInput={setTextInput}
          onSendMessage={handleSendMessage}
          user={user}
        />
        <WorkspaceLayout
          viewMode={viewMode}
          user={user}
          socket={socket}
        />
      </div>

      {matchState === 'judging' && String(activePlayerId) !== String(user?._id) && (
        <JudgingOverlay
          roomId={roomCode}
          activePlayerId={activePlayerId}
          activePlayerName={activePlayerName}
          participants={store.participants}
          myUserId={user?._id}
        />
      )}

      {arenaSummary && (
        <ArenaLeaderboard
          summaryData={arenaSummary}
          onLeave={handleLeave}
        />
      )}
    </div>
  );
}
