import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ResponsiveDataTable, type ResponsiveDataTableColumn } from "./ResponsiveDataTable";

type Row = { id: string };

const columns: ResponsiveDataTableColumn<Row>[] = [
  { key: "title", header: "คำร้อง", card: "title", cell: (r) => r.id },
  { key: "action", header: "การดำเนินการ", card: "actions", cell: () => <button>เข้าตรวจ</button> },
];

// บั๊ก: แถวที่เนื้อหายาวดันคอลัมน์ปุ่มคำสั่งเลยขอบขวา ผู้ใช้เลื่อนไม่เป็นจึงดูเหมือนไม่มีปุ่ม
// ปุ่มคำสั่งต้อง sticky ขวาสุดบน desktop เหมือนที่ทำไว้แล้วบน tablet
it("ปุ่มคำสั่ง (card: actions) sticky ขวาสุดบน desktop ด้วย ไม่ใช่แค่ tablet", () => {
  render(
    <ResponsiveDataTable
      columns={columns}
      data={[{ id: "P-1" }]}
      rowKey={(r) => r.id}
      band="desktop"
    />,
  );
  const cell = screen.getByText("เข้าตรวจ").closest("td");
  expect(cell?.className).toMatch(/sticky right-0/);
});
