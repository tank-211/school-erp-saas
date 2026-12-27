import express from "express";
import { getAllUsers, inviteUser, updateUserRole,toggleUserStatus, } from "../controllers/userController.js";
import { getCounselors } from "../controllers/userController.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { withoutWorkspace } from "../workspace/runtime.js";
const router = express.Router();

// Staff accounts are school-wide, not branch records. Only a currently active,
// unrestricted school admin can administer them, even while viewing a branch.
const schoolAdminScope = (req, res, next) => {
  if (!req.workspaceAccess?.canManage || req.user?.role !== "admin") {
    return res.status(403).json({ success: false, message: "Only a school administrator with All Branches access can manage users." });
  }
  return withoutWorkspace(next);
};

router.get("/", authMiddleware, getAllUsers);
router.post("/invite", authMiddleware, schoolAdminScope, inviteUser);
router.put("/:id/role",authMiddleware, schoolAdminScope, updateUserRole);
router.put("/:id/status",authMiddleware, schoolAdminScope, toggleUserStatus);
router.get(
  "/counselors",
  authMiddleware,
  getCounselors
);

export default router;

