function normalizeSamplePart(part) {
  const value = String(part ?? '').replace(/\s+/g, ' ').trim();
  return ['ทั่วไป/รวม', 'ทั่วไป', 'รวม'].includes(value) ? '' : value;
}

function sampleIdentityKey(item) {
  const batch = String(item?.batchNo ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  const group = String(item?.labelGroup ?? '').trim();
  return `${batch}|${normalizeSamplePart(item?.part)}${group ? `|#${group}` : ''}`;
}

module.exports = { sampleIdentityKey };
