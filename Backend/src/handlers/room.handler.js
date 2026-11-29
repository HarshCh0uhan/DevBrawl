import { createRoomInternal, joinRoomInternal } from "../controllers/room.controller.js";
import { Room } from "../models/room.model.js";
import { beginBuildPhase } from "./game.handler.js";
import { cancelPendingLeave, hasLiveSocket, removeUserFromRoom } from "../utils/presence.js";
import bcrypt from "bcryptjs";

const ALLOWED_TOPICS = ["dsa", "system-design"];
const ALLOWED_DIFFICULTIES = ["easy", "medium", "hard"];

const toClientRoom = (room) => {
  const obj = typeof room.toJSON === "function" ? room.toJSON() : { ...room };
  delete obj.lastSummary;
  delete obj.password;
  // Build-phase questions and submissions are private per player. They must
  // never be included in a shared room payload; use request-build-state instead.
  delete obj.roundQuestions;
  delete obj.roundSubmissions;
  delete obj.currentJudgingScores;
  return obj;
};

export const registerRoomHandlers = (io, socket) => {

  socket.on("create-room", async (payload, callback) => {
    const data = typeof payload === "string" ? JSON.parse(payload) : payload;
    try {
      const newRoom = await createRoomInternal(data, socket.user);
      await socket.join(newRoom.inviteCode);
      socket.currentRoom = newRoom.inviteCode;
      if (typeof callback === "function") {
        callback({ success: true, data: toClientRoom(newRoom) });
      } else {
        socket.emit("room-created", { success: true, data: toClientRoom(newRoom) });
      }
    } catch (error) {
      console.error("❌ create-room error:", error.message);
      if (typeof callback === "function") {
        callback({ success: false, error: error.message });
      } else {
        socket.emit("room-created", { success: false, error: error.message });
      }
    }
  });

  socket.on("join-room", async (payload, callback) => {
    const data = typeof payload === "string" ? JSON.parse(payload) : payload;
    try {
      const code = data.inviteCode?.toUpperCase();
      const room = await Room.findOne({ inviteCode: code }).select("+password");

      if (!room) return callback?.({ success: false, error: "Room not found" });

      // SECURITY LOCK: Prevent random joins once the match has left the lobby
      if (room.matchState !== "waiting") {
        const existingPlayer = room.participants.find(p => p.userId.toString() === socket.user._id.toString());
        if (!existingPlayer) {
          return callback?.({ success: false, error: "Match already in progress. Spectators are not allowed." });
        }
      }

      if (room.isPrivate) {
        if (!data.password) {
          return callback?.({ success: false, error: "ROOM_PASSWORD_REQUIRED" });
        }
        const isMatch = room.password && await bcrypt.compare(data.password, room.password);
        if (!isMatch) {
          return callback?.({ success: false, error: "Invalid room password" });
        }
      }

      const updatedRoom = await joinRoomInternal(data, socket.user);
      cancelPendingLeave(updatedRoom.inviteCode, socket.user._id);
      await socket.join(updatedRoom.inviteCode);
      socket.currentRoom = updatedRoom.inviteCode;

      // Re-send the current private phase payload after reconnect. The join
      // response remains sanitized; private build questions are only sent to
      // the returning participant.
      const userId = socket.user._id.toString();
      if (updatedRoom.matchState === "build_phase") {
        const question = updatedRoom.roundQuestions?.[userId];
        if (question) {
          const durationSec = 30 * 60;
          const startedAt = updatedRoom.buildPhaseStartedAt
            ? new Date(updatedRoom.buildPhaseStartedAt).getTime()
            : Date.now();
          const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);

          socket.emit("build-phase-started", {
            question,
            durationSec: Math.max(0, durationSec - elapsedSec),
            currentRound: updatedRoom.currentRound,
            hasSubmitted: Boolean(updatedRoom.roundSubmissions?.[userId]),
          });
        }
      } else if (updatedRoom.matchState === "pitch_phase" && updatedRoom.activePlayerId) {
        const activePlayerId = updatedRoom.activePlayerId.toString();
        const activePlayer = updatedRoom.participants.find(
          (p) => p.userId.toString() === activePlayerId
        );
        if (activePlayer) {
          socket.emit("pitch-phase-started", {
            activePlayerId,
            activeUsername: activePlayer.username,
            hostId: updatedRoom.hostId.toString(),
            question: updatedRoom.roundQuestions?.[activePlayerId] || null,
            submission: updatedRoom.roundSubmissions?.[activePlayerId] || { code: "", canvas: "[]" },
            explainTimeSec: updatedRoom.settings?.explainTimeSec || 90,
            currentRound: updatedRoom.currentRound,
            currentTurnIndex: updatedRoom.phase?.startsWith("dsa_")
              ? updatedRoom.dsaTurnIndex
              : updatedRoom.currentTurnIndex,
            totalPlayers: updatedRoom.participants.length,
          });
        }
      }

      socket.to(updatedRoom.inviteCode).emit("user-joined", {
        userId: socket.user._id,
        username: socket.user.username,
        systemMessage: `${socket.user.username} has joined the workspace.`,
        participants: updatedRoom.participants
      });

      if (updatedRoom.matchState === "finished" && updatedRoom.lastSummary) {
        socket.emit("match-summary-ready", updatedRoom.lastSummary);
      }

      if (typeof callback === "function") {
        callback({ success: true, data: toClientRoom(updatedRoom) });
      }
    } catch (error) {
      if (typeof callback === "function") {
        callback({ success: false, error: error.message });
      }
    }
  });

  socket.on("leave-room", async (payload, callback) => {
    try {
      const data = typeof payload === "string" ? JSON.parse(payload) : payload;
      const code = (data?.inviteCode || socket.currentRoom || "").toUpperCase();
      if (!code) return callback?.({ success: false, error: "inviteCode is required" });

      cancelPendingLeave(code, socket.user._id);
      await socket.leave(code);
      if (socket.currentRoom === code) socket.currentRoom = null;

      if (!(await hasLiveSocket(io, code, socket.user._id))) {
        await removeUserFromRoom(io, code, socket.user);
      }
      callback?.({ success: true });
    } catch (error) {
      console.error("❌ leave-room error:", error.message);
      callback?.({ success: false, error: error.message });
    }
  });

  // NEW: Toggle Ready State
  socket.on("toggle-ready", async (payload, callback) => {
    try {
      const code = (payload.inviteCode || socket.currentRoom || "").toUpperCase();
      const room = await Room.findOne({ inviteCode: code });
      if (!room) return callback?.({ success: false, error: "Room not found" });

      const participant = room.participants.find(p => p.userId.toString() === socket.user._id.toString());
      if (!participant) return callback?.({ success: false, error: "Player not in room" });

      participant.isReady = !participant.isReady;
      await room.save();

      io.to(code).emit("room-updated", { participants: room.participants });
      callback?.({ success: true, isReady: participant.isReady });
    } catch (err) {
      callback?.({ success: false, error: err.message });
    }
  });

  // Host-only lobby settings. Only editable while the room is still waiting.
  socket.on("update-settings", async (payload, callback) => {
    try {
      const data = typeof payload === "string" ? JSON.parse(payload) : payload;
      const inviteCode = (data?.inviteCode || socket.currentRoom || "").toUpperCase();
      const incoming = data?.settings || {};

      const room = await Room.findOne({ inviteCode });
      if (!room) return callback?.({ success: false, error: "Room not found" });
      if (room.hostId.toString() !== socket.user._id.toString()) {
        return callback?.({ success: false, error: "Only the host can change settings" });
      }
      if (room.matchState !== "waiting") {
        return callback?.({ success: false, error: "Cannot change settings after match starts" });
      }

      const current = room.settings && typeof room.settings.toObject === "function"
        ? room.settings.toObject()
        : { ...(room.settings || {}) };
      const merged = { ...current };

      // Reconcile legacy free-text topics (e.g. 'Arrays') to the DSA mode.
      if (!ALLOWED_TOPICS.includes(String(merged.topic || "").toLowerCase())) {
        merged.topic = "dsa";
      }

      if (incoming.topic !== undefined) {
        const topic = String(incoming.topic).toLowerCase();
        if (!ALLOWED_TOPICS.includes(topic)) {
          return callback?.({ success: false, error: "Topic must be dsa or system-design" });
        }
        merged.topic = topic;
      }

      if (incoming.difficulty !== undefined) {
        const difficulty = String(incoming.difficulty).toLowerCase();
        if (!ALLOWED_DIFFICULTIES.includes(difficulty)) {
          return callback?.({ success: false, error: "Difficulty must be easy, medium or hard" });
        }
        merged.difficulty = difficulty;
      }

      if (incoming.rounds !== undefined) {
        const rounds = Number(incoming.rounds);
        if (!Number.isFinite(rounds) || rounds < 1 || rounds > 5) {
          return callback?.({ success: false, error: "Rounds must be between 1 and 5" });
        }
        merged.rounds = Math.round(rounds);
      }

      if (incoming.codeTimeSec !== undefined) {
        const codeTimeSec = Number(incoming.codeTimeSec);
        if (!Number.isFinite(codeTimeSec) || codeTimeSec < 30 || codeTimeSec > 600) {
          return callback?.({ success: false, error: "Code time must be between 30 and 600 seconds" });
        }
        merged.codeTimeSec = Math.round(codeTimeSec);
      }

      if (incoming.explainTimeSec !== undefined) {
        const explainTimeSec = Number(incoming.explainTimeSec);
        if (!Number.isFinite(explainTimeSec) || explainTimeSec < 30 || explainTimeSec > 300) {
          return callback?.({ success: false, error: "Explain time must be between 30 and 300 seconds" });
        }
        merged.explainTimeSec = Math.round(explainTimeSec);
      }

      if (incoming.maxPlayers !== undefined) {
        const maxPlayers = Number(incoming.maxPlayers);
        if (!Number.isFinite(maxPlayers) || maxPlayers < 2 || maxPlayers > 8) {
          return callback?.({ success: false, error: "Max players must be between 2 and 8" });
        }
        if (maxPlayers < room.participants.length) {
          return callback?.({ success: false, error: "Max players cannot be lower than the current roster" });
        }
        merged.maxPlayers = Math.round(maxPlayers);
      }

      room.settings = merged;
      room.markModified("settings");
      await room.save();

      io.to(inviteCode).emit("room-updated", {
        participants: room.participants,
        settings: room.settings,
      });

      callback?.({ success: true, settings: room.settings });
    } catch (err) {
      console.error("❌ update-settings error:", err.message);
      callback?.({ success: false, error: err.message });
    }
  });

  // UPDATED: Enforce Ready State and start the first Build Phase
  socket.on("start-room-session", async (payload, callback) => {
    const inviteCode = payload?.inviteCode?.toUpperCase();
    try {
      if (!inviteCode) return callback?.({ success: false, error: "inviteCode is required" });

      const room = await Room.findOne({ inviteCode });
      if (!room) return callback?.({ success: false, error: "Room not found" });
      if (room.hostId.toString() !== socket.user._id.toString()) {
        return callback?.({ success: false, error: "Only the host can start the match" });
      }
      if (room.participants.length < 2) {
        return callback?.({ success: false, error: "Need at least 2 players to start" });
      }

      const allReady = room.participants.every(p => p.isReady);
      if (!allReady) {
        return callback?.({ success: false, error: "Not all players are ready!" });
      }

      // Lock the room before generating questions so nobody can slip in.
      room.matchState = "build_phase";
      room.currentTurnIndex = 0;
      room.currentRound = 1;
      room.activePlayerId = null;
      room.currentJudgingScores = {};
      room.roundQuestions = {};
      room.roundSubmissions = {};
      room.markModified("currentJudgingScores");
      room.markModified("roundQuestions");
      room.markModified("roundSubmissions");
      await room.save();

      io.to(inviteCode).emit("room-started", { inviteCode });
      console.log(`🚀 Room session launched and LOCKED: ${inviteCode}`);

      // Generates per-player questions, broadcasts them privately and arms the timer.
      await beginBuildPhase(io, inviteCode);
      callback?.({ success: true });
    } catch (err) {
      console.error("❌ start-room-session error:", err.message);
      if (inviteCode) {
        try {
          await Room.updateOne({ inviteCode }, { $set: { matchState: "waiting", phase: "lobby", roundDeadline: null } });
          io.to(inviteCode).emit("build-phase-failed", { error: err.message });
        } catch (cleanupErr) {
          console.error("❌ start-room-session cleanup error:", cleanupErr.message);
        }
      }
      callback?.({ success: false, error: err.message });
    }
  });
};
