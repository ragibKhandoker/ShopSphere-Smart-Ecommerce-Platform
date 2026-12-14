import mongoose from 'mongoose';

let known: { client: unknown; supported: boolean } | undefined;

/** MongoDB Atlas and other replica sets have transactions, a single server for development doesn't. */
export const hasTransactions = async () => {
  const client = mongoose.connection.getClient();
  if (known?.client !== client) {
    const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
    known = { client, supported: Boolean(hello.setName) || hello.msg === 'isdbgrid' };
  }
  return known.supported;
};

/**
 * Runs all of `work` or nothing of it; it may run more than once. Without transactions its steps run one
 * by one, without a session: `work` then has to cope with stopping halfway.
 */
export const together = async <T>(work: (session?: mongoose.ClientSession) => Promise<T>): Promise<T> =>
  (await hasTransactions()) ? (mongoose.connection.transaction((session) => work(session)) as Promise<T>) : work();
