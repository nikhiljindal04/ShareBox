import mongoose from "mongoose";
import { Readable } from "stream";

const BUCKET_NAME = process.env.GRIDFS_BUCKET_NAME || "uploads";

/**
 * Returns an initialized MongoDB GridFSBucket using the active Mongoose connection.
 */
export const getGridFSBucket = () => {
  const db = mongoose.connection?.db;
  if (!db) {
    throw new Error("MongoDB connection is not ready for GridFS operations");
  }
  return new mongoose.mongo.GridFSBucket(db, { bucketName: BUCKET_NAME });
};

/**
 * Uploads an in-memory file buffer into MongoDB GridFS and resolves with its file metadata.
 */
export const uploadBufferToGridFS = ({ buffer, filename, contentType, metadata = {} }) => {
  return new Promise((resolve, reject) => {
    const bucket = getGridFSBucket();
    const uploadStream = bucket.openUploadStream(filename, {
      contentType,
      metadata,
    });

    const readable = Readable.from(buffer);

    readable.on("error", (err) => reject(err));
    uploadStream.on("error", (err) => reject(err));
    uploadStream.on("finish", () => {
      resolve({
        id: uploadStream.id,
        filename: uploadStream.filename,
        contentType,
        length: buffer.length,
      });
    });

    readable.pipe(uploadStream);
  });
};

/**
 * Looks up a GridFS file document by ObjectId string or ObjectId.
 */
export const getGridFSFileById = async (gridfsId) => {
  if (!mongoose.Types.ObjectId.isValid(gridfsId)) {
    return null;
  }
  const bucket = getGridFSBucket();
  const objectId = new mongoose.Types.ObjectId(gridfsId);
  const files = await bucket.find({ _id: objectId }).toArray();
  return files[0] || null;
};

/**
 * Opens a readable GridFS download stream for the given ObjectId and optional byte range.
 */
export const openGridFSDownloadStream = (gridfsId, options = {}) => {
  const bucket = getGridFSBucket();
  const objectId = new mongoose.Types.ObjectId(gridfsId);
  return bucket.openDownloadStream(objectId, options);
};

/**
 * Deletes a file and its chunks from MongoDB GridFS, ignoring missing-file errors.
 */
export const deleteFromGridFS = async (gridfsId) => {
  if (!gridfsId || !mongoose.Types.ObjectId.isValid(gridfsId)) {
    return;
  }
  const bucket = getGridFSBucket();
  const objectId = new mongoose.Types.ObjectId(gridfsId);
  try {
    await bucket.delete(objectId);
  } catch (err) {
    if (!/File not found/i.test(err?.message || "")) {
      throw err;
    }
  }
};
