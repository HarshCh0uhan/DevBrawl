import { Room } from "../models/room.model.js";
import { Question } from "../models/question.model.js";
import { Submission } from "../models/submission.model.js";
import { generateQuestion } from "../services/aiQuestionGenerator.js";
import { compileAndBroadcastLeaderboard } from "../services/leaderBoard.service.js";
import { executeAgainstTestCases } from "../utils/oneCompilerExecutor.js";

// Tracks active build phase timers: Map<inviteCode, NodeJS.Timeout>
const activeBuildTimers = new Map();

const clearBuildTimer = (inviteCode) => {
  if (activeBuildTimers.has(inviteCode)) {
    clearTimeout(activeBuildTimers.get(inviteCode));
    activeBuildTimers.delete(inviteCode);
  }
};

const buildPitchPayload = (room) => {
  const turnIndex = room.phase?.startsWith("dsa_")
    ? Number(room.dsaTurnIndex) || 0
    : room.currentTurnIndex;
  const activePlayer = room.participants[turnIndex];
  if (!activePlayer) return null;

  const userId = activePlayer.userId.toString();
  return {
    activePlayerId: userId,
    activeUsername: activePlayer.username,
    hostId: room.hostId.toString(),
    question: room.roundQuestions?.[userId] || null,
    submission: room.roundSubmissions?.[userId] || { code: "", canvas: "[]" },
    explainTimeSec: Math.max(30, Number(room.settings?.explainTimeSec) || 90),
    currentRound: room.currentRound,
    currentTurnIndex: turnIndex,
    totalPlayers: room.participants.length,
  };
};

const broadcastPitchPhase = (io, room) => {
  const payload = buildPitchPayload(room);
  if (payload) io.to(room.inviteCode).emit("pitch-phase-started", payload);
};

const startPitchPhase = async (io, room) => {
  room.matchState = "pitch_phase";
  room.phase = String(room.settings?.topic || "").toLowerCase() === "system-design"
    ? "design_explaining"
    : "dsa_explaining";
  room.roundDeadline = null;
  room.currentTurnIndex = 0;
  room.dsaTurnIndex = 0;
  room.activePlayerId = room.participants[0]?.userId || null;
  room.currentJudgingScores = {};
  room.markModified("currentJudgingScores");
  await room.save();
  broadcastPitchPhase(io, room);
};

// Helper: Force end build phase (timer expired)
const forceEndBuildPhase = async (io, inviteCode) => {
  try {
    const room = await Room.findOne({ inviteCode });
    if (!room || room.matchState !== "build_phase") return;

    const submittedIds = new Set(
      room.submissions.filter((entry) => entry.submittedAt).map((entry) => entry.userId.toString())
    );
    const missingUserIds = room.participants
      .map((participant) => participant.userId.toString())
      .filter((userId) => !submittedIds.has(userId));
    if (room.phase === "dsa_coding") {
      io.to(inviteCode).emit("dsa-timer-expired", { missingUserIds });
    }

    // For anyone who did not submit, save a blank payload.
    room.participants.forEach((p) => {
      const uid = p.userId.toString();
      if (!room.roundSubmissions[uid]) {
        room.roundSubmissions[uid] = { code: "// Time expired", canvas: "[]" };
      }
    });
    room.markModified("roundSubmissions");
    await room.save();

    if (room.phase === "dsa_coding") {
      io.to(inviteCode).emit("dsa-phase-complete", { missingUserIds, timedOut: true });
    }
    await startPitchPhase(io, room);
  } catch (err) {
    console.error("❌ forceEndBuildPhase error:", err.message);
  }
};

