# Changes: Migration from AWS S3 to MongoDB GridFS

This document lists all server, client, configuration, and bug-fix changes made to migrate PasteBox from AWS S3 storage to MongoDB GridFS and verify both client and server functionality.

---

## 1. Server Changes

### Storage & Database Configuration
- **Created `server/src/config/gridfs.js`**:
  - Implemented `getGridFSBucket()` using `mongoose.mongo.GridFSBucket` on the active Mongoose connection (`bucketName: process.env.GRIDFS_BUCKET_NAME || "uploads"`).
  - Implemented `uploadBufferToGridFS({ buffer, filename, contentType, metadata })` to stream uploaded `multer` memory buffers directly into MongoDB GridFS.
  - Implemented `getGridFSFileById(gridfsId)`, `openGridFSDownloadStream(gridfsId, options)`, and `deleteFromGridFS(gridfsId)` for querying, streaming, and deleting GridFS files and chunks.
- **Removed `server/src/config/s3.js`**:
  - Removed the AWS S3 client configuration file.
- **Updated `server/src/db/index.js`**:
  - Normalized `MONGODB_URL` handling (trimming trailing slashes and defaulting to `mongodb://127.0.0.1:27017` if unset) and returned the Mongoose connection instance.
- **Updated `server/package.json` & `server/package-lock.json`**:
  - Uninstalled AWS S3 packages (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `aws-sdk`).
- **Updated `server/.env.sample`** (and created local gitignored `server/.env` for verification):
  - Removed `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, and `AWS_BUCKET_NAME`.
  - Added `GRIDFS_BUCKET_NAME=uploads` and local MongoDB URI example (`MONGODB_URL=mongodb://127.0.0.1:27017`).

### Mongoose Models
- **Updated `server/src/models/file.models.js`**:
  - Added `gridfsId` (`mongoose.Schema.Types.ObjectId`, default `null`) to link each `File` document to its corresponding GridFS file in `uploads.files`.
- **Updated `server/src/models/guestFile.models.js`**:
  - Added `gridfsId` (`mongoose.Schema.Types.ObjectId`, default `null`) to link each `GuestFile` document to its corresponding GridFS file in `uploads.files`.

### Controllers & Routes
- **Updated `server/src/controllers/file.controller.js`**:
  - Removed all AWS SDK imports (`aws-sdk`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, and `../config/s3.js`).
  - Updated `uploadFiles` and `uploadFilesGuest` to upload file buffers to MongoDB GridFS via `uploadBufferToGridFS`, storing `gridfsId` and a GridFS preview stream URL (`${baseUrl}/api/files/stream/${gridfsId}`) in `path`.
  - Added `streamGridFSFile` (`GET /api/files/stream/:gridfsId`) to serve files directly from GridFS with `Content-Type`, `Content-Disposition` (`inline` for preview, `attachment` when `?download=true` or `?download=1`), `Accept-Ranges: bytes`, and HTTP `206 Partial Content` Range request support for video/audio playback.
  - Updated `downloadInfo` (`GET /api/files/f/:shortCode`), `guestDownloadInfo` (`GET /api/files/g/:shortCode`), `downloadFile` (`GET`/`POST /api/files/download/:fileId`), `resolveShareLink`, `sendLinkEmail`, and `generateQR` to generate and serve GridFS stream/download URLs instead of S3 presigned URLs.
  - Updated `deleteFile` to fix the `file.findById` variable-shadowing `ReferenceError` (now `File.findById`) and delete the associated file/chunks from GridFS via `deleteFromGridFS` alongside deleting the `File` document.
  - Added `deleteGuestFile` (`DELETE /api/files/delete-guest/:fileId`) to delete guest file records and their GridFS blobs.
  - Fixed `updateFileExpiry` and `updateFilePassword` to accept `fileId` from either `req.params` or `req.body`, and `updateFileStatus` to validate against the schema enum (`['active', 'expired']`) and return the updated document.
  - Updated `getUserFiles` and `showUserFiles` to return HTTP `200` with an empty array `[]` when a user has no files rather than `404`.
- **Updated `server/src/routes/file.routes.js`**:
  - Added `GET /stream/:gridfsId` (`streamGridFSFile`).
  - Added `POST /download/:fileId` alongside `GET /download/:fileId`.
  - Added `DELETE /delete-guest/:fileId` (`deleteGuestFile`).
  - Added `POST /updateFileExpiry` alias alongside `POST /FileExpiry`.
- **Updated `server/src/controllers/user.controller.js`**:
  - Replaced `uuid` import (previously pulled transitively via `aws-sdk`) with Node.js built-in `crypto.randomUUID()`.
  - Fixed `loginUser` where `bcrypt.compare(password, user.password)` was executed before querying `User.findOne(...)` (`ReferenceError` on every login), and added missing-credentials validation and `JWT_SECRET` fallback.
- **Updated `server/src/app.js`**:
  - Added `"http://localhost:5173"` fallback for `CLIENT_URL` in CORS configuration.
- **Updated `server/src/index.js`**:
  - Defined `PORT = process.env.PORT || 6600` (fixing `ReferenceError: PORT is not defined` on server startup).
  - Updated `/f/:shortCode` lookup to match both relative (`/f/:shortCode`) and full (`${BASE_URL}/f/:shortCode`) `shortUrl` values.

---

## 2. Client Changes

- **Updated `client/src/config/axiosInstance.js`**:
  - Exported `API_BASE_URL` using `import.meta.env.VITE_API_BASE_URL || "http://localhost:6600/api/"` and enabled `withCredentials: true` on the Axios instance.
