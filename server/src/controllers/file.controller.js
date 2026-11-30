import { File } from "../models/file.models.js";
import { GuestFile } from "../models/guestFile.models.js";
import { User } from "../models/user.models.js";
import {
  uploadBufferToGridFS,
  getGridFSFileById,
  openGridFSDownloadStream,
  deleteFromGridFS,
} from "../config/gridfs.js";
import bcrypt from "bcryptjs";
import nodemailer from "nodemailer";
import shortid from "shortid";
import QRCode from "qrcode";
import path from "path";

const DEFAULT_EXPIRY_MS = 10 * 24 * 3600000;

const getBaseUrl = (req) => {
  return (process.env.BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
};

const buildGridFSUrls = (req, gridfsId) => {
  const baseUrl = getBaseUrl(req);
  const idStr = gridfsId.toString();
  return {
    previewUrl: `${baseUrl}/api/files/stream/${idStr}`,
    downloadUrl: `${baseUrl}/api/files/stream/${idStr}?download=true`,
  };
};

const computeExpiryDate = (hasExpiry, expiresAt) => {
  if (hasExpiry === "true" || hasExpiry === true) {
    const hours = Number(expiresAt);
    if (!Number.isNaN(hours) && hours > 0) {
      return new Date(Date.now() + hours * 3600000);
    }
  }
  return new Date(Date.now() + DEFAULT_EXPIRY_MS);
};

const validateFileAvailability = async (file) => {
  if (!file) {
    return { statusCode: 404, error: "File not found" };
  }
  if (file.status !== "active") {
    return { statusCode: 403, error: "This file is not available for download" };
  }
  if (file.expiresAt && new Date(file.expiresAt) < new Date()) {
    file.status = "expired";
    await file.save();
    return { statusCode: 410, error: "This file has expired" };
  }
  return null;
};

const saveUploadedFileToGridFS = async ({
  file,
  req,
  isPassword,
  password,
  hasExpiry,
  expiresAt,
  shortPrefix,
  createdBy,
  isGuest,
}) => {
  const originalName = file.originalname;
  const extension = path.extname(originalName);
  const uniqueSuffix = shortid.generate();
  const finalFileName = `${originalName.replace(/\s+/g, "_")}_${uniqueSuffix}${extension}`;

  const gridfsResult = await uploadBufferToGridFS({
    buffer: file.buffer,
    filename: finalFileName,
    contentType: file.mimetype,
    metadata: {
      originalName,
      uploadedBy: createdBy,
      isGuest,
    },
  });

  const { previewUrl } = buildGridFSUrls(req, gridfsResult.id);
  const shortCode = shortid.generate();

  const fileObj = {
    gridfsId: gridfsResult.id,
    path: previewUrl,
    name: finalFileName,
    type: file.mimetype,
    size: file.size,
    hasExpiry: hasExpiry === "true" || hasExpiry === true,
    expiresAt: computeExpiryDate(hasExpiry, expiresAt),
    status: "active",
    shortUrl: `${shortPrefix}/${shortCode}`,
    createdBy,
  };

  if ((isPassword === "true" || isPassword === true) && password) {
    fileObj.password = await bcrypt.hash(password, 10);
    fileObj.isPasswordProtected = true;
  }

  return fileObj;
};

const uploadFiles = async (req, res) => {
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ error: "No files uploaded" });
  }

  const { isPassword, password, hasExpiry, expiresAt, userId } = req.body;

  try {
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ error: "User not found" });

    const savedFiles = [];

    for (const file of req.files) {
      const fileObj = await saveUploadedFileToGridFS({
        file,
        req,
        isPassword,
        password,
        hasExpiry,
        expiresAt,
        shortPrefix: "/f",
        createdBy: userId,
        isGuest: false,
      });

      const savedFile = await new File(fileObj).save();
      savedFiles.push(savedFile);

      user.totalUploads += 1;
      if (file.mimetype.startsWith("image/")) user.imageCount += 1;
      else if (file.mimetype.startsWith("video/")) user.videoCount += 1;
      else if (file.mimetype.startsWith("application/")) user.documentCount += 1;
    }

    await user.save();

    return res.status(201).json({
      message: "Files uploaded successfully",
      fileIds: savedFiles.map((f) => f._id),
      files: savedFiles,
    });
  } catch (error) {
    console.error("Upload error:", error);
    return res.status(500).json({ message: "File upload failed" });
  }
};

