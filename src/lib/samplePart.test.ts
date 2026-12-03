import { describe, it, expect } from 'vitest';
import { nameWithSamplePart } from './samplePart';

describe('nameWithSamplePart', () => {
  it('ต่อส่วน บน/กลาง/ล่าง ท้ายชื่อสาร', () => {
    expect(nameWithSamplePart('CLOMAZONE 12%', 'บน')).toBe('CLOMAZONE 12% (บน)');
    expect(nameWithSamplePart('CLOMAZONE 12%', 'ล่าง')).toBe('CLOMAZONE 12% (ล่าง)');
  });
  it('ทั่วไป/รวม หรือไม่ระบุ ไม่ต่อท้าย', () => {
    expect(nameWithSamplePart('X', 'ทั่วไป/รวม')).toBe('X');
    expect(nameWithSamplePart('X', 'ทั่วไป')).toBe('X');
    expect(nameWithSamplePart('X', '')).toBe('X');
    expect(nameWithSamplePart('X', undefined)).toBe('X');
  });
});
