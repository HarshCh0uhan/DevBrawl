import { generateQuestion } from "../services/aiQuestionGenerator.js";
import { Question } from "../models/question.model.js";
import { Room } from "../models/room.model.js";

const sanitizeQuestion = (question) => ({
  _id: question._id,
  roomId: question.roomId,
  roundNumber: question.roundNumber,
  topic: question.topic,
  difficulty: question.difficulty,
  title: question.title,
  prompt: question.prompt,
  constraints: question.constraints,
  timeLimitMs: question.timeLimitMs,
  sampleTestCases: question.testCases
    .filter((tc) => !tc.isHidden)
    .map((tc) => ({ input: tc.input, expectedOutput: tc.expectedOutput })),
});

const generateAndBroadcastQuestion = async (io, roomId, roundNumber, topic, difficulty) => {
  try {
    const generated = await generateQuestion(topic, difficulty || "medium");
    await Question.deleteOne({ roomId, roundNumber });
    const question = await Question.create({ roomId, roundNumber, ...generated });
    io.to(roomId).emit("round-question-ready", sanitizeQuestion(question));
    console.log(`✅ Question generated for room ${roomId} round ${roundNumber}: "${question.title}"`);
  } catch (err) {
    console.error(`❌ Question generation failed for room ${roomId}:`, err.message);
    io.to(roomId).emit("round-question-failed", {
      roomId,
      roundNumber,
      error: "Failed to generate question. Host can try regenerating.",
    });
  }
};

export const registerQuestionHandlers = (io, socket) => {

  socket.on("start-round", async (payload) => {
    const { inviteCode, roundNumber } = payload || {};
    if (!inviteCode) {
      socket.emit("round-question-failed", { error: "inviteCode is required" });
      return;
    }

    const roomId = inviteCode.toUpperCase();
    const room = await Room.findOne({ inviteCode: roomId });
    if (!room) {
      socket.emit("round-question-failed", { error: "Room not found" });
      return;
    }
    if (room.hostId.toString() !== socket.user._id.toString()) {
      socket.emit("round-question-failed", { error: "Only the host can start a round" });
      return;
    }

    // The lobby settings are the single source of truth for topic and difficulty.
    // Client-supplied values are ignored so the generated prompt can never drift
    // away from the configuration everyone agreed to in the lobby.
    const round = Number(roundNumber) || room.currentRound || 1;
    const topic = String(room.settings?.topic || "dsa").toLowerCase() === "system-design"
      ? "system-design"
      : "dsa";
    const difficulty = ["easy", "medium", "hard"].includes(room.settings?.difficulty)
      ? room.settings.difficulty
      : "medium";

    io.to(roomId).emit("round-question-generating", { roomId, roundNumber: round, topic, difficulty });
    await generateAndBroadcastQuestion(io, roomId, round, topic, difficulty);
  });

  // Removed regenerate-round-question handler completely.
};
