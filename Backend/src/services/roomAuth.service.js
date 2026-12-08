import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

export const signRoomToken = (userId, inviteCode) => {
  return jwt.sign(
    { userId: userId.toString(), inviteCode },
    env.accessTokenSecret,
    { expiresIn: "7d" }
  );
};
