import { describe, expect, it } from 'vitest';
import { mergeSheets } from './ChemReportTodayDialog';
import type { ChemReportSheet } from '@/lib/chemAnalysisReport';

const sheet = (sentAt?: string, sentDate = '', sentTime = ''): ChemReportSheet => ({
  customer: { recipientName: '', department: '', sampleName: 'ยา', sampleCount: '1', submissionNo: '', sentAt, sentDate, sentTime, importDate: '', batchNo: '', testRound: '', importedFrom: '' },
  lab: { sampleNo: '', reportDate: '', samples: [], criteria: '', analystName: '', labHeadName: '' },
  qc: { remark: '', qcHeadName: '' },
});

describe('mergeSheets', () => {
  it('Today ใช้วันและเวลาจาก scan เก่าสุดเหตุการณ์เดียวกัน', () => {
    const [merged] = mergeSheets([
      sheet('2026-12-15T17:05:00Z', '16/12/2569', '00.05 น.'),
      sheet('2026-12-15T16:55:00Z', '15/12/2569', '23.55 น.'),
    ]);
    expect(merged.customer).toMatchObject({ sentAt: '2026-12-15T16:55:00Z', sentDate: '15/12/2569', sentTime: '23.55 น.' });
  });

  it('ไม่มี scan ให้ว่างทั้งวันและเวลา', () => {
    const [merged] = mergeSheets([sheet(), sheet()]);
    expect(merged.customer).toMatchObject({ sentDate: '', sentTime: '' });
  });
});
