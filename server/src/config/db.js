import mongoose from 'mongoose';

/**
 * Connects Mongoose to MongoDB with sensible timeouts for server startup.
 */
export async function connectDB(uri) {
  if (!uri) {
    throw new Error('A MongoDB connection URI must be provided.');
  }

  mongoose.set('strictQuery', true);

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
    autoIndex: true,
  });

  return mongoose.connection;
}

/**
 * Cleanly closes the active MongoDB connection.
 */
export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
