const express = require('express');
const LabSummaryGap = require('../models/LabSummaryGap');

const router = express.Router();

router.get('/', async (_req, res) => {
  try {
    const docs = await LabSummaryGap.find().lean();
    res.json(docs.map((d) => ({ sortKey: d.sortKey, commonName: d.commonName })));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PUT /:sortKey { commonName } — ค่าว่าง = ล้างช่อง
router.put('/:sortKey', async (req, res) => {
  try {
    const sortKey = Number(req.params.sortKey);
    if (!Number.isInteger(sortKey) || sortKey <= 0) return res.status(400).json({ message: 'invalid sortKey' });
    const commonName = String((req.body && req.body.commonName) || '').trim().slice(0, 300);
    if (!commonName) {
      await LabSummaryGap.deleteOne({ sortKey });
      return res.json({ sortKey, commonName: '' });
    }
    const updatedBy = String((req.user && (req.user.name || req.user.username)) || '');
    await LabSummaryGap.updateOne({ sortKey }, { $set: { commonName, updatedBy } }, { upsert: true });
    res.json({ sortKey, commonName });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
