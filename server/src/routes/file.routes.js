import { Router } from "express";
import upload from "../middlewares/upload.middlewares.js";
import {
  deleteFile,
  deleteGuestFile,
  downloadInfo,
  downloadFile,
  generateQR,
  generateShareShortenLink,
  getDownloadCount,
  getFileDetails,
  getUserFiles,
  resolveShareLink,
  searchFiles,
  sendLinkEmail,
  showUserFiles,
  streamGridFSFile,
  updateAllFileExpiry,
  updateFileExpiry,
  updateFilePassword,
  updateFileStatus,
  uploadFiles,
  verifyFilePassword,
  uploadFilesGuest,
  guestDownloadInfo,
  verifyGuestFilePassword,
} from "../controllers/file.controller.js";

const router = Router();

// Upload routes
router.post("/upload", upload.array("files"), uploadFiles);
router.post("/upload-guest", upload.array("files"), uploadFilesGuest);

// GridFS streaming / download routes
router.get("/stream/:gridfsId", streamGridFSFile);
router.get("/download/:fileId", downloadFile);
router.post("/download/:fileId", downloadFile);

// Particular file routes
router.delete("/delete/:fileId", deleteFile);
router.delete("/delete-guest/:fileId", deleteGuestFile);
router.put("/update/:fileId", updateFileStatus);
router.get("/getFileDetails/:fileId", getFileDetails);
router.post("/generateShareShortenLink", generateShareShortenLink);
router.post("/sendLinkEmail", sendLinkEmail);

// Updation & query routes
router.post("/FileExpiry", updateFileExpiry);
router.post("/updateFileExpiry", updateFileExpiry);
router.post("/updateAllFileExpiry", updateAllFileExpiry);
router.post("/updateFilePassword", updateFilePassword);
router.get("/searchFiles", searchFiles);
router.get("/showUserFiles", showUserFiles);

router.get("/generateQR/:fileId", generateQR);
router.get("/getDownloadCount/:fileId", getDownloadCount);

router.get("/f/:shortCode", downloadInfo);
router.get("/g/:shortCode", guestDownloadInfo);

router.get("/resolveShareLink/:code", resolveShareLink);
router.post("/verifyFilePassword", verifyFilePassword);
router.post("/verifyGuestFilePassword", verifyGuestFilePassword);

router.get("/getUserFiles/:userId", getUserFiles);

export default router;
