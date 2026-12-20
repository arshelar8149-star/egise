import "dotenv/config";
import mongoose from "mongoose";

const LOCAL_MONGODB_URI =
  "mongodb://localhost:27017/drug_interaction_platform";

const ATLAS_MONGODB_URI =
  process.env.MONGODB_URI ?? "";

const COLLECTION_NAME =
  "clinicalinteractionexplanations";

const BATCH_SIZE = 1000;

if (!ATLAS_MONGODB_URI) {
  throw new Error(
    "MONGODB_URI is not configured in backend/.env",
  );
}

async function migrate(): Promise<void> {
  const localConnection =
    await mongoose
      .createConnection(LOCAL_MONGODB_URI, { autoIndex: false })
      .asPromise();

  const atlasConnection =
    await mongoose
      .createConnection(ATLAS_MONGODB_URI, { autoIndex: false })
      .asPromise();

  try {
    console.log(
      "Connected to local MongoDB.",
    );

    console.log(
      "Connected to MongoDB Atlas.",
    );

    if (!localConnection.db) {
      throw new Error(
        "Local MongoDB database connection is not available.",
      );
    }

    if (!atlasConnection.db) {
      throw new Error(
        "MongoDB Atlas database connection is not available.",
      );
    }

    const localCollection =
      localConnection.db.collection(
        COLLECTION_NAME,
      );

    const atlasCollection =
      atlasConnection.db.collection(
        COLLECTION_NAME,
      );

    const totalDocuments =
      await localCollection.countDocuments();

    console.log(
      `Local ${COLLECTION_NAME}: ${totalDocuments} documents`,
    );

    if (totalDocuments === 0) {
      console.log(
        `No documents found in ${COLLECTION_NAME}.`,
      );

      return;
    }

    console.log(
      `Clearing existing Atlas ${COLLECTION_NAME} collection...`,
    );

    await atlasCollection.deleteMany({});

    let migrated = 0;

    const cursor =
      localCollection.find({});

    let batch: Record<string, unknown>[] =
      [];

    for await (const document of cursor) {
      batch.push(document);

      if (batch.length >= BATCH_SIZE) {
        await atlasCollection.insertMany(
          batch,
          {
            ordered: false,
          },
        );

        migrated += batch.length;

        console.log(
          `Migrated ${migrated}/${totalDocuments}`,
        );

        batch = [];
      }
    }

    if (batch.length > 0) {
      await atlasCollection.insertMany(
        batch,
        {
          ordered: false,
        },
      );

      migrated += batch.length;

      console.log(
        `Migrated ${migrated}/${totalDocuments}`,
      );
    }

    const atlasCount =
      await atlasCollection.countDocuments();

    console.log("");

    console.log(
      "Migration completed.",
    );

    console.log(
      `Local documents: ${totalDocuments}`,
    );

    console.log(
      `Atlas documents: ${atlasCount}`,
    );

    if (atlasCount !== totalDocuments) {
      throw new Error(
        "Verification failed: local and Atlas document counts do not match.",
      );
    }

    console.log(
      `SUCCESS: ${COLLECTION_NAME} is fully migrated.`,
    );
  } finally {
    await localConnection.close();
    await atlasConnection.close();
  }
}

void migrate().catch((error) => {
  console.error(
    "Migration failed:",
    error,
  );

  process.exitCode = 1;
});