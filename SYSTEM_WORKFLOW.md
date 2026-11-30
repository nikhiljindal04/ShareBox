# PasteBox System Architecture and Workflow

This document outlines the architecture, client-server communication, routes, and core workflow of the PasteBox File Sharing Platform.

## 1. Architecture Overview

PasteBox is a full-stack application built with the MERN/PERN stack principles (MongoDB, Express, React, Node.js). 

- **Frontend (Client)**: Built with React and Vite. It uses `axios` for HTTP communication with the backend and `react-router-dom` for client-side routing. State management and authentication are handled via Redux.
- **Backend (Server)**: Built with Express.js and Node.js. It handles user authentication, file uploads (buffered via `multer`), AWS S3 integration for storage, and MongoDB (via `mongoose`) for saving metadata and user profiles.

## 2. Client-Server Communication

The client and server communicate via RESTful APIs over HTTP/HTTPS.

- **Base URL**: The React client uses an Axios instance configured to point to `http://localhost:6600/api/` (as defined in `client/src/config/axiosInstance.js`).
- **CORS & Cookies**: The server uses the `cors` middleware configured to accept credentials (`credentials: true`), which allows the client to send and receive secure HTTP-only cookies (typically used for JWT tokens or sessions).
- **File Uploads**: Files are sent from the client as `multipart/form-data`. The server intercepts these requests using `multer`.

## 3. Server Routes

The server exposes two main groupings of API endpoints mounted in `src/index.js`.

### User Routes (`/api/users`)
Handles authentication and user profile management.
- `POST /register`: Register a new user.
- `POST /login`: Authenticate and log in a user (likely sets a JWT cookie).
- `GET /logout`: Clear the authentication cookie.
- `GET /user`: Fetch all users.
- `GET /user/:userId`: Fetch a specific user.
- `PUT /user/:userId`: Update a user profile.
- `DELETE /user/:userId`: Delete a user.

### File Routes (`/api/files`)
Handles all file uploading, downloading, and sharing logic.
- `POST /upload`: Upload files (Authenticated users).
- `POST /upload-guest`: Upload files (Guest users).
- `GET /download/:fileId`: Initiate file download.
- `DELETE /delete/:fileId`: Delete a file from the system.
- `GET /getFileDetails/:fileId`: Fetch metadata for a specific file.
- `POST /generateShareShortenLink`: Create a short URL for sharing.
- `POST /sendLinkEmail`: Email a download link.
- `POST /FileExpiry` & `/updateAllFileExpiry`: Manage file expiration dates.
- `POST /updateFilePassword`: Set or update password protection on a file.
- `GET /searchFiles`: Search through uploaded files.
- `GET /showUserFiles` & `GET /getUserFiles/:userId`: Retrieve a user's file list.
- `GET /generateQR/:fileId`: Generate a QR code for a file link.
- `GET /resolveShareLink/:code`: Resolve a short code to its actual file metadata.
- `POST /verifyFilePassword` & `POST /verifyGuestFilePassword`: Authenticate a password-protected file before downloading.

## 4. Core Workflows

### A. File Upload Workflow
1. **User Action**: The user selects files on the React frontend and clicks upload. They can optionally set a password and an expiry time.
2. **Client Request**: The client creates a `FormData` object, appends the files and metadata, and sends a `POST` request to `/api/files/upload` (or `/upload-guest`).
3. **Server Middleware**: The `multer` middleware (configured in `upload.middlewares.js`) intercepts the request, validates the file types (images, videos, pdfs), and buffers the file in memory (up to 10MB).
4. **AWS S3 Upload**: The `uploadFiles` controller takes the memory buffer and streams it to an AWS S3 bucket.
5. **Database Entry**: Upon successful S3 upload, the controller generates a unique short code and saves a new `File` document in MongoDB containing the S3 URL (`Location`), the short code, expiry date, and password hash (if applicable).
6. **Client Response**: The server responds with the success status and the file IDs, which the client uses to update the UI.

### B. File Download / Sharing Workflow
1. **Link Sharing**: The file owner shares a short URL (e.g., `http://localhost:5173/f/xyz123`).
2. **Link Resolution**: When a recipient opens the link, the React app extracts the short code (`xyz123`) from the URL parameters using `react-router-dom`.
3. **Fetch Metadata**: The client calls `GET /api/files/resolveShareLink/xyz123`.
4. **Password Check (Optional)**: 
   - If the server indicates the file is password-protected, the client prompts the user for a password.
   - The client submits the password to `POST /api/files/verifyFilePassword`.
5. **Download Request**: Once verified (or if no password is required), the client calls `GET /api/files/download/:fileId`.
6. **Delivery**: The server fetches the file from S3 (or generates a presigned URL) and delivers it to the client for download.

### C. Authentication Workflow
1. **Login**: User submits credentials to `POST /api/users/login`.
2. **Token Generation**: Server verifies credentials and responds with a JWT token (usually set as an `HttpOnly` cookie).
3. **State Hydration**: The React app's `App.jsx` runs `loadUserFromStorage()` on mount via Redux to verify the session and hydrate the global state.
4. **Route Protection**: The client uses `<RequireAuth />` and `<NoRequireAuth />` wrapper components to restrict access to dashboard and login pages based on authentication state.
