import mongoose from 'mongoose';
import { publishedTexts } from './LegalPage.ts';

// Every version of a legal page that was ever public (docs/LEGAL_PAGES.md): what people agreed to stays readable.
// Never changed or deleted through the app.
const legalPageVersionSchema = new mongoose.Schema(
  {
    page: { type: mongoose.Schema.Types.ObjectId, ref: 'LegalPage', required: true },
    slug: { type: String, required: true },
    ...publishedTexts,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

legalPageVersionSchema.index({ page: 1, version: -1 }, { unique: true });

export default mongoose.model('LegalPageVersion', legalPageVersionSchema);
