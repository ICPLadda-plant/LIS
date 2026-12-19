const { slipSetState } = require('./slipSetState');

const set = { key: 'B|2', labels: ['L318/69'], itemSeqs: [2] };

describe('slipSetState', () => {
  it('คำร้องเก่า fallback ฟิลด์เดิม', () => {
    const p = { assignedTo: { name: 'A', acceptedAt: '2026-12-18' }, conclusionNote: 'x', items: [] };
    const s = slipSetState(p, { key: '', labels: [], itemSeqs: [] });
    expect(s.assignee.name).toBe('A');
    expect(s.conclusionNote).toBe('x');
  });
  it('งานพ่วง: ชุดที่รับหลังเริ่มงานยังไม่นับว่าเริ่ม, รายชุดชนะ', () => {
    const p = { assignedTo: { name: 'A', acceptedAt: '2026-12-18' }, labelReceipts: [{ key: 'B|2', side: 'lab', receivedAt: '2026-12-19' }] };
    expect(slipSetState(p, set).assignee.carriedOver).toBe(true);
    p.slipStates = [{ key: 'B|2', assignee: { name: 'B' } }];
    expect(slipSetState(p, set).assignee.name).toBe('B');
  });
});
