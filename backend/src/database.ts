import mongoose from "mongoose";

export async function connectToDatabase(): Promise<void> {
  const mongoUri = process.env.MONGODB_URI;

  if (!mongoUri) {
    throw new Error("MONGODB_URI is required to connect to MongoDB.");
  }

  try {
    await mongoose.connect(mongoUri);

    console.info("Connected to MongoDB.");
    console.info(
      `MongoDB database: ${mongoose.connection.db?.databaseName}`,
    );
  } catch (error) {
    console.error("Failed to connect to MongoDB.", error);
    throw error;
  }
}