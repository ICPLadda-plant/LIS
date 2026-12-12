'use strict';

const { normalizeRoles } = require('./roles');
const { parseGroupKey } = require('./assignmentStart');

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

function canWriteLabResult(user, petition, item) {
  if (isLabAssignHead(user)) return true;
  if (!normalizeRoles(user).includes('lab-analyze')) return false;
  const entries = itemAssignmentEntries(petition, item);
  return entries.length ? entries.some((entry) => sameUser(entry, user)) : sameUser(petition?.assignedTo, user);
}

module.exports = { isLabAssignHead, canWriteLabResult, itemAssignmentEntries };
