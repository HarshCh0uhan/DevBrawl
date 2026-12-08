import jwt from "jsonwebtoken";
import { Room } from "../models/room.model.js";
import { signRoomToken } from "../services/roomAuth.service.js";
import { roomCookieOptions } from "../config/cookie.js";
import { ApiResponse } from "../utils/apiResponse.js";
import { ApiError } from "../utils/apiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { env } from "../config/env.js";

export const verifyRoomAccess = asyncHandler(async (req, res) => {
  const inviteCode = req.params.inviteCode?.toUpperCase();
  const token = req.cookies?.roomToken;
  if (!token) throw new ApiError(401, "No room token found.");

  let decoded;
  try {
    decoded = jwt.verify(token, env.accessTokenSecret);
  } catch {
    throw new ApiError(403, "Invalid token.");
  }

  if (
    decoded.inviteCode !== inviteCode ||
    decoded.userId !== req.user._id.toString()
  ) {
    throw new ApiError(403, "Invalid token.");
  }

  const room = await Room.findOne({ inviteCode, isActive: true });
  if (!room) throw new ApiError(404, "Room not found");
  if (!room.participants.some((participant) => participant.userId.toString() === decoded.userId)) {
    throw new ApiError(403, "You are not a participant in this room.");
  }

  res.status(200).json(new ApiResponse(200, { inviteCode: room.inviteCode }, "Access granted"));
});

export const issueRoomToken = asyncHandler(async (req, res) => {
  const inviteCode = req.body?.inviteCode?.trim().toUpperCase();
  if (!inviteCode) throw new ApiError(400, "inviteCode is required");

  const room = await Room.findOne({ inviteCode, isActive: true });
  if (!room) throw new ApiError(404, "Room not found");
  if (!room.participants.some((participant) => participant.userId.toString() === req.user._id.toString())) {
    throw new ApiError(403, "You are not a participant in this room.");
  }

  const token = signRoomToken(req.user._id, room.inviteCode);
  res.cookie("roomToken", token, roomCookieOptions);
  res.status(200).json(new ApiResponse(200, { success: true }, "Token issued"));
});
