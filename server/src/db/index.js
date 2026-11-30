import mongoose from "mongoose";
import { DB_NAME } from "../constant.js";
import dotenv from "dotenv"

dotenv.config();

const connectDB = async () => {
  try {
    const baseUri = (process.env.MONGODB_URL || "mongodb://127.0.0.1:27017").replace(/\/+$/, "");
    const connectionInstance = await mongoose.connect(`${baseUri}/${DB_NAME}`);
    console.log(`MongoDB connected at host: ${connectionInstance.connection.host}`);
    return connectionInstance;
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
};
export default connectDB;

