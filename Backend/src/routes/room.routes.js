import { Router } from "express";
import { verifyRoomAccess, issueRoomToken } from "../controllers/roomAccess.controller.js";
import { userAuth } from "../middlewares/auth.middleware.js";

const router = Router();

router.get("/:inviteCode/verify", userAuth, verifyRoomAccess);
router.post("/issue-token", userAuth, issueRoomToken);

export default router;
