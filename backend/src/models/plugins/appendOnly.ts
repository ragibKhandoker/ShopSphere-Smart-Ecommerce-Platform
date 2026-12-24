import type mongoose from 'mongoose';

// Mongoose plugin: records are written once. Saving an existing one, and every update, replace or delete query through
// the model, throws. What the retention period removes goes around the model (Model.collection), in services only.

export class AppendOnlyError extends Error {
  constructor(name: string) {
    super(`${name} records cannot be changed or deleted`);
    this.name = 'AppendOnlyError';
  }
}

const CHANGES = /^(updateOne|updateMany|findOneAndUpdate|replaceOne|findOneAndReplace|deleteOne|deleteMany|findOneAndDelete)$/;

export const appendOnly = (schema: mongoose.Schema, { name }: { name: string }) => {
  schema.pre('save', function () {
    if (!this.isNew) throw new AppendOnlyError(name);
  });
  const refuse = () => {
    throw new AppendOnlyError(name);
  };
  schema.pre(CHANGES, refuse);
  schema.pre(['deleteOne'], { document: true, query: false }, refuse);
  schema.pre('bulkWrite', refuse);
};
