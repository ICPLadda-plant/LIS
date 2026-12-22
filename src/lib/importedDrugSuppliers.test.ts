import { describe, expect, it } from "vitest";
import { suppliersFor } from "./importedDrugSuppliers";

describe("suppliersFor", () => {
  it("จับคู่ชื่อสามัญโดยไม่สนตัวพิมพ์และช่องว่าง", () => {
    expect(suppliersFor("abamectin 1.8 % w/v EC")).toEqual({ seller: ["Hebei Veyong Bio-chemical CO.,LTD."], manufacturer: ["Hebei Veyong Bio-chemical CO.,LTD."] });
    expect(suppliersFor("ACETAMIPRID 20% SP").manufacturer).toEqual(["Jiangsu Fengshan Group Co.,LTD."]);
    expect(suppliersFor("ไม่มีในไฟล์")).toEqual({ seller: [], manufacturer: [] });
    expect(suppliersFor("Glufosinate-Ammonium 95% TC").seller).toEqual(["INTER MONGOLIA MIRACULOUS CROP SCIENCE CO.,LTD", "Yongong Biosciences CO:LTD"]);
  });
});