- **Updated `client/src/redux/slice/file/fileThunk.js`**:
  - Added the missing `/files/` route prefix across all file endpoints (`/files/getFileDetails/...`, `/files/delete/...`, `/files/update/...`, `/files/generateShareShortenLink`, `/files/sendLinkEmail`, `/files/updateFileExpiry`, `/files/updateFilePassword`, `/files/searchFiles`, `/files/showUserFiles`, `/files/generateQR/...`, `/files/getDownloadCount/...`, `/files/resolveShareLink/...`, `/files/verifyFilePassword`).
  - Updated `generateQR` to read the JSON `res.data.qr` data URL returned by the server instead of requesting `blob`.
- **Updated `client/src/redux/slice/file/fileSlice.js`**:
  - Updated `uploadFile.fulfilled` to append `action.payload.files` (full file objects) instead of `action.payload.fileIds`.
- **Updated `client/src/redux/slice/auth/authSlice.js` & `client/src/redux/slice/auth/authThunk.js`**:
  - Fixed `registerUser.fulfilled` so registration does not mark the user as logged in with `{ message }` before redirecting to `/login`.
  - Added optional chaining (`err.response?.data`) in `authThunk.js` error handlers.
- **Updated `client/src/components/DownloadPage.jsx` & `client/src/components/Guest/Download/GuestDownload.jsx`**:
  - Replaced hardcoded `http://localhost:6600/api/...` `fetch` calls with `axiosInstance` so downloads, previews (`file.path` pointing to GridFS `/api/files/stream/:gridfsId`), and password verification use the configured API base URL.
  - Updated error handling to stop loading state on error and surface server error messages (e.g., expired or missing files).
  - Replaced missing `/locked-file.svg` asset in `DownloadPage.jsx` with an inline lock indicator.
- **Updated `client/src/components/Guest/GuestFileUpload.jsx`**:
  - Fixed `files` state initialization from `useState(guestFiles || [])` to `useState([])` to prevent `URL.createObjectURL` crashes when `localStorage` already contains uploaded guest file metadata.
  - Updated upload response and error handling.
- **Updated `client/src/components/Guest/GuestFilePreview.jsx`**:
  - Updated `deleteFile` to call `DELETE /files/delete-guest/:fileId` so guest file deletion also removes records and binary chunks from MongoDB and GridFS.
  - Replaced bare `<>` fragments inside `.map()` with keyed `<React.Fragment key={file.id || file._id}>`.
- **Updated `client/src/components/Dashboard/FileShow.jsx`**:
  - Added keyed `<React.Fragment key={file._id}>` inside `.map()`, added `user?._id || user?.id` support when fetching user files, guarded `filteredFiles?.length`, and added a Delete button wired to the `deleteFile` Redux thunk.
- **Updated `client/src/components/Dashboard/FileUpload/UploadPage.jsx`**:
  - Dispatched `getUser` and `getUserFiles` after upload instead of forcing a full `window.location.reload()`.
- **Updated `client/src/components/Dashboard/UserProfile.jsx`**:
  - Supported both `user?._id` and `user?.id` for profile updates and account deletion.

---

## 3. Verification Summary

- **AWS S3 Removal Check**: Verified zero remaining `aws`, `s3`, `amazonaws`, or `getSignedUrl` references across `server/src` and `client/src`.
- **Client Production Build**: Ran `npm run build` in `client/` (`vite build`) — succeeded cleanly (`dist/` generated in `4.75s`, 438 modules transformed).
- **Client Dev Server**: Ran `npx vite --port 5173` in `client/` — confirmed HTTP `200` on `http://localhost:5173` serving the React root document.
- **Server + MongoDB GridFS E2E API Verification**: Connected Express server (`http://localhost:6600`) to local MongoDB (`127.0.0.1:27017`) and verified:
  - User registration (`POST /api/users/register`) and login (`POST /api/users/login`).
  - Authenticated file upload to GridFS (`POST /api/files/upload`) with password protection, `gridfsId`, and `/api/files/stream/:gridfsId` preview URL.
  - Listing user files (`GET /api/files/getUserFiles/:userId`), fetching share metadata (`GET /api/files/f/:shortCode`), and verifying file password (`POST /api/files/verifyFilePassword`).
  - Streaming inline preview (`GET /api/files/stream/:gridfsId` -> `200`), byte-range streaming (`Range: bytes=0-3` -> `206 Partial Content`), and attachment download (`?download=true` -> `200`, `Content-Disposition: attachment`) with byte-for-byte integrity.
  - Share link resolution (`GET /api/files/resolveShareLink/:code`), QR generation (`GET /api/files/generateQR/:fileId`), and authenticated file deletion (`DELETE /api/files/delete/:fileId`) returning `404` on subsequent GridFS stream requests.
  - Guest upload (`POST /api/files/upload-guest`), guest download info (`GET /api/files/g/:shortCode`), guest password verification (`POST /api/files/verifyGuestFilePassword`), GridFS download stream, and guest deletion (`DELETE /api/files/delete-guest/:fileId`) returning `404` afterward.
- **Note on Browser UI Automation & ESLint**:
  - Live Chrome DevTools browser automation could not connect because Chrome remote debugging (`DevToolsActivePort`) was not enabled in the environment.
  - `npm run lint` in `client/` reports 62 pre-existing ESLint issues (unused `React` imports and missing `react/prop-types` rules in existing components); none were introduced by the GridFS migration edits.
