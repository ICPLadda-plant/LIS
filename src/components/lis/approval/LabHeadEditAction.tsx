import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import ItemDecisionDialog from "@/components/lis/approval/ItemDecisionDialog";
import { api } from "@/lib/api";
import { normalizeRoles } from "@/lib/roles";
import { useAuth } from "@/hooks/useAuth";
import type { Petition } from "@/types/petition.types";

/**
 * หัวหน้า Lab แก้ไขผล Lab ได้ทุกช่วง (หลังออกผล / หลัง Final Result) — ต้องระบุเหตุผล ระบบเก็บ log
 * และรายการที่แก้ถือว่าอนุมัติแล้ว (server: lab-result-action). กดแล้วไปแก้ค่าที่หน้าบันทึกผล Lab
 */
export default function LabHeadEditAction({ petition }: { petition: Petition }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [open, setOpen] = useState<string | false>(false);
  const isLabHead = normalizeRoles(user).some((role) => role === "admin" || role === "lab-head");
  const completedSlips = petition.labCompletedSlips ?? [];
  if (!isLabHead || (!petition.labCompletedAt && !completedSlips.length) || petition.status === "rejected") return null;

  const editPath = (slip?: string) => `/lab-testing/${petition._id}${slip ? `?slip=${encodeURIComponent(slip)}` : ""}`;
  if (petition.labEditSession) {
    return (
      <Button variant="primary-outline" className="gap-2" onClick={() => navigate(editPath(petition.labEditSession?.slip))}>
        <Pencil className="h-4 w-4" /> ไปหน้าแก้ไขผล Lab
      </Button>
    );
  }

  return (
    <>
      {completedSlips.length ? completedSlips.map((entry) => (
        <Button key={entry.slip} variant="primary-outline" className="gap-2" onClick={() => setOpen(entry.slip)}>
          <Pencil className="h-4 w-4" /> แก้ไขผล {entry.slip}
        </Button>
      )) : <Button variant="primary-outline" className="gap-2" onClick={() => setOpen("legacy")}>
        <Pencil className="h-4 w-4" /> แก้ไขผล (หัวหน้า Lab)
      </Button>}
      <ItemDecisionDialog
        open={!!open}
        onOpenChange={(next) => !next && setOpen(false)}
        title="แก้ไขผล Lab"
        description="ระบุเหตุผลที่ต้องแก้ไขผล ระบบจะเก็บค่าเดิมและเหตุผลไว้ในประวัติ รายการที่แก้จะถือว่าอนุมัติแล้ว"
        confirmLabel="เริ่มแก้ไข"
        onConfirm={async (reason) => {
          try {
            const entry = completedSlips.find((item) => item.slip === open);
            await api.labResultAction(petition._id, "edit-start", reason, entry ? { slip: entry.slip, itemSeqs: entry.itemSeqs } : undefined);
            toast.success("เปิดแก้ไขผล Lab แล้ว");
            navigate(editPath(entry?.slip));
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "เปิดแก้ไขไม่สำเร็จ");
            throw error;
          }
        }}
      />
    </>
  );
}
