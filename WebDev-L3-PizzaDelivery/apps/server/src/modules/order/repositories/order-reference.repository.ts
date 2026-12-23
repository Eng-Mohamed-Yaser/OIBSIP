import mongoose, { Types, type ClientSession } from 'mongoose';

interface UserReferenceRecord {
  _id: Types.ObjectId;
  role: string;
  status: string;
  emailVerified: boolean;
}

function usersCollection() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  return database.collection<UserReferenceRecord>('users');
}

// Persisted-actor admin check matching the Recipe module convention: role, active status, and
// verified email are required from the database rather than trusted from request claims.
export async function isAuthorizedAdmin(
  userId: Types.ObjectId,
  session?: ClientSession
): Promise<boolean> {
  const found = await usersCollection().findOne(
    { _id: userId, role: 'admin', status: 'active', emailVerified: true },
    { projection: { _id: 1 }, ...(session ? { session } : {}) }
  );
  return found !== null;
}
