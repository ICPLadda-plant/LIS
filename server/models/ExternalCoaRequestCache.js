const mongoose = require('mongoose');

const ExternalCoaRequestCacheSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  documents: { type: [mongoose.Schema.Types.Mixed], default: [] },
}, { timestamps: true });

module.exports = mongoose.model('ExternalCoaRequestCache', ExternalCoaRequestCacheSchema);
