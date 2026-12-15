// สร้าง parameter "ช่วง Control" จากช่วงเดิมที่เคย hardcode (src/lib/aiCalculation.ts CONTROL_RANGES)
// มีอยู่แล้ว = ไม่แตะ (กันทับค่าที่ผู้ใช้แก้ไว้). run: node server/scripts/seed-control-ranges.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const Parameter = require('../models/Parameter');

const NAME = 'ช่วง Control';
const RANGES = {
  ACETOCHLOR: [49.51, 52.6], AMETRYN: [42.58, 46.27], ANILOFOS: [30.41, 33.33],
  BIFENTHRIN: [10.89, 11.34], BROMADIOLONE: [0.24692, 0.27363], BUTACHLOR: [53.71, 60.9],
  CARTAP: [3.62, 4.51], 'CARTAP HCL': [3.62, 4.51], 'CARTAP HYDROCHLORIDE': [3.62, 4.51],
  CYPERMETHRIN: [10.81, 13.09], FENOBUCARB: [49.51, 52.6], FIPRONIL: [4.68, 5.08],
  'GLUFOSINATE-AMMONIUM': [14.32, 14.82], GLYPHOSATE: [28.92, 32.39],
  OMETHOATE: [46.46, 50.85], OXADIAZON: [25.6, 27.53], PROPANIL: [34.1, 35.83],
};

(async () => {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/LIS-DB');
  if (await Parameter.exists({ name: NAME })) {
    console.log('มีอยู่แล้ว ไม่แก้');
  } else {
    await Parameter.create({
      name: NAME, scope: 'lab', applyAll: true,
      valueFields: [{
        label: 'ช่วง Control', type: 'float', unit: '%', substanceMode: true,
        substanceStandards: Object.entries(RANGES).map(([substance, [value, value2]]) => ({ substance, operator: 'between', value, value2 })),
      }],
    });
    console.log('สร้างแล้ว', Object.keys(RANGES).length, 'สาร');
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