const uploadFilesGuest = async (req, res) => {
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ error: "No files uploaded" });
  }

  const { isPassword, password, hasExpiry, expiresAt } = req.body;

  try {
    const savedFiles = [];

    for (const file of req.files) {
      const username = shortid.generate();
      const fileObj = await saveUploadedFileToGridFS({
        file,
        req,
        isPassword,
        password,
        hasExpiry,
        expiresAt,
        shortPrefix: "/g",
        createdBy: `guest_${username}`,
        isGuest: true,
      });

      const savedFile = await new GuestFile(fileObj).save();
      savedFiles.push(savedFile);
    }

    return res.status(201).json({
      message: "Files uploaded successfully",
      files: savedFiles.map((f) => ({
        id: f._id,
        _id: f._id,
        gridfsId: f.gridfsId,
        name: f.name,
        size: f.size,
        type: f.type,
        path: f.path,
        isPasswordProtected: f.isPasswordProtected,
        expiresAt: f.expiresAt,
        downloadedContent: f.downloadedContent,
        status: f.status,
        shortUrl: f.shortUrl,
        createdAt: f.createdAt,
        updatedAt: f.updatedAt,
      })),
    });
  } catch (error) {
    console.error("Upload error:", error);
    return res.status(500).json({ message: "File upload failed" });
  }
};

/**
 * Streams a stored file directly from MongoDB GridFS (supports inline preview, attachment download, and HTTP Range requests).
 */
