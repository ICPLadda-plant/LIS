import { describe, expect, it } from 'vitest';
import type { Petition } from '@/types/petition.types';
import { isLabRecheckOpenForReassign } from './receiveStatus';

const base = { status: 'inProgress', labRecheckRequestedAt: '2026-12-03T01:00:00Z', labApprovedAt: null, labRecheckCount: 1 } as unknown as Petition & { labRecheckCount: number };

describe('isLabRecheckOpenForReassign (mirror server)', () => {
  it('เปิดเมื่อสั่ง Re-check แล้วยังไม่มีใครเริ่มหลังเวลาสั่ง', () => {
    expect(isLabRecheckOpenForReassign({ ...base, assignedTo: { employeeId: 'E', name: 'A', acceptedAt: '2026-12-02T01:00:00Z' } } as never)).toBe(true);
  });
  it('ปิดเมื่อผู้รับรอบใหม่เริ่มแล้ว / ไม่มี labRecheckCount', () => {
    expect(isLabRecheckOpenForReassign({ ...base, substanceAssignments: [{ groupKey: 'k', employeeId: 'E', name: 'A', acceptedAt: '2026-12-03T02:00:00Z' }] } as never)).toBe(false);
    expect(isLabRecheckOpenForReassign({ ...base, labRecheckCount: 0 } as never)).toBe(false);
  });
});
