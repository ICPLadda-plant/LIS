const express = require('express');
const router = express.Router();
const EnvCheck = require('../models/EnvCheck');
const EnvHoliday = require('../models/EnvHoliday');
const { getDailyCheckPeriod, isDailyCheckPeriod } = require('../lib/dailyCheckPeriod');

const todayStr = () => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const evalTemp = (t, min, max) => (t >= min && t <= max ? 'pass' : 'fail');
const evalHum = (h, min, max) => (h >= min && h <= max ? 'pass' : 'fail');

// GET /api/env-checks
// Query: ?date=YYYY-MM-DD|all | ?from=&to= | ?room= | ?status=pass|fail ; default today
router.get('/', async (req, res) => {
  try {
    const { date, from, to, room, status, period } = req.query;
    const q = {};
    if (from || to) {
      q.date = {};
      if (from) q.date.$gte = String(from);
      if (to) q.date.$lte = String(to);
    } else if (date === 'all') {
      // no date filter
    } else {
      q.date = date ? String(date) : todayStr();
    }
    if (room) q.room = String(room);
    if (status) q.status = String(status);
    if (period) q.period = String(period);

    const records = await EnvCheck.find(q).sort({ checkedAt: -1 }).lean();
    res.json({ data: records });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/env-checks
router.post('/', async (req, res) => {
  try {
    const {
      room, roomName, temperature, humidity,
      tempMin, tempMax, humidityMin = 0, humidityMax,
      note, recorder, recorderId, recorderEmail,
    } = req.body;

    if (!room || !roomName) {
      return res.status(400).json({ error: 'room และ roomName ต้องระบุ' });
    }
    if (typeof temperature !== 'number' || typeof humidity !== 'number') {
      return res.status(400).json({ error: 'temperature และ humidity ต้องเป็นตัวเลข' });
    }
    if ([tempMin, tempMax, humidityMin, humidityMax].some((v) => typeof v !== 'number')) {
      return res.status(400).json({ error: 'เกณฑ์ tempMin/tempMax/humidityMin/humidityMax ต้องเป็นตัวเลข' });
    }
    if (!recorder || !String(recorder).trim()) {
      return res.status(400).json({ error: 'recorder ต้องระบุ' });
    }

    const tempStatus = evalTemp(temperature, tempMin, tempMax);
    const humidityStatus = evalHum(humidity, humidityMin, humidityMax);
    const status = (tempStatus === 'pass' && humidityStatus === 'pass') ? 'pass' : 'fail';
    if (status === 'fail') {
      return res.status(400).json({ error: 'ค่าเกินเกณฑ์ ไม่สามารถบันทึกได้' });
    }
    const now = new Date();
    const period = getDailyCheckPeriod(now);
    if (!period) {
      return res.status(400).json({ error: 'Daily Check บันทึกได้เฉพาะช่วงเช้า 08:00-12:00 หรือบ่าย 13:00-17:00' });
    }

    const created = await EnvCheck.create({
      room, roomName, temperature, humidity,
      tempMin, tempMax, humidityMin, humidityMax,
      tempStatus, humidityStatus, status,
      note: note ? String(note) : '',
      recorder: String(recorder).trim(),
      recorderId: recorderId || '',
      recorderEmail: recorderEmail || '',
      date: todayStr(),
      period,
      checkedAt: now,
    });

    res.status(201).json({ data: created });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET /api/env-checks/summary/today
// GET /api/env-checks/holidays?room=&date= | ?from=&to=
router.get('/holidays', async (req, res) => {
  try {
    const { room, date, from, to } = req.query;
    const q = {};
    if (room) q.room = String(room);
    if (date) q.date = String(date);
    else if (from || to) {
      q.date = {};
      if (from) q.date.$gte = String(from);
      if (to) q.date.$lte = String(to);
    }
    res.json({ data: await EnvHoliday.find(q).sort({ date: 1 }).lean() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/env-checks/holidays — 1 ห้อง/1 วัน บันทึกซ้ำ = แก้เหตุผล
router.post('/holidays', async (req, res) => {
  try {
    const { room, date, reason, recorder, recorderId } = req.body;
    if (!room || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) {
      return res.status(400).json({ error: 'room และ date (YYYY-MM-DD) ต้องระบุ' });
    }
    if (!reason || !String(reason).trim()) return res.status(400).json({ error: 'กรุณาระบุเหตุผล' });
    if (!recorder || !String(recorder).trim()) return res.status(400).json({ error: 'recorder ต้องระบุ' });
    const saved = await EnvHoliday.findOneAndUpdate(
      { room: String(room), date: String(date) },
      { reason: String(reason).trim(), recorder: String(recorder).trim(), recorderId: recorderId || '' },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    );
    res.status(201).json({ data: saved });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// DELETE /api/env-checks/holidays/:id — ยกเลิกวันหยุด
router.delete('/holidays/:id', async (req, res) => {
  try {
    await EnvHoliday.findByIdAndDelete(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/summary/today', async (req, res) => {
  try {
    const date = todayStr();
    const records = await EnvCheck.find({ date }).lean();
    const roomRecords = records.map(r => ({
      room: r.room,
      checkedAt: r.checkedAt,
      period: isDailyCheckPeriod(r.period) ? r.period : getDailyCheckPeriod(r.checkedAt),
    }));
    const rooms = [...new Set(roomRecords.map(r => r.room).filter(Boolean))];
    res.json({
      data: {
        date,
        count: records.length,
        rooms,
        roomRecords,
        allPass: records.length > 0 && records.every(r => r.status === 'pass'),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
