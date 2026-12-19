const express = require('express');
const LabSummaryGap = require('../models/LabSummaryGap');

const router = express.Router();
const FIELDS = ['sampleNo', 'receivedDate', 'receivedTime', 'sampleName', 'productionDate', 'batchNo', 'aiMain', 'aiSub', 'density', 'slipNo', 'analyzedDate', 'analyst', 'note', 'manufacturer', 'seller'];

router.get('/', async (_req, res) => {
  try {
    const docs = await LabSummaryGap.find().lean();
    // ข้อมูลรุ่นเก่าเก็บแค่ commonName → แปลงเป็น values.sampleName ให้ยังแสดงอยู่
    res.json(docs.map((d) => ({ sortKey: d.sortKey, values: d.values || (d.commonName ? { sampleName: d.commonName } : {}) })));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PUT /:sortKey { values } — แทนที่ทั้งชุด; ทุกช่องว่าง = ลบแถว
router.put('/:sortKey', async (req, res) => {
  try {
    const sortKey = Number(req.params.sortKey);
    if (!Number.isInteger(sortKey) || sortKey <= 0) return res.status(400).json({ message: 'invalid sortKey' });
    const input = (req.body && typeof req.body.values === 'object' && req.body.values) || {};
    const values = {};
    for (const f of FIELDS) {
      const v = String(input[f] ?? '').trim().slice(0, 300);
      if (v) values[f] = v;
    }
    if (!Object.keys(values).length) {
      await LabSummaryGap.deleteOne({ sortKey });
      return res.json({ sortKey, values });
    }
    const updatedBy = String((req.user && (req.user.name || req.user.username)) || '');
    await LabSummaryGap.updateOne({ sortKey }, { $set: { values, updatedBy } }, { upsert: true });
    res.json({ sortKey, values });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
