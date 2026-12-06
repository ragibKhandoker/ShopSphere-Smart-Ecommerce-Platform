import mongoose from 'mongoose';

// Connects to MongoDB Atlas using MONGODB_URI from backend/.env
const connectDB = async () => {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is not set. Add it to backend/.env (see .env.example).');
  }

  mongoose.connection.on('disconnected', () => console.warn('⚠️  MongoDB disconnected'));
  mongoose.connection.on('error', (err) => console.error(`❌ MongoDB error: ${err.message}`));

  return mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
};

export default connectDB;
