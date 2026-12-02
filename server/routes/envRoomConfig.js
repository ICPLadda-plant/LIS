const express = require('express');
const router = express.Router();
const EnvRoomConfig = require('../models/EnvRoomConfig');

// Mirror of src/lib/dailyCheckEnv.ts ENV_ROOMS defaults (boardId default = slug demo).
const ROOM_DEFAULTS = [
  { slug: 'balance',     boardId: 'balance',     tempMin: 20, tempMax: 30, humidityMin: 40, humidityMax: 80 },
  { slug: 'sample-prep', boardId: 'sample-prep', tempMin: 20, tempMax: 30, humidityMin: 40, humidityMax: 80 },
  { slug: 'analysis',    boardId: 'analysis',    tempMin: 20, tempMax: 30, humidityMin: 40, humidityMax: 80 },
];
const ALLOWED_SLUGS = ROOM_DEFAULTS.map((r) => r.slug);

function pick(doc) {
  return {
    slug: doc.slug,
    boardId: doc.boardId || '',
    tempMin: doc.tempMin,
    tempMax: doc.tempMax,
    humidityMin: doc.humidityMin ?? 0,
    humidityMax: doc.humidityMax,
  };
}

// Validate thresholds; mirrors validateEnvRoomConfig on the client. Returns
// an error string or null.
function validate(body) {
  const { tempMin, tempMax, humidityMin, humidityMax } = body;
  for (const [field, v] of [['tempMin', tempMin], ['tempMax', tempMax], ['humidityMin', humidityMin], ['humidityMax', humidityMax]]) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return `${field} ต้องเป็นตัวเลข`;
  }
  if (tempMin > tempMax) return 'อุณหภูมิต่ำสุดต้องไม่เกินสูงสุด';
  if (humidityMax <= 0) return 'ความชื้นสูงสุดต้องมากกว่า 0';
  if (humidityMin < 0 || humidityMin > humidityMax) return 'ความชื้นต่ำสุดต้องอยู่ระหว่าง 0 ถึงความชื้นสูงสุด';
  return null;
}

// GET /api/env-room-config — always returns all 3 rooms (DB doc or default).
router.get('/', async (req, res) => {
  try {
    const docs = await EnvRoomConfig.find().lean();
    const bySlug = new Map(docs.map((d) => [d.slug, d]));
    const data = ROOM_DEFAULTS.map((def) => {
      const d = bySlug.get(def.slug);
      return d ? pick(d) : { ...def };
    });
    res.json({ data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/env-room-config/:slug — upsert one room's board + thresholds.
router.put('/:slug', async (req, res) => {
  try {
    const { slug } = req.params;
    if (!ALLOWED_SLUGS.includes(slug)) {
      return res.status(400).json({ error: 'slug ไม่ถูกต้อง' });
    }
    const err = validate(req.body || {});
    if (err) return res.status(400).json({ error: err });

    const { boardId, tempMin, tempMax, humidityMin, humidityMax } = req.body;
    const doc = await EnvRoomConfig.findOneAndUpdate(
      { slug },
      { slug, boardId: typeof boardId === 'string' ? boardId : '', tempMin, tempMax, humidityMin, humidityMax },
      { new: true, upsert: true },
    ).lean();

    res.json({ data: pick(doc) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
