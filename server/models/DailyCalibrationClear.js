const mongoose = require("mongoose");

// การกด "ล้างค่า" ค่าประจำวัน (%AI) — ค่าที่ถูกล้างใช้ครั้งนั้นพอ ไม่เติมให้ก้อนอื่น/เครื่องอื่น/ผู้ใช้อื่นอีก
// substance = drugKey ของสาร ('' = ค่ารวม r / Mid-level / CCS Conc.)
const dailyCalibrationClearSchema = new mongoose.Schema(
  {
    label: { type: String, required: true },
    substance: { type: String, default: "" },
    value: { type: String, required: true },
    clearedAt: { type: Date, required: true, index: true },
    clearedBy: { type: String },
    petitionId: { type: String },
    itemSeq: { type: Number },
  },
  { collection: "dailycalibrationclears" },
);

module.exports = mongoose.models.DailyCalibrationClear || mongoose.model("DailyCalibrationClear", dailyCalibrationClearSchema);
