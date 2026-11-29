import { createRoomInternal, joinRoomInternal } from "../controllers/room.controller.js";
import { Room } from "../models/room.model.js";
import { cancelPendingLeave, hasLiveSocket, removeUserFromRoom } from "../utils/presence.js";
import bcrypt from "bcryptjs";

const ALLOWED_TOPICS = ["dsa", "system-design"];
const ALLOWED_DIFFICULTIES = ["easy", "medium", "hard"];

const toClientRoom = (room) => {
  const obj = typeof room.toJSON === "function" ? room.toJSON() : { ...room };
  delete obj.lastSummary;
  delete obj.password;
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

  // UPDATED: Enforce Ready State and Lock Room
  socket.on("start-room-session", async (payload, callback) => {
    try {
      const inviteCode = payload.inviteCode.toUpperCase();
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

      // Lock the room and start
      room.matchState = "coding";
      room.currentTurnIndex = 0;
      room.currentRound = 1;
      room.activePlayerId = room.participants[0].userId;
      await room.save();

      io.to(inviteCode).emit("room-started", { inviteCode });
      console.log(`🚀 Room session launched and LOCKED: ${inviteCode}`);
    } catch (err) {
      callback?.({ success: false, error: err.message });
    }
  });
};
