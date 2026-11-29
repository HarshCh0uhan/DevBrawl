import mongoose from "mongoose";
import { nanoid } from "nanoid";

const participantSchema = new mongoose.Schema({
  userId:   { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  username: { type: String, required: true },
  joinedAt: { type: Date, default: Date.now },
  isReady:  { type: Boolean, default: false },
  isConnected: { type: Boolean, default: true },
  totalMatchScore: { type: Number, default: 0 },
  currentRoundScore: { type: Number, default: 0 },
});

const roomSchema = new mongoose.Schema({
  name:            { type: String, required: true, trim: true },
  inviteCode:      { type: String, unique: true, index: true, default: () => nanoid(6).toUpperCase() },
  hostId:          { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  participants:    [participantSchema],

  // Match Settings
  settings: {
    rounds: { type: Number, default: 3 },
    codeTimeSec: { type: Number, default: 180 },
    explainTimeSec: { type: Number, default: 90 },
    // Game mode. Legacy rooms stored free-text topics (e.g. 'Arrays'); those are
    // treated as DSA when scoring.
    topic: { type: String, default: 'dsa' },
    difficulty: { type: String, enum: ['easy', 'medium', 'hard'], default: 'medium' },
    maxPlayers: { type: Number, default: 4 }
  },

  // Game State Machine (Build & Pitch)
  matchState: {
    type: String,
    enum: ["waiting", "build_phase", "pitch_phase", "finished"],
    default: "waiting"
  },
  phase: {
    type: String,
    enum: ["lobby", "dsa_coding", "dsa_explaining", "dsa_judging", "design_coding", "design_explaining", "design_judging", "finished"],
    default: "lobby",
  },
  roundDeadline: { type: Date, default: null },
  submissions: {
    type: [{
      userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      questionId: { type: mongoose.Schema.Types.ObjectId, ref: "Question" },
      submittedAt: Date,
    }],
    default: [],
  },
  code:            { type: String, default: "" },
  isActive:        { type: Boolean, default: true },
  isPublic:        { type: Boolean, default: false },
  isPrivate:       { type: Boolean, default: false },
  password:        { type: String, default: null, select: false },

  // Build phase storage, keyed by userId
  // roundQuestions: { "<userId>": generatedQuestion }
  // roundSubmissions: { "<userId>": { code, canvas } }
  roundQuestions:   { type: mongoose.Schema.Types.Mixed, default: {} },
  roundSubmissions: { type: mongoose.Schema.Types.Mixed, default: {} },
  buildPhaseStartedAt: { type: Date, default: null },

  // Pitch phase state
  currentRound: { type: Number, default: 1 },
  currentTurnIndex:  { type: Number, default: 0 },
  dsaTurnIndex: { type: Number, default: 0 },
  activePlayerId:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },

  // Judging Data (resets for every pitcher)
  // Stores: { "judgeUserId": { "targetUserId": pointsAllocated } }
  currentJudgingScores: { type: mongoose.Schema.Types.Mixed, default: {} },

  lastSummary:       { type: mongoose.Schema.Types.Mixed, default: null },
  pointsAwarded:     { type: Boolean, default: false },

}, { timestamps: true });

export const Room = mongoose.model("Room", roomSchema);