// Generates one question per player, stores them privately and starts the timer.
// Exported so the lobby launch handler can start the first build phase too.
export const beginBuildPhase = async (io, inviteCode) => {
  const room = await Room.findOne({ inviteCode });
  if (!room) throw new Error("Room not found");
  if (!["waiting", "build_phase", "pitch_phase"].includes(room.matchState)) {
    throw new Error("Cannot start build phase right now");
  }
  if (!room.participants?.length) throw new Error("Room has no players");

  const topic = String(room.settings?.topic || "dsa").toLowerCase() === "system-design"
    ? "system-design"
    : "dsa";
  const difficulty = ["easy", "medium", "hard"].includes(room.settings?.difficulty)
    ? room.settings.difficulty
    : "medium";
  const durationSec = 30 * 60;

  room.matchState = "build_phase";
  room.phase = topic === "system-design" ? "design_coding" : "dsa_coding";
  room.roundDeadline = null;
  room.submissions = [];
  room.roundQuestions = {};
  room.roundSubmissions = {};
  room.currentJudgingScores = {};
  room.currentTurnIndex = 0;
  room.activePlayerId = null;
  room.participants.forEach((p) => { p.isReady = false; });

  room.markModified("roundQuestions");
  room.markModified("roundSubmissions");
  room.markModified("currentJudgingScores");

  // Generate a unique question per player (sequentially to stay inside provider limits).
  const usedSlugs = new Set();
  for (const p of room.participants) {
    try {
      // Reuse persisted assignments on retried starts/partial failures; never
      // regenerate a question already attached to this player and round.
      const questionRoomId = `${room.inviteCode}:${p.userId.toString()}`;
      const existingQuestion = await Question.findOne({
        roomId: questionRoomId,
        roundNumber: room.currentRound,
      });
      if (existingQuestion) {
        if (existingQuestion.source?.slug) usedSlugs.add(existingQuestion.source.slug);
        room.roundQuestions[p.userId.toString()] = existingQuestion.toObject();
        room.submissions.push({ userId: p.userId, questionId: existingQuestion._id });
        continue;
      }

      let generated;
      try {
        generated = await generateQuestion(topic, difficulty, { excludeSlugs: [...usedSlugs] });
      } catch (err) {
        if (err.code !== "NO_UNEXCLUDED_PROBLEMS" || usedSlugs.size === 0) throw err;
        console.warn("[algoblazer] fewer active slugs than players; reusing a problem");
        generated = await generateQuestion(topic, difficulty);
      }
      if (generated.source?.slug) usedSlugs.add(generated.source.slug);

      // The unique room/round index is intentionally preserved. A player-scoped
      // roomId allows separate persisted questions for a shared room round.
      const questionDoc = await Question.findOneAndUpdate(
        { roomId: questionRoomId, roundNumber: room.currentRound },
        { roomId: questionRoomId, roundNumber: room.currentRound, ...generated },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      room.roundQuestions[p.userId.toString()] = questionDoc.toObject();
      room.submissions.push({ userId: p.userId, questionId: questionDoc._id });
    } catch (err) {
      console.error(`Failed to generate question for ${p.username}:`, err.message);
      throw err;
    }
  }

  // Round 1 (and System Design phase 1) is simultaneous; the server owns its
  // fixed 30-minute deadline, independent of client clocks.
  room.buildPhaseStartedAt = new Date();
  room.roundDeadline = new Date(Date.now() + durationSec * 1000);
  room.markModified("roundQuestions");
  await room.save();

  // Announce only the phase transition to the room. Each client requests its
  // own question separately so no player's prompt is broadcast to competitors.
  io.to(inviteCode).emit("build-phase-started", {
    durationSec,
    currentRound: room.currentRound,
  });
  io.to(inviteCode).emit("dsa-round-started", {
    perPlayer: room.submissions.map(({ userId, questionId }) => ({
      userId: userId.toString(),
      questionId: questionId.toString(),
      deadline: room.roundDeadline,
    })),
  });

  // Start the backend timer fallback.
  clearBuildTimer(inviteCode);
  const timer = setTimeout(async () => {
    console.log(`⏰ Timer expired for room ${inviteCode}. Forcing phase end.`);
    activeBuildTimers.delete(inviteCode);
    await forceEndBuildPhase(io, inviteCode);
  }, durationSec * 1000);

  activeBuildTimers.set(inviteCode, timer);
  return room;
};

export const registerGameHandlers = (io, socket) => {

  // Return only the authenticated participant's question and current timer.
  // Accepts build_phase and pitch_phase so a delayed request cannot race the
  // build -> pitch transition and crash the client with a stale "not active" reply.
  socket.on("request-my-question", async (payload, callback) => {
    try {
      const inviteCode = payload?.inviteCode?.toUpperCase();
      if (!inviteCode) return callback?.({ success: false, error: "inviteCode is required" });

      const room = await Room.findOne({ inviteCode });
      if (!room || !["build_phase", "pitch_phase"].includes(room.matchState)) {
        return callback?.({ success: false, error: "Not in build or pitch phase" });
      }

      const userId = socket.user._id.toString();
      if (!room.participants.some((p) => p.userId.toString() === userId)) {
        return callback?.({ success: false, error: "Player not in room" });
      }

      const question = room.roundQuestions?.[userId];
      if (!question) return callback?.({ success: false, error: "Question not ready yet" });

      const durationSec = 30 * 60;
      const elapsedSec = room.buildPhaseStartedAt
        ? Math.floor((Date.now() - new Date(room.buildPhaseStartedAt).getTime()) / 1000)
        : 0;

      callback?.({
        success: true,
        question,
        durationSec: Math.max(0, durationSec - elapsedSec),
        hasSubmitted: Boolean(room.roundSubmissions?.[userId]),
        currentRound: room.currentRound,
      });
    } catch (err) {
      callback?.({ success: false, error: err.message });
    }
  });

  // 1. START BUILD PHASE
  socket.on("start-build-phase", async (payload, callback) => {
    try {
      const { inviteCode } = payload || {};
      if (!inviteCode) return callback?.({ success: false, error: "inviteCode is required" });

      const room = await Room.findOne({ inviteCode: inviteCode.toUpperCase() });
      if (!room) return callback?.({ success: false, error: "Room not found" });
      if (room.hostId.toString() !== socket.user._id.toString()) {
        return callback?.({ success: false, error: "Only the host can start the build phase" });
      }
      if (!["waiting", "pitch_phase"].includes(room.matchState)) {
        return callback?.({ success: false, error: "Cannot start build phase right now" });
      }

      await beginBuildPhase(io, room.inviteCode);
      callback?.({ success: true });
    } catch (err) {
      callback?.({ success: false, error: err.message });
    }
  });

  // 2. SUBMIT BUILD
  socket.on("submit-build", async (payload, callback) => {
    try {
      const { inviteCode, code, canvas, languageId } = payload || {};
      const room = await Room.findOne({ inviteCode });
      if (!room || room.matchState !== "build_phase") {
        return callback?.({ success: false, error: "Build phase is not active" });
      }

      const userId = socket.user._id.toString();
      const participant = room.participants.find((p) => p.userId.toString() === userId);
      if (!participant) return callback?.({ success: false, error: "Player not in room" });

      // Idempotent: auto-submit can race the manual submit, and only the first
      // payload should count.
      if (room.roundSubmissions?.[userId]) {
        return callback?.({ success: true, alreadySubmitted: true });
      }

      const question = room.roundQuestions?.[userId];
      let aiScore = 0;
      let testResults = [];
      const isDsa = String(room.settings?.topic || "").toLowerCase() === "dsa";

      if (isDsa && Array.isArray(question?.testCases) && question.testCases.length > 0 && code) {
        try {
          const results = await executeAgainstTestCases(
            code,
            Number(languageId) || 63,
            question.testCases
          );
          testResults = results.map((result, index) => ({
            ...result,
            passed: result.code === 0
              && String(result.stdout || "").trim()
                === String(question.testCases[index]?.expectedOutput || "").trim(),
          }));
          const passedCount = testResults.filter((result) => result.passed).length;
          aiScore = Math.round((passedCount / question.testCases.length) * 100);
        } catch (err) {
          console.error("Failed to run tests during build:", err);
        }
      }

      room.roundSubmissions[userId] = {
        code: typeof code === "string" ? code : "",
        canvas: typeof canvas === "string" ? canvas : "[]",
        languageId: Number(languageId) || 63,
        aiScore,
        testResults,
      };
      room.markModified("roundSubmissions");
      participant.isReady = true;
      const assignment = room.submissions.find((entry) => entry.userId.toString() === userId);
      if (assignment && !assignment.submittedAt) assignment.submittedAt = new Date();
      await room.save();

      const submittedCount = room.submissions.filter((entry) => entry.submittedAt).length;
      if (room.phase === "dsa_coding") {
        io.to(room.inviteCode).emit("dsa-player-submitted", {
          userId,
          submittedCount,
          total: room.participants.length,
        });
      }
      io.to(room.inviteCode).emit("player-submitted-build", {
        userId,
        username: socket.user.username,
      });

      const allSubmitted = room.participants.every((p) => p.isReady);
      if (allSubmitted) {
        clearBuildTimer(room.inviteCode);
        if (room.phase === "dsa_coding") {
          io.to(room.inviteCode).emit("dsa-phase-complete", { missingUserIds: [], timedOut: false });
        }
        await startPitchPhase(io, room);
      }

      callback?.({ success: true });
    } catch (err) {
      callback?.({ success: false, error: err.message });
    }
  });

  socket.on("start-dsa-round", async (payload, callback) => {
    try {
      const inviteCode = payload?.inviteCode?.toUpperCase();
      if (!inviteCode) return callback?.({ success: false, error: "inviteCode is required" });
      const room = await Room.findOne({ inviteCode });
      if (!room) return callback?.({ success: false, error: "Room not found" });
      if (room.hostId.toString() !== socket.user._id.toString()) {
        return callback?.({ success: false, error: "Only the host can start the DSA round" });
      }
      if (!["waiting", "pitch_phase"].includes(room.matchState)) {
        return callback?.({ success: false, error: "Cannot start the DSA round right now" });
      }
      if (room.matchState === "waiting" && !room.participants.every((player) => player.isReady)) {
        return callback?.({ success: false, error: "Not all players are ready" });
      }

      // Lock the roster before any upstream problem fetches begin.
      room.matchState = "build_phase";
      await room.save();
      await beginBuildPhase(io, inviteCode);
      callback?.({ success: true });
    } catch (err) {
      callback?.({ success: false, error: err.message });
    }
  });

  // Called after the authenticated submitSolution HTTP endpoint has accepted
  // the player's code. This event only records completion and advances phases.
  socket.on("dsa-submit", async (payload, callback) => {
    try {
      const inviteCode = payload?.inviteCode?.toUpperCase();
      const room = await Room.findOne({ inviteCode });
      if (!room || room.phase !== "dsa_coding") {
        return callback?.({ success: false, error: "DSA coding phase is not active" });
      }
      const userId = socket.user._id.toString();
      const assignment = room.submissions.find((entry) => entry.userId.toString() === userId);
      if (!assignment || assignment.questionId.toString() !== String(payload?.questionId || "")) {
        return callback?.({ success: false, error: "Question assignment does not match player" });
      }
      const savedSubmission = await Submission.findOne({
        roomId: inviteCode,
        questionId: assignment.questionId,
        userId: socket.user._id,
      });
      if (!savedSubmission) {
        return callback?.({ success: false, error: "Submit code through the submission endpoint first" });
      }
      if (assignment.submittedAt) return callback?.({ success: true, alreadySubmitted: true });

      assignment.submittedAt = new Date();
      room.roundSubmissions[userId] = {
        code: savedSubmission.sourceCode,
        canvas: "[]",
        languageId: savedSubmission.languageId,
        aiScore: savedSubmission.correctnessScore,
        testResults: savedSubmission.testResults,
      };
      const participant = room.participants.find((entry) => entry.userId.toString() === userId);
      if (participant) participant.isReady = true;
      room.markModified("roundSubmissions");
      await room.save();
      const submittedCount = room.submissions.filter((entry) => entry.submittedAt).length;
      io.to(inviteCode).emit("dsa-player-submitted", { userId, submittedCount, total: room.participants.length });
      if (submittedCount === room.participants.length) {
        clearBuildTimer(inviteCode);
        io.to(inviteCode).emit("dsa-phase-complete", { missingUserIds: [], timedOut: false });
        await startPitchPhase(io, room);
      }
      callback?.({ success: true });
    } catch (err) {
      callback?.({ success: false, error: err.message });
    }
  });

  socket.on("submit-code-turn", async (payload, callback) => {
    const inviteCode = payload?.inviteCode?.toUpperCase();
    const room = inviteCode ? await Room.findOne({ inviteCode }) : null;
    if (room?.phase?.startsWith("dsa_")) {
      return callback?.({
        success: false,
        error: "Turn-based submit is disabled during simultaneous phases",
      });
    }
  });

  // 3. NEXT PITCH
  socket.on("next-pitch", async (payload, callback) => {
    try {
      const { inviteCode } = payload || {};
      const room = await Room.findOne({ inviteCode });
      if (!room || room.matchState !== "pitch_phase") {
        return callback?.({ success: false, error: "Pitch phase is not active" });
      }
      if (room.hostId.toString() !== socket.user._id.toString()) {
        return callback?.({ success: false, error: "Only host can advance" });
      }

      const isDsaPresentation = room.phase?.startsWith("dsa_");
      const isSequentialPresentation = isDsaPresentation || room.phase?.startsWith("design_");
      const activeTurnIndex = isDsaPresentation
        ? Number(room.dsaTurnIndex) || 0
        : room.currentTurnIndex;
      const nextIndex = activeTurnIndex + 1;
      if (nextIndex >= room.participants.length) {
        room.currentRound += 1;

        if (room.currentRound > (Number(room.settings?.rounds) || 3)) {
          room.matchState = "finished";
          room.phase = "finished";
          room.activePlayerId = null;
          room.currentTurnIndex = 0;
          room.dsaTurnIndex = 0;
          room.currentJudgingScores = {};
          room.markModified("currentJudgingScores");
          clearBuildTimer(room.inviteCode);
          await room.save();
          await compileAndBroadcastLeaderboard(io, room.inviteCode);
        } else {
          room.matchState = "waiting";
          room.phase = "lobby";
          room.currentTurnIndex = 0;
          room.dsaTurnIndex = 0;
          room.activePlayerId = null;
          room.currentJudgingScores = {};
          room.markModified("currentJudgingScores");
          room.participants.forEach((p) => {
            p.isReady = p.userId.toString() === room.hostId.toString();
          });
          await room.save();
          io.to(room.inviteCode).emit("round-ended", {
            currentRound: room.currentRound,
            participants: room.participants,
          });
        }
      } else {
        if (isDsaPresentation) {
          room.dsaTurnIndex = nextIndex;
          room.phase = "dsa_explaining";
        } else {
          room.currentTurnIndex = nextIndex;
          if (isSequentialPresentation) room.phase = "design_explaining";
        }
        room.activePlayerId = room.participants[nextIndex].userId;
        room.currentJudgingScores = {};
        room.markModified("currentJudgingScores");
        await room.save();
        broadcastPitchPhase(io, room);
      }

      callback?.({ success: true });
    } catch (err) {
      callback?.({ success: false, error: err.message });
    }
  });

  // 4. SUBMIT JUDGING SCORES
  socket.on("submit-judging-scores", async (payload, callback) => {
    try {
      const { inviteCode, scores } = payload || {};
      const room = await Room.findOne({ inviteCode });
      if (!room || room.matchState !== "pitch_phase") {
        return callback?.({ success: false, error: "Pitch phase is not active" });
      }
      if (!room.activePlayerId) return callback?.({ success: false, error: "No active player" });

      const judgeId = socket.user._id.toString();
      const activePlayerId = room.activePlayerId.toString();
      if (judgeId === activePlayerId) {
        return callback?.({ success: false, error: "Cannot judge yourself" });
      }
      if (!scores || typeof scores !== "object" || Array.isArray(scores)) {
        return callback?.({ success: false, error: "Invalid scores payload" });
      }

      const totalPoints = Object.values(scores).reduce((sum, value) => sum + Number(value || 0), 0);
      if (totalPoints !== 100) {
        return callback?.({ success: false, error: "You must distribute exactly 100 points" });
      }

      const currentScores = room.currentJudgingScores || {};
      if (currentScores[judgeId]) {
        return callback?.({ success: false, error: "You already submitted scores" });
      }

      currentScores[judgeId] = scores;
      if (room.phase?.startsWith("dsa_")) room.phase = "dsa_judging";
      else if (room.phase?.startsWith("design_")) room.phase = "design_judging";
      room.currentJudgingScores = currentScores;
      room.markModified("currentJudgingScores");
      await room.save();

      const eligibleJudges = room.participants.filter(
        (p) => p.userId.toString() !== activePlayerId
      );
      const submittedJudges = Object.keys(currentScores).filter((id) => id !== activePlayerId);

      io.to(room.inviteCode).emit("judge-submitted", {
        submittedCount: submittedJudges.length,
        totalJudges: eligibleJudges.length,
      });

      if (submittedJudges.length >= eligibleJudges.length) {
        const activePlayer = room.participants.find(
          (p) => p.userId.toString() === activePlayerId
        );

        let totalPeerPoints = 0;
        let judgeCount = 0;
        Object.values(currentScores).forEach((judgeScores) => {
          const points = Number(judgeScores[activePlayerId] || 0);
          if (points > 0) {
            totalPeerPoints += points;
            judgeCount += 1;
          }
        });

        const avgPeerScore = judgeCount > 0 ? totalPeerPoints / judgeCount : 0;
        const activeSubmission = room.roundSubmissions?.[activePlayerId];
        const aiScore = Number(activeSubmission?.aiScore) || 0;
        const finalScore = aiScore + avgPeerScore;

        if (activePlayer) {
          activePlayer.currentRoundScore = finalScore;
          activePlayer.totalMatchScore += finalScore;
        }

        room.currentJudgingScores = {};
        room.markModified("currentJudgingScores");
        await room.save();

        io.to(room.inviteCode).emit("pitch-results", {
          activePlayerId,
          aiScore,
          peerScore: avgPeerScore,
          totalMatchScore: activePlayer?.totalMatchScore || 0,
        });
      }

      callback?.({ success: true });
    } catch (err) {
      callback?.({ success: false, error: err.message });
    }
  });

  // 5. STATE RECOVERY (late joiners / refreshes)
  socket.on("request-build-state", async (payload, callback) => {
    try {
      const { inviteCode } = payload || {};
      const room = await Room.findOne({ inviteCode });
      if (!room) return callback?.({ success: false, error: "Room not found" });

      if (room.matchState === "build_phase") {
        const userId = socket.user._id.toString();
        const durationSec = 30 * 60;
        let remaining = durationSec;

        if (room.buildPhaseStartedAt) {
          const elapsed = (Date.now() - new Date(room.buildPhaseStartedAt).getTime()) / 1000;
          remaining = Math.max(0, Math.round(durationSec - elapsed));
        }

        return callback?.({
          success: true,
          matchState: "build_phase",
          question: room.roundQuestions?.[userId] || null,
          durationSec: remaining,
          hasSubmitted: Boolean(room.roundSubmissions?.[userId]),
          currentRound: room.currentRound,
        });
      }

      if (room.matchState === "pitch_phase") {
        return callback?.({
          success: true,
          matchState: "pitch_phase",
          pitch: buildPitchPayload(room),
          currentRound: room.currentRound,
        });
      }

      return callback?.({
        success: true,
        matchState: room.matchState,
        currentRound: room.currentRound,
      });
    } catch (err) {
      callback?.({ success: false, error: err.message });
    }
  });
};
