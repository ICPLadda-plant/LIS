import { describe, expect, it } from "vitest";
import { labRunNoForItem } from "@/lib/labReport";
import type { Petition, PetitionItem } from "@/types/petition.types";

describe("labRunNoForItem", () => {
  // P-2612-0121: ป้าย -510 รับวันที่ 16 ได้ลำดับ 07, ป้าย -512 ยังไม่รับ ต้องไม่ได้ 07 ตาม
  const petition = {
    labDailyRunNo: "07",
    labelReceipts: [{ key: "B-510|", side: "lab", receivedAt: "2026-12-16T04:23:32Z" }],
  } as unknown as Petition;
  const item = (batchNo: string) => ({ seq: 1, batchNo }) as unknown as PetitionItem;

  it("ป้ายที่ยังไม่รับไม่ยืมเลขของป้ายอื่น", () => {
    expect(labRunNoForItem(petition, item("B-512"))).toBe("");
  });

  it("คำร้องที่ไม่ได้รับแยกป้ายยังใช้เลขระดับคำร้อง", () => {
    expect(labRunNoForItem({ labDailyRunNo: "03" } as Petition, item("B-512"))).toBe("03");
  });
});