const streamGridFSFile = async (req, res) => {
  const { gridfsId } = req.params;
  const isDownload = req.query.download === "true" || req.query.download === "1";

  try {
    const gridfsFile = await getGridFSFileById(gridfsId);
    if (!gridfsFile) {
      return res.status(404).json({ error: "File not found in GridFS" });
    }

    const fileDoc =
      (await File.findOne({ gridfsId: gridfsFile._id })) ||
      (await GuestFile.findOne({ gridfsId: gridfsFile._id }));

    if (fileDoc) {
      const invalid = await validateFileAvailability(fileDoc);
      if (invalid) {
        return res.status(invalid.statusCode).json({ error: invalid.error });
      }
    }

    const contentType = gridfsFile.contentType || fileDoc?.type || "application/octet-stream";
    const safeFilename = (gridfsFile.filename || "file").replace(/"/g, "");
    const disposition = isDownload ? "attachment" : "inline";

    res.setHeader("Content-Type", contentType);
    res.setHeader(
      "Content-Disposition",
      `${disposition}; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`
    );
    res.setHeader("Accept-Ranges", "bytes");

    const fileLength = gridfsFile.length;
    const range = req.headers.range;

    if (range && fileLength > 0) {
      const parts = range.replace(/bytes=/, "").split("-");
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileLength - 1;

      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileLength || end >= fileLength) {
        res.setHeader("Content-Range", `bytes */${fileLength}`);
        return res.status(416).end();
      }

      const chunkSize = end - start + 1;
      res.status(206);
      res.setHeader("Content-Range", `bytes ${start}-${end}/${fileLength}`);
      res.setHeader("Content-Length", chunkSize);

      const downloadStream = openGridFSDownloadStream(gridfsFile._id, {
        start,
        end: end + 1,
      });
      downloadStream.on("error", (err) => {
        console.error("GridFS range stream error:", err);
        if (!res.headersSent) res.status(500).json({ error: "Error streaming file" });
      });
      return downloadStream.pipe(res);
    }

    if (typeof fileLength === "number") {
      res.setHeader("Content-Length", fileLength);
    }

    const downloadStream = openGridFSDownloadStream(gridfsFile._id);
    downloadStream.on("error", (err) => {
      console.error("GridFS stream error:", err);
      if (!res.headersSent) res.status(500).json({ error: "Error streaming file" });
    });
    return downloadStream.pipe(res);
  } catch (error) {
    console.error("Stream error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
};

const downloadInfo = async (req, res) => {
  const { shortCode } = req.params;

  try {
    const file = await File.findOne({ shortUrl: `/f/${shortCode}` });
    const invalid = await validateFileAvailability(file);
    if (invalid) {
      return res.status(invalid.statusCode).json({ error: invalid.error });
    }

    if (!file.gridfsId) {
      return res.status(404).json({ error: "File binary not found in GridFS" });
    }

    const { previewUrl, downloadUrl } = buildGridFSUrls(req, file.gridfsId);

    file.downloadedContent++;
    await file.save();

    const user = await User.findById(file.createdBy);
    if (user) {
      user.totalDownloads += 1;
      await user.save();
    }

    return res.status(200).json({
      downloadUrl,
      id: file._id,
      gridfsId: file.gridfsId,
      name: file.name,
      size: file.size,
      type: file.type || "file",
      path: previewUrl,
      isPasswordProtected: file.isPasswordProtected || false,
      expiresAt: file.expiresAt || null,
      status: file.status || "active",
      shortUrl: file.shortUrl,
      downloadedContent: file.downloadedContent,
      uploadedBy: user?.fullname || "Unknown",
      createdAt: file.createdAt,
      updatedAt: file.updatedAt,
    });
  } catch (error) {
    console.error("Download error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
};

const guestDownloadInfo = async (req, res) => {
  const { shortCode } = req.params;

  try {
    const file = await GuestFile.findOne({ shortUrl: `/g/${shortCode}` });
    const invalid = await validateFileAvailability(file);
    if (invalid) {
      return res.status(invalid.statusCode).json({ error: invalid.error });
    }

    if (!file.gridfsId) {
      return res.status(404).json({ error: "File binary not found in GridFS" });
    }

    const { previewUrl, downloadUrl } = buildGridFSUrls(req, file.gridfsId);

    file.downloadedContent++;
    await file.save();

    return res.status(200).json({
      downloadUrl,
      id: file._id,
      gridfsId: file.gridfsId,
      name: file.name,
      size: file.size,
      type: file.type || "file",
      path: previewUrl,
      isPasswordProtected: file.isPasswordProtected || false,
      expiresAt: file.expiresAt || null,
      status: file.status || "active",
      shortUrl: file.shortUrl,
      downloadedContent: file.downloadedContent,
      uploadedBy: file.createdBy,
      createdAt: file.createdAt,
      updatedAt: file.updatedAt,
    });
  } catch (error) {
    console.error("Download error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
};

const downloadFile = async (req, res) => {
  const { fileId } = req.params;
  const password = req.body?.password || req.query?.password;

  try {
    const file = await File.findById(fileId);
    const invalid = await validateFileAvailability(file);
    if (invalid) {
      return res.status(invalid.statusCode).json({ error: invalid.error });
    }

    if (file.isPasswordProtected) {
      if (!password) {
        return res.status(401).json({ error: "Password required" });
      }
      const isMatch = await bcrypt.compare(password, file.password);
      if (!isMatch) {
        return res.status(403).json({ error: "Incorrect password" });
      }
    }

    if (!file.gridfsId) {
      return res.status(404).json({ error: "File binary not found in GridFS" });
    }

    const { downloadUrl } = buildGridFSUrls(req, file.gridfsId);

    file.downloadedContent++;
    await file.save();

    const user = await User.findById(file.createdBy);
    if (user) {
      user.totalDownloads += 1;
      await user.save();
    }

    return res.status(200).json({ downloadUrl });
  } catch (error) {
    console.error("Download error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
};

const deleteFile = async (req, res) => {
  const { fileId } = req.params;

  try {
    const file = await File.findById(fileId);
    if (!file) {
      return res.status(404).json({ error: "File not found" });
    }

    if (file.gridfsId) {
      await deleteFromGridFS(file.gridfsId);
    }

    await File.deleteOne({ _id: fileId });

    return res.status(200).json({ message: "File deleted successfully" });
  } catch (error) {
    console.error("Delete error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
};

const deleteGuestFile = async (req, res) => {
  const { fileId } = req.params;

  try {
    const file = await GuestFile.findById(fileId);
    if (!file) {
      return res.status(404).json({ error: "File not found" });
    }

    if (file.gridfsId) {
      await deleteFromGridFS(file.gridfsId);
    }

    await GuestFile.deleteOne({ _id: fileId });

    return res.status(200).json({ message: "Guest file deleted successfully" });
  } catch (error) {
    console.error("Guest delete error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
};

const updateFileStatus = async (req, res) => {
  const { fileId } = req.params;
  const { status } = req.body;

  try {
    if (!["active", "expired"].includes(status)) {
      return res.status(400).json({ error: "Invalid status" });
    }

    const file = await File.findById(fileId);
    if (!file) {
      return res.status(404).json({ error: "File not found" });
    }

    if (file.status === status) {
      return res.status(400).json({ error: "File already has this status" });
    }

    file.status = status;
    await file.save();

    return res.status(200).json(file);
  } catch (error) {
    console.error("Update error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
};

const updateFileExpiry = async (req, res) => {
  const fileId = req.params.fileId || req.body.fileId;
  const { expiresAt } = req.body;

  try {
    const file = await File.findById(fileId);
    if (!file) {
      return res.status(404).json({ error: "File not found" });
    }

    if (expiresAt) {
      file.expiresAt = new Date(Date.now() + Number(expiresAt) * 3600000);
      file.hasExpiry = true;
    }

    await file.save();

    return res.status(200).json(file);
  } catch (error) {
    console.error("Update error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
};

const updateAllFileExpiry = async (_req, res) => {
  try {
    const files = await File.find();

    if (!files || files.length === 0) {
      return res.status(404).json({ error: "No files found" });
    }

    const updatedFiles = [];
    for (const file of files) {
      if (file.status === "deleted") continue;
      if (file?.expiresAt && new Date(file.expiresAt) < new Date()) {
        file.status = "expired";
        file.hasExpiry = true;
      } else {
        file.expiresAt = new Date(Date.now() + DEFAULT_EXPIRY_MS);
        file.hasExpiry = true;
      }
      await file.save();
      updatedFiles.push(file);
    }

    return res.status(200).json({
      message: "All file expiries updated successfully",
      files: updatedFiles,
    });
  } catch (error) {
    console.error("Update all expiry error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
};

const updateFilePassword = async (req, res) => {
  const fileId = req.params.fileId || req.body.fileId;
  const newPassword = req.body.newPassword || req.body.password;

  try {
    const file = await File.findById(fileId);
    if (!file) {
      return res.status(404).json({ error: "File not found" });
    }

    if (!newPassword) {
      return res.status(400).json({ error: "New password is required" });
    }

    file.password = await bcrypt.hash(newPassword, 10);
    file.isPasswordProtected = true;
    await file.save();

    return res.status(200).json(file);
  } catch (error) {
    console.error("Update password error:", error);
    return res.status(500).json({ error: "Error updating file password" });
  }
};

const searchFiles = async (req, res) => {
  const { query } = req.query;

  try {
    const files = await File.find({
      name: { $regex: query || "", $options: "i" },
    });

    return res.status(200).json(files);
  } catch (error) {
    console.error("Search error:", error);
    return res.status(500).json({ error: "Error searching files" });
  }
};

const showUserFiles = async (req, res) => {
  const userId = req.params.userId || req.query.userId;

  try {
    const query = userId ? { createdBy: userId } : {};
    const files = await File.find(query);
    return res.status(200).json(files);
  } catch (error) {
    console.error("List files error:", error);
    return res.status(500).json({ error: "Error fetching user files" });
  }
};

const getFileDetails = async (req, res) => {
  const { fileId } = req.params;

  try {
    const file = await File.findById(fileId);
    if (!file) {
      return res.status(404).json({ message: "File not found" });
    }
    return res.status(200).json(file);
  } catch (error) {
    console.error("Get file details error:", error);
    return res.status(500).json({ error: "Error fetching file details" });
  }
};

const generateShareShortenLink = async (req, res) => {
  const { fileId } = req.body;
  try {
    const file = await File.findById(fileId);
    if (!file) return res.status(404).json({ error: "File not found" });

    const shortCode = shortid.generate();
    file.shortUrl = `/f/${shortCode}`;
    await file.save();

    return res.status(200).json({ shortUrl: `${getBaseUrl(req)}${file.shortUrl}` });
  } catch (error) {
    console.error("Shorten link error:", error);
    return res.status(500).json({ error: "Error generating short link" });
  }
};

const sendLinkEmail = async (req, res) => {
  const { fileId, email } = req.body;
  try {
    const file = await File.findById(fileId);
    if (!file) return res.status(404).json({ error: "File not found" });

    const downloadHref = file.gridfsId
      ? buildGridFSUrls(req, file.gridfsId).downloadUrl
      : file.path;

    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.MAIL_USER,
        pass: process.env.MAIL_PASS,
      },
    });

    const mailOptions = {
      from: `"File Share App" <${process.env.MAIL_USER}>`,
      to: email,
      subject: "Your Shared File Link",
      html: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6;">
          <h2>📎 You've received a file!</h2>
          <p>Hello,</p>
          <p>You have been sent a file using <strong>File Share App</strong>.</p>
          <p><strong>File Name:</strong> ${file.name}</p>
          <p><strong>File Type:</strong> ${file.type}</p>
          <p><strong>Size:</strong> ${(file.size / 1024).toFixed(2)} KB</p>
          <p><strong>Download Link:</strong></p>
          <p><a href="${downloadHref}" target="_blank" style="color: #3366cc;">Click here to download your file</a></p>
          ${
            file.expiresAt
              ? `<p><strong>Note:</strong> This link will expire on <strong>${new Date(
                  file.expiresAt
                ).toLocaleString()}</strong>.</p>`
              : ""
          }
          <p>Thank you for using File Share App!</p>
        </div>
      `,
    };

    await transporter.sendMail(mailOptions);
    return res.status(200).json({ message: "Link sent successfully" });
  } catch (error) {
    console.error("Resend link error:", error);
    return res.status(500).json({ error: "Error resending link" });
  }
};

const generateQR = async (req, res) => {
  const { fileId } = req.params;

  try {
    const file = await File.findById(fileId);
    if (!file) return res.status(404).json({ error: "File not found" });

    const fileUrl = file.gridfsId
      ? buildGridFSUrls(req, file.gridfsId).downloadUrl
      : file.path;

    const qrDataUrl = await QRCode.toDataURL(fileUrl);

    return res.status(200).json({ qr: qrDataUrl });
  } catch (error) {
    console.error("QR generation error:", error);
    return res.status(500).json({ error: "Failed to generate QR code" });
  }
};

const getDownloadCount = async (req, res) => {
  const { fileId } = req.params;

  try {
    const file = await File.findById(fileId);
    if (!file) return res.status(404).json({ error: "File not found" });
    return res.status(200).json({ downloadCount: file.downloadedContent });
  } catch (error) {
    console.error("Get download count error:", error);
    return res.status(500).json({ error: "Failed to get download count" });
  }
};

const resolveShareLink = async (req, res) => {
  const { code } = req.params;
  const baseUrl = getBaseUrl(req);

  try {
    const file = await File.findOne({
      shortUrl: { $in: [`/f/${code}`, `${baseUrl}/f/${code}`] },
    });

    if (!file) {
      return res.status(404).json({ error: "Invalid or expired link" });
    }

    if (file.expiresAt && new Date() > file.expiresAt) {
      file.status = "expired";
      await file.save();
      return res.status(410).json({ error: "This file has expired." });
    }

    const previewUrl = file.gridfsId
      ? buildGridFSUrls(req, file.gridfsId).previewUrl
      : file.path;

    return res.status(200).json({
      fileId: file._id,
      gridfsId: file.gridfsId,
      name: file.name,
      size: file.size,
      type: file.type || "file",
      previewUrl,
      isPasswordProtected: file.isPasswordProtected || false,
      expiresAt: file.expiresAt || null,
      status: file.status || "active",
    });
  } catch (error) {
    console.error("Error resolving share link:", error);
    return res.status(500).json({ error: "Server error" });
  }
};

const verifyFilePassword = async (req, res) => {
  const { shortCode, fileId, password } = req.body;

  try {
    const file = shortCode
      ? await File.findOne({ shortUrl: `/f/${shortCode}` })
      : await File.findById(fileId);

    if (!file || !file.isPasswordProtected) {
      return res.status(400).json({ success: false, error: "File not protected or not found" });
    }

    const isMatch = await bcrypt.compare(password, file.password);
    if (!isMatch) {
      return res.status(401).json({ success: false, error: "Incorrect password" });
    }

    return res.status(200).json({ success: true, message: "Password verified" });
  } catch (error) {
    console.error("Password verification error:", error);
    return res.status(500).json({ success: false, error: "Server error" });
  }
};

const verifyGuestFilePassword = async (req, res) => {
  const { shortCode, password } = req.body;
  try {
    const file = await GuestFile.findOne({ shortUrl: `/g/${shortCode}` });
    if (!file || !file.isPasswordProtected) {
      return res.status(400).json({ success: false, error: "File not protected or not found" });
    }

    const isMatch = await bcrypt.compare(password, file.password);
    if (!isMatch) {
      return res.status(401).json({ success: false, error: "Incorrect password" });
    }

    return res.status(200).json({ success: true, message: "Password verified" });
  } catch (error) {
    console.error("Guest file password verification error:", error);
    return res.status(500).json({ success: false, error: "Server error" });
  }
};

const getUserFiles = async (req, res) => {
  const { userId } = req.params;
  try {
    const files = await File.find({ createdBy: userId });
    return res.status(200).json(files);
  } catch (error) {
    console.error("List files error:", error);
    return res.status(500).json({ error: "Error fetching user files" });
  }
};

export {
  uploadFiles,
  downloadFile,
  deleteFile,
  deleteGuestFile,
  streamGridFSFile,
  updateFileStatus,
  updateFileExpiry,
  updateFilePassword,
  searchFiles,
  showUserFiles,
  getFileDetails,
  generateShareShortenLink,
  sendLinkEmail,
  generateQR,
  getDownloadCount,
  resolveShareLink,
  verifyFilePassword,
  getUserFiles,
  updateAllFileExpiry,
  downloadInfo,
  uploadFilesGuest,
  guestDownloadInfo,
  verifyGuestFilePassword,
};
