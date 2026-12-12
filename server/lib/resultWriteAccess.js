'use strict';

const { normalizeRoles } = require('./roles');
const { assignmentKeyCovers, parseGroupKey } = require('./assignmentStart');

function isLabAssignHead(user) {
  return normalizeRoles(user).some((role) => role === 'admin' || role === 'lab-head');
}

function sameUser(holder, user) {
  return Boolean((user?.employeeId && holder?.employeeId === user.employeeId)
    || (!user?.employeeId && user?.name && holder?.name === user.name));
}

function itemAssignmentEntries(petition, item) {
  const base = `${String(item?.sampleName || '').trim().toLowerCase()}||${String(item?.commonName || '').trim().toLowerCase()}`;
  return (petition?.substanceAssignments || []).filter((entry) => parseGroupKey(entry.groupKey).base === base);
}

function isValidLabResultGroup(petition, item, groupKey) {
  const entries = itemAssignmentEntries(petition, item);
  if (!entries.length) return !groupKey;
  if (!groupKey) return false;
  return entries.some((entry) => entry.groupKey === groupKey);
}

function canWriteLabResult(user, petition, item, groupKey) {
  if (!isValidLabResultGroup(petition, item, groupKey)) return false;
  if (isLabAssignHead(user)) return true;
  if (!normalizeRoles(user).includes('lab-analyze')) return false;
  const entries = itemAssignmentEntries(petition, item);
  if (!entries.length) return sameUser(petition?.assignedTo, user);
  if (!groupKey || parseGroupKey(groupKey).base !== parseGroupKey(entries[0].groupKey).base) return false;
  return entries.some((entry) => sameUser(entry, user) && assignmentKeyCovers(entry.groupKey, groupKey));
}

module.exports = { isLabAssignHead, canWriteLabResult, itemAssignmentEntries, isValidLabResultGroup };
