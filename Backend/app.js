import './src/config/env.js';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './src/config/env.js';

import userRouter from './src/routes/user.routes.js';
import authRouter from './src/routes/auth.routes.js';
import compilerRouter from './src/routes/compiler.routes.js';
import submissionRouter from './src/routes/submission.routes.js';
import questionRouter from './src/routes/question.routes.js';
import shopRoutes from './src/routes/shop.routes.js';
import roomRouter from './src/routes/room.routes.js';
import errorMiddleware from './src/middlewares/error.middleware.js';

const app = express();

const normalizeOrigin = (value) => {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
};

const allowedOrigins = new Set([
  'http://localhost:5173',
  'https://dev-brawl.vercel.app',
]);

// FRONTEND_URL supports one origin or a comma-separated list of origins.
if (env.frontendUrl && env.frontendUrl !== '*') {
  env.frontendUrl.split(',').forEach((value) => {
    const origin = normalizeOrigin(value.trim());
    if (origin) allowedOrigins.add(origin);
  });
}

const corsOptions = {
  origin(origin, callback) {
    if (!origin) return callback(null, true); // curl, Postman, and server-to-server requests

    const normalizedOrigin = normalizeOrigin(origin);
    if (normalizedOrigin && allowedOrigins.has(normalizedOrigin)) {
      return callback(null, origin); // Echo the exact requesting origin, never "*".
    }

    console.error(`CORS Blocked: ${origin}`);
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};

// cors() handles preflight OPTIONS requests as application middleware.
// Do not add a wildcard app.options route; Express 5 requires named wildcards.
app.use(cors(corsOptions));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.get('/', (req, res) => {
  res.json({ status: 'ok', message: 'Server is running' });
});

app.use('/api/v1/users', userRouter);
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/compiler', compilerRouter);
app.use('/api/v1/submissions', submissionRouter);
app.use('/api/v1/questions', questionRouter);
app.use('/api/v1/shop', shopRoutes);
app.use('/api/v1/rooms', roomRouter);
app.use(errorMiddleware);

export default app;
