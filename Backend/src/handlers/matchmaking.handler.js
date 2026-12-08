import { Room } from "../models/room.model.js";
import { joinRoomInternal } from "../controllers/room.controller.js";
import { beginBuildPhase } from "./game.handler.js";

export const registerMatchmakingHandlers = (io, socket) => {
  socket.on("join-public-queue", async (_payload, callback) => {
    let inviteCode;
    try {
      let room = await Room.findOne({
        isPublic: true,
        matchState: "waiting",
        $expr: { $lt: [{ $size: "$participants" }, "$settings.maxPlayers"] },
      });

      if (!room) {
        const { nanoid } = await import("nanoid");
        room = await Room.create({
          name: `${socket.user.username}'s Public Match`,
          inviteCode: nanoid(6).toUpperCase(),
          hostId: socket.user._id,
          isPublic: true,
          participants: [{
            userId: socket.user._id,
            username: socket.user.username,
            isReady: true,
          }],
          settings: {
            maxPlayers: 4,
            rounds: 3,
            topic: "dsa",
            difficulty: "medium",
            codeTimeSec: 1800,
            explainTimeSec: 90,
          },
        });
      } else {
        room = await joinRoomInternal({ inviteCode: room.inviteCode }, socket.user);
      }

      inviteCode = room.inviteCode;
      room = await Room.findOne({ inviteCode });
      if (!room) throw new Error("Public match disappeared before joining");

      await socket.join(inviteCode);
      socket.currentRoom = inviteCode;

      io.to(inviteCode).emit("user-joined", {
        userId: socket.user._id,
        username: socket.user.username,
        systemMessage: `${socket.user.username} has joined the public match.`,
        participants: room.participants,
      });

      // Claim the full waiting room once so concurrent queue joins cannot start
      // duplicate Build Phase timers.
      const claimedRoom = await Room.findOneAndUpdate(
        {
          inviteCode,
          isPublic: true,
          matchState: "waiting",
          $expr: { $gte: [{ $size: "$participants" }, "$settings.maxPlayers"] },
        },
        { $set: { matchState: "build_phase" } },
        { new: true }
      );

      if (claimedRoom) {
        claimedRoom.participants.forEach((participant) => {
          participant.isReady = true;
        });
        await claimedRoom.save();
        io.to(inviteCode).emit("room-started", { inviteCode });

        try {
          // Invoke the server-side phase function directly; emitting the
          // client-to-server start-build-phase event would not invoke its listener.
          await beginBuildPhase(io, inviteCode);
          console.log(`🚀 PUBLIC MATCH AUTO-STARTED: ${inviteCode}`);
        } catch (error) {
          await Room.updateOne(
            { inviteCode, matchState: "build_phase" },
            { $set: { matchState: "waiting", phase: "lobby", roundDeadline: null } }
          );
          io.to(inviteCode).emit("build-phase-failed", { error: error.message });
          throw error;
        }
      }

      room = await Room.findOne({ inviteCode });
      callback?.({ success: true, room });
    } catch (err) {
      console.error("❌ Matchmaking error:", err.message);
      callback?.({ success: false, error: err.message });
    }
  });
};
