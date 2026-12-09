const {
  getTenantSettingsInternal,
  getTenantStaff,
  getServiceInfo,
  getTenantAppointments,
  getTenantBlocks,
  parseBlockRecord
} = require('./data-access');
const {
  getBrazilNow,
  toMins,
  toEndMins,
  toTimeStr,
  hasValidLunch,
  isInactiveAppointmentStatus,
  DEFAULT_WORKING_HOURS
} = require('./utils');

async function computeSlots({ tenantId, date, duration, staffId, includeAllState, serviceId }) {
  const totalDuration = parseInt(duration, 10) || 60;
  const settings = (await getTenantSettingsInternal(tenantId)) || {
    workingHours: DEFAULT_WORKING_HOURS,
    bufferMinutes: 0
  };

  const dateObj = new Date(`${date}T00:00:00`);
  const dayOfWeek = dateObj.getDay();
  let dayConfig = settings.workingHours && settings.workingHours[dayOfWeek];

  const staffList = await getTenantStaff(tenantId);
  let staffUnavailable = false;
  const effectiveStaffId = staffId && staffId !== 'all' ? staffId : '';
  if (effectiveStaffId) {
    const staffMember = (staffList || []).find((s) => s.id === effectiveStaffId);
    if (!staffMember || staffMember.active === false) {
      staffUnavailable = true;
    } else {
      const isCustom = Boolean(staffMember.customHoursEnabled);
      const sWh = staffMember.workingHours;
      if (isCustom && sWh && sWh[dayOfWeek]) {
        dayConfig = sWh[dayOfWeek];
      }
    }
  }

  if (staffUnavailable) {
    if (includeAllState === 'true') {
      return {
        date,
        isFullDayBlocked: false,
        fullDayBlocked: false,
        fullDayBlockId: null,
        dayActive: false,
        slots: []
      };
    }
    return [];
  }

  // Regras sazonais / dias especiais por procedimento
  if (serviceId) {
    try {
      const srvInfo = await getServiceInfo(tenantId, serviceId);
      if (srvInfo && srvInfo.found && srvInfo.dateRangeEnabled && srvInfo.specialDaysEnabled) {
        const inRange = (!srvInfo.startDate || date >= srvInfo.startDate) && (!srvInfo.endDate || date <= srvInfo.endDate);
        if (inRange) {
          const mode = srvInfo.specialDaysMode || 'all';
          const list =
            Array.isArray(srvInfo.specialDaysList) && srvInfo.specialDaysList.length > 0
              ? srvInfo.specialDaysList
              : [0, 1, 2, 3, 4, 5, 6];
          if (mode === 'all' || list.includes(dayOfWeek)) {
            const startH = srvInfo.specialDaysStart || (dayConfig && dayConfig.start) || '08:30';
            const endH = srvInfo.specialDaysEnd || (dayConfig && dayConfig.end) || '19:00';
            const lunchS = dayConfig ? dayConfig.lunchStart || '' : '12:30';
            const lunchE = dayConfig ? dayConfig.lunchEnd || '' : '13:30';
            dayConfig = {
              active: true,
              start: startH,
              end: endH,
              lunchStart: lunchS,
              lunchEnd: lunchE
            };
          }
        }
      }
    } catch (srvErr) {
      console.warn('[computeSlots] Erro ao carregar dados do procedimento especial:', srvErr.message);
    }
  }

  const buffer = Number(settings.bufferMinutes || 0);
  const { now, todayStr, currentMins } = getBrazilNow();

  const [appointments, rawBlocks] = await Promise.all([
    getTenantAppointments(tenantId, { date, activeOnly: true }),
    getTenantBlocks(tenantId, { date })
  ]);

  const blocks = rawBlocks
    .map((b) => parseBlockRecord(b, staffList))
    .filter((b) => {
      if (!b) return false;
      if (effectiveStaffId) {
        return !b.staffId || b.staffId === effectiveStaffId;
      }
      return !b.staffId;
    });

  const extraSlotBlocks = blocks.filter((b) => b.reason && b.reason.startsWith('[EXTRA]'));
  const singleExcludedBlocks = blocks.filter((b) => b.reason && b.reason.startsWith('[SLOT_OFF]'));
  const rangeBlocks = blocks.filter(
    (b) => !b.reason || (!b.reason.startsWith('[EXTRA]') && !b.reason.startsWith('[SLOT_OFF]'))
  );

  const activeAppointments = appointments.filter((apt) => {
    if (apt.date !== date) return false;
    if (isInactiveAppointmentStatus(apt.status)) return false;
    if (apt.status === 'pending_pix' && apt.expiresAt) {
      if (new Date(apt.expiresAt) < now) return false;
    }
    if (effectiveStaffId && apt.staffId && apt.staffId !== effectiveStaffId) {
      return false;
    }
    return true;
  });

  const fullDayBlockObj = rangeBlocks.find(
    (b) => b.startTime === '00:00' && (b.endTime === '23:59' || b.endTime === '23:50')
  );
  const isFullDayBlocked = Boolean(fullDayBlockObj);

  const candidateTimesMap = new Map();

  if (dayConfig && dayConfig.active && !isFullDayBlocked) {
    const dayStart = toMins(dayConfig.start || '08:00');
    const dayEnd = toEndMins(dayConfig.end || '18:00', dayStart);

    const shifts = [];
    if (hasValidLunch(dayConfig)) {
      const lStart = toMins(dayConfig.lunchStart);
      const lEnd = toMins(dayConfig.lunchEnd);
      if (dayStart < lStart) shifts.push({ start: dayStart, end: lStart });
      if (lEnd < dayEnd) shifts.push({ start: lEnd, end: dayEnd });
    } else {
      shifts.push({ start: dayStart, end: dayEnd });
    }

    let blockStep = 60;
    if (includeAllState === 'true') {
      blockStep = 30;
    } else if (totalDuration >= 120) {
      blockStep = 120;
    } else if (totalDuration >= 90) {
      blockStep = 90;
    } else if (totalDuration >= 50) {
      blockStep = 60;
    } else {
      blockStep = 30;
    }

    for (const shift of shifts) {
      for (let time = shift.start; time + totalDuration <= shift.end; time += blockStep) {
        candidateTimesMap.set(time, { timeStr: toTimeStr(time), isExtra: false });
      }
    }
  }

  extraSlotBlocks.forEach((ext) => {
    const tMins = toMins(ext.startTime);
    candidateTimesMap.set(tMins, { timeStr: toTimeStr(tMins), isExtra: true, extraBlockId: ext.id });
  });

  const sortedCandidateMins = Array.from(candidateTimesMap.keys()).sort((a, b) => a - b);
  const availableSlots = [];
  const allDaySlotsDetailed = [];

  for (const slotStart of sortedCandidateMins) {
    const info = candidateTimesMap.get(slotStart);
    const slotEnd = slotStart + totalDuration;
    let statusReason = 'available';
    let blockingEntity = null;

    if (!info.isExtra) {
      if (hasValidLunch(dayConfig)) {
        const lStart = toMins(dayConfig.lunchStart);
        const lEnd = toMins(dayConfig.lunchEnd);
        if (slotStart < lEnd && slotEnd > lStart) {
          statusReason = 'lunch';
        }
      }

      if (statusReason === 'available') {
        const singleOff = singleExcludedBlocks.find((b) => toMins(b.startTime) === slotStart);
        if (singleOff) {
          statusReason = 'excluded';
          blockingEntity = singleOff;
        } else {
          const singleOffOverlap = singleExcludedBlocks.find((b) => {
            const bStart = toMins(b.startTime);
            const bEnd = toMins(b.endTime || b.startTime) + 30;
            return slotStart < bEnd && slotEnd > bStart;
          });
          if (singleOffOverlap) {
            statusReason = 'blocked';
            blockingEntity = singleOffOverlap;
          }
        }
      }

      if (statusReason === 'available') {
        for (const blk of rangeBlocks) {
          const bStart = toMins(blk.startTime || '00:00');
          const bEnd = toEndMins(blk.endTime || '23:59', bStart);
          if (slotStart < bEnd && slotEnd > bStart) {
            statusReason = 'blocked';
            blockingEntity = blk;
            break;
          }
        }
      }
    }

    if (statusReason === 'available') {
      for (const apt of activeAppointments) {
        const aStart = toMins(apt.time);
        const aEnd = aStart + (apt.duration || 60) + (info.isExtra ? 0 : buffer);
        const checkEnd = info.isExtra ? slotStart + 30 : slotEnd;
        if (slotStart < aEnd && checkEnd > aStart) {
          statusReason = 'booked';
          blockingEntity = apt;
          break;
        }
      }
    }

    if (statusReason !== 'lunch') {
      allDaySlotsDetailed.push({
        time: info.timeStr,
        period: slotStart < 720 ? 'morning' : slotStart < 1080 ? 'afternoon' : 'evening',
        status: statusReason,
        isExtra: info.isExtra,
        extraBlockId: info.extraBlockId || null,
        blockId: blockingEntity && statusReason !== 'booked' ? blockingEntity.id : null,
        blockStaffId: blockingEntity && statusReason !== 'booked' ? blockingEntity.staffId || null : null,
        reason: blockingEntity && statusReason !== 'booked' ? blockingEntity.reason || null : null,
        appointmentId: blockingEntity && statusReason === 'booked' ? blockingEntity.id : null,
        clientName: blockingEntity && statusReason === 'booked' ? blockingEntity.clientName : null
      });
    }

    if (statusReason !== 'available') continue;

    if (date === todayStr && !includeAllState) {
      if (slotStart < currentMins + 15) continue;
    }

    availableSlots.push({
      time: info.timeStr,
      period: slotStart < 720 ? 'morning' : slotStart < 1080 ? 'afternoon' : 'evening',
      isExtra: info.isExtra
    });
  }

  if (includeAllState === 'true') {
    return {
      date,
      isFullDayBlocked,
      fullDayBlocked: isFullDayBlocked,
      fullDayBlockId: fullDayBlockObj ? fullDayBlockObj.id : null,
      dayActive: Boolean(dayConfig && dayConfig.active),
      slots: allDaySlotsDetailed
    };
  }

  return availableSlots;
}

async function findAppointmentConflict({ tenantId, date, time, duration, staffId, excludeId = null }) {
  const start = toMins(time);
  const end = start + Number(duration || 60);
  const now = new Date();
  const list = await getTenantAppointments(tenantId, { date, activeOnly: true });

  return (
    list.find((a) => {
      if (excludeId && a.id === excludeId) return false;
      if (isInactiveAppointmentStatus(a.status)) return false;
      if (a.status === 'pending_pix' && a.expiresAt && new Date(a.expiresAt) < now) return false;
      if (staffId && a.staffId && a.staffId !== staffId) return false;
      const aStart = toMins(a.time);
      const aEnd = aStart + Number(a.duration || 60);
      return start < aEnd && end > aStart;
    }) || null
  );
}

module.exports = {
  computeSlots,
  findAppointmentConflict
};
