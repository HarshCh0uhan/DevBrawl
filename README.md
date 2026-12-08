# DevBrawl ⚔️

> **A competitive multiplayer coding arena with simultaneous coding and sequential judging.**

DevBrawl is a real-time multiplayer game where developers compete in DSA and System Design challenges. Participants code or design simultaneously, then explain sequentially while their peers judge and distribute points.

## 🎮 How it Works
1. **Matchmaking:** Join a public queue (which starts a match when full) or create a room and share its invite code.
2. **Lobby Settings:** The host chooses the topic (DSA or System Design), difficulty, rounds, and code/explain timers. Both the Monaco editor and Excalidraw canvas stay available in every mode.
3. **The Coding Phase:** All participants solve their private challenge in a LeetCode-style three-pane workspace: problem statement, Monaco editor, and a private Excalidraw whiteboard. Editor and canvas stay isolated until submission, and a delayed question request retries once across the build-to-pitch transition.
4. **The Explanation Phase:** The active player's mic unmutes. They explain their logic.
5. **The Judging Phase:** Other players distribute 100 points based on clarity and confidence. System Design rounds award no AI base score.
6. **The Economy:** Win matches to earn **Brawl-Points**, used to buy avatars in the Shop and climb the Global Leaderboard.

## 🏗️ Architecture
- **Frontend:** React, Vite, Zustand, Monaco, Excalidraw, LiveKit.
- **Backend:** Node.js, Express, Socket.io, Mongoose.
- **Code Execution:** OneCompiler via RapidAPI.
- **AI:** Groq / OpenRouter (for match commentary, AlgoBlazer question fallback, and System Design questions).

## Question Source
- DSA questions are selected randomly from the public AlgoBlazer sitemap and fetched from its problem API; the catalog is refreshed at boot and daily.
- AlgoBlazer allows 60 requests per minute. The backend uses a process-local token bucket, and problem details are fetched lazily rather than during catalog refresh.
- AlgoBlazer supplies sample cases only. These cases are visible (`isHidden: false`), so they do not provide hidden anti-cheat coverage. AI question generation is the fallback if AlgoBlazer cannot supply a question.
- Round 1 coding and System Design phase 1 are simultaneous, with a server-authoritative 30-minute deadline; explanations and judging remain sequential per player.
- The editor's Run_Code button accepts optional stdin via an Input box (prefilled with the first visible sample input). Programs that read stdin hang until OneCompiler's 5s kill if no input is supplied.

## 🚀 Running Locally

### 1. Backend
```bash
cd Backend
npm install
cp .env.example .env
# Fill in your MONGODB_URI, RAPIDAPI_KEY, JWT_SECRETS, and LIVEKIT keys.
npm run dev
```

### 2. Frontend
```bash
cd Frontend
npm install
npm run dev
```

## 🛡️ Security
- JWT access tokens (15m) + refresh tokens (7d) with rotation and reuse detection.
- Room routes require an authenticated, participant-bound JWT stored in an httpOnly `roomToken` cookie.
- Active matches are locked to prevent random joins via URL.
- Match settings are host-only and can only be changed while the room is waiting.
