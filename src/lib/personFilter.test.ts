import { describe, expect, it } from 'vitest';
import { mergePersonOptions, PERSON_NONE } from './personFilter';

describe('mergePersonOptions', () => {
  it('รวมรายชื่อ server + ที่โหลด ไม่ซ้ำ เรียงไทย', () => {
    expect(mergePersonOptions({ names: ['สมชาย', 'อนันต์'], hasNone: false }, { names: ['กมล', 'สมชาย'], hasNone: false }))
      .toEqual({ names: ['กมล', 'สมชาย', 'อนันต์'], hasNone: false });
  });
  it('คงคนที่เลือกไว้แม้ไม่มีในรายชื่อแล้ว และ hasNone เมื่อเลือกยังไม่มีผู้รับ', () => {
    expect(mergePersonOptions(undefined, { names: [], hasNone: false }, 'ประยุทธ').names).toEqual(['ประยุทธ']);
    expect(mergePersonOptions(undefined, { names: [], hasNone: false }, PERSON_NONE)).toEqual({ names: [], hasNone: true });
  });
});
