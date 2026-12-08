const mongoose = require('mongoose');
const FeePayment = require('../models/FeePayment');
const Student = require('../models/Student');
const FeeRecord = require('../models/FeeRecord');
const MonthlyFee = require('../models/MonthlyFee');
const { generateReceiptNo } = require('../utils/serialNoGenerator');
const asyncHandler = require('../utils/asyncHandler');

const FEE_STUDENT_POPULATE_FIELDS =
  'serialNo firstName lastName fatherName address apaarId class section category usesTransport transportFee transportRoute rollNo';

const runWithOptionalTransaction = async (workFn) => {
  let session = null;
  try {
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      result = await workFn(session);
    });
    return result;
  } catch (err) {
    const msg = err?.message || '';
    if (
      err?.code === 20 ||
      err?.codeName === 'IllegalOperation' ||
      /Transaction numbers are only allowed on a replica set/i.test(msg)
    ) {
      return await workFn(null);
    }
    throw err;
  } finally {
    if (session) {
      await session.endSession().catch(() => {});
    }
  }
};

// Escape special regex characters to prevent ReDoS attacks
const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const MONTH_NAMES = [
  'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December', 'January', 'February', 'March'
];

const CLASS_SEQUENCE = [
  'Nursery', 'LKG', 'UKG', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th'
];

const parseSessionStartYear = (ay) => {
  if (!ay || typeof ay !== 'string') return 0;
  const match = ay.trim().match(/^(\d{4})-\d{4}$/);
  return match ? parseInt(match[1], 10) : 0;
};

const compareAcademicYears = (ayA, ayB) => parseSessionStartYear(ayA) - parseSessionStartYear(ayB);

const getCarryOptionKey = (ay, mIdx) => `${ay}__${mIdx}`;

const getAcademicMonthEndDate = (actualYear, monthIndex) => {
  const calendarMonthIndex = (monthIndex + 2) % 12; // April (1) -> 3, March (12) -> 2
  return new Date(Date.UTC(actualYear, calendarMonthIndex + 1, 0, 23, 59, 59, 999));
};

const inferPriorSessionClass = (student, srcAcademicYear, srcRecordsForStudent = []) => {
  if (srcRecordsForStudent.length > 0 && srcRecordsForStudent[0].class) {
    return srcRecordsForStudent[0].class;
  }
  const stSession = student?.academicYear || '';
  const diff = compareAcademicYears(stSession, srcAcademicYear);
  if (diff <= 0 || (Number(student?.reattemptCount) || 0) > 0) {
    return student?.class || '';
  }
  const idx = CLASS_SEQUENCE.indexOf(student?.class);
  if (idx <= 0) return student?.class || '';
  return CLASS_SEQUENCE[Math.max(0, idx - diff)] || student?.class || '';
};

const buildPriorUnpaidMonthsMap = async ({ students, targetAcademicYear, targetMonthIndex }) => {
  const resultMap = new Map();
  if (!Array.isArray(students) || students.length === 0) return resultMap;

  const studentIds = students.map((s) => s._id);
  const targetStartYear = parseSessionStartYear(targetAcademicYear) || new Date().getFullYear();
  const targetEndYear = targetStartYear + 1;
  const prevStartYear = targetStartYear - 1;
  const prevAcademicYear = `${prevStartYear}-${targetStartYear}`;

  const [allStudentRecords, currentSessionConfigs, prevSessionConfigs] = await Promise.all([
    FeeRecord.find({ student: { $in: studentIds } }).lean(),
    targetMonthIndex > 1
      ? MonthlyFee.find({
          class: { $in: [...new Set(students.map((s) => s.class).filter(Boolean))] },
          $or: [
            { academicYear: targetAcademicYear, monthIndex: { $lt: targetMonthIndex } },
            { month: { $in: MONTH_NAMES.slice(0, targetMonthIndex - 1) }, year: { $in: [targetStartYear, targetEndYear] } }
          ]
        }).lean()
      : Promise.resolve([]),
    targetStartYear > 2000
      ? MonthlyFee.find({
          $or: [
            { academicYear: prevAcademicYear },
            { year: { $in: [prevStartYear, targetStartYear] } }
          ]
        }).lean()
      : Promise.resolve([])
  ]);

  const recordsByStudent = new Map();
  allStudentRecords.forEach((rec) => {
    const key = rec.student.toString();
    if (!recordsByStudent.has(key)) recordsByStudent.set(key, []);
    recordsByStudent.get(key).push(rec);
  });

  const currentConfigMap = new Map();
  currentSessionConfigs.forEach((c) => {
    if (c.academicYear === targetAcademicYear && c.monthIndex) {
      currentConfigMap.set(`${c.class}__idx_${c.monthIndex}`, c);
    }
    currentConfigMap.set(`${c.class}__${c.month}_${c.year}`, c);
  });

  const prevConfigMap = new Map();
  prevSessionConfigs.forEach((c) => {
    const cAy = c.academicYear || computeAcademicYear(c.month, c.year);
    if (cAy === prevAcademicYear && c.monthIndex) {
      prevConfigMap.set(`${c.class}__idx_${c.monthIndex}`, c);
    }
    prevConfigMap.set(`${c.class}__${c.month}_${c.year}`, c);
  });

  students.forEach((st) => {
    const stRecords = recordsByStudent.get(st._id.toString()) || [];
    const stTransport = (st.usesTransport && st.transportFee > 0) ? st.transportFee : 0;
    const admissionDate = st.admissionDate ? new Date(st.admissionDate) : null;
    const priorOptions = [];
    const seenKeys = new Set();

    // 1. Existing configured unpaid FeeRecords from earlier sessions (sorted oldest session -> latest)
    const earlierSessionRecords = stRecords
      .filter((r) => {
        if (!r.isConfigured || !r.academicYear) return false;
        const ayStart = parseSessionStartYear(r.academicYear);
        return ayStart > 0 && ayStart < targetStartYear;
      })
      .sort((a, b) => {
        const ayDiff = compareAcademicYears(a.academicYear, b.academicYear);
        return ayDiff !== 0 ? ayDiff : (a.monthIndex - b.monthIndex);
      });

    earlierSessionRecords.forEach((r) => {
      const key = getCarryOptionKey(r.academicYear, r.monthIndex);
      seenKeys.add(key);
      const unpaidAmount = Math.max(
        0,
        (Number(r.amountDue) || 0) - ((Number(r.amountPaid) || 0) + (Number(r.compensationAmount) || 0))
      );
      if (unpaidAmount > 0) {
        priorOptions.push({
          key,
          academicYear: r.academicYear,
          monthIndex: r.monthIndex,
          month: r.month,
          year: r.year,
          unpaidAmount,
          isPriorSession: true
        });
      }
    });

    // 2. Unmaterialized MonthlyFee configs from the immediate previous session (only if student was enrolled in that session)
    const prevRecsForSt = stRecords.filter((r) => r.academicYear === prevAcademicYear);
    const prevEndDate = new Date(Date.UTC(targetStartYear, 2, 31, 23, 59, 59, 999));
    const enrolledInPrevSession =
      prevRecsForSt.length > 0 ||
      compareAcademicYears(st.academicYear || '', prevAcademicYear) === 0 ||
      (admissionDate && !Number.isNaN(admissionDate.getTime()) && admissionDate <= prevEndDate);

    if (enrolledInPrevSession && targetStartYear > 2000) {
      const prevClass = inferPriorSessionClass(st, prevAcademicYear, prevRecsForSt);
      for (let idx = 1; idx <= 12; idx++) {
        const key = getCarryOptionKey(prevAcademicYear, idx);
        if (seenKeys.has(key)) continue;

        const mName = MONTH_NAMES[idx - 1];
        const mYear = getMonthYear(prevAcademicYear, idx);
        const monthEnd = getAcademicMonthEndDate(mYear, idx);
        if (admissionDate && !Number.isNaN(admissionDate.getTime()) && admissionDate > monthEnd && prevRecsForSt.length === 0) {
          continue;
        }

        const pCfg = prevConfigMap.get(`${prevClass}__idx_${idx}`) || prevConfigMap.get(`${prevClass}__${mName}_${mYear}`);
        if (pCfg) {
          const unpaidAmount = (Number(pCfg.amountDue) || 0) + stTransport;
          if (unpaidAmount > 0) {
            priorOptions.push({
              key,
              academicYear: prevAcademicYear,
              monthIndex: idx,
              month: mName,
              year: mYear,
              unpaidAmount,
              isPriorSession: true
            });
          }
        }
      }
      // Keep prior-session months in chronological order
      priorOptions.sort((a, b) => {
        const ayDiff = compareAcademicYears(a.academicYear, b.academicYear);
        return ayDiff !== 0 ? ayDiff : (a.monthIndex - b.monthIndex);
      });
    }

    // 3. Earlier months within the current session (April .. targetMonthIndex - 1)
    if (targetMonthIndex > 1) {
      const curRecMap = new Map();
      stRecords
        .filter((r) => r.academicYear === targetAcademicYear && r.monthIndex < targetMonthIndex)
        .forEach((r) => curRecMap.set(r.monthIndex, r));

      for (let idx = 1; idx < targetMonthIndex; idx++) {
        const mName = MONTH_NAMES[idx - 1];
        const mYear = getMonthYear(targetAcademicYear, idx);
        const pRec = curRecMap.get(idx);
        const pCfg = currentConfigMap.get(`${st.class}__idx_${idx}`) || currentConfigMap.get(`${st.class}__${mName}_${mYear}`);

        let unpaidAmount = 0;
        if (pRec && pRec.isConfigured) {
          unpaidAmount = Math.max(
            0,
            (Number(pRec.amountDue) || 0) - ((Number(pRec.amountPaid) || 0) + (Number(pRec.compensationAmount) || 0))
          );
        } else if (pCfg) {
          unpaidAmount = (Number(pCfg.amountDue) || 0) + stTransport;
        }

        if (unpaidAmount > 0) {
          priorOptions.push({
            key: getCarryOptionKey(targetAcademicYear, idx),
            academicYear: targetAcademicYear,
            monthIndex: idx,
            month: mName,
            year: mYear,
            unpaidAmount,
            isPriorSession: false
          });
        }
      }
    }

    resultMap.set(st._id.toString(), priorOptions);
  });

  return resultMap;
};

const getCurrentAcademicYear = () => {
  const now = new Date();
  const y = now.getFullYear();
  return now.getMonth() < 3 ? `${y - 1}-${y}` : `${y}-${y + 1}`;
};

const getMonthYear = (academicYear, monthIndex) => {
  const years = (academicYear || '').split('-');
  const startYear = parseInt(years[0], 10) || new Date().getFullYear();
  const endYear = parseInt(years[1], 10) || (startYear + 1);
  return monthIndex <= 9 ? startYear : endYear;
};

const computeAcademicYear = (monthName, yearNum, passedAcademicYear) => {
  if (passedAcademicYear && typeof passedAcademicYear === 'string' && /^\d{4}-\d{4}$/.test(passedAcademicYear.trim())) {
    return passedAcademicYear.trim();
  }
  const y = Number(yearNum) || new Date().getFullYear();
  const mIndex = MONTH_NAMES.indexOf(monthName) + 1;
  if (mIndex >= 10 || ['January', 'February', 'March'].includes(monthName)) {
    return `${y - 1}-${y}`;
  }
  return `${y}-${y + 1}`;
};

const resolveMonthContext = ({ month, monthIndex, year, academicYear }) => {
  const parsedMonthIndex = (monthIndex !== undefined && monthIndex !== null && Number(monthIndex) >= 1 && Number(monthIndex) <= 12)
    ? Number(monthIndex)
    : (MONTH_NAMES.indexOf(month) + 1);
  const targetAcademicYear = computeAcademicYear(month, year, academicYear);
  const actualYear = getMonthYear(targetAcademicYear, parsedMonthIndex);
  return {
    monthIndex: parsedMonthIndex,
    academicYear: targetAcademicYear,
    actualYear
  };
};

const mergeOtherFeesPreservingPaid = (existingOtherFees = [], incomingOtherFees = []) => {
  const paidByCategory = new Map();
  existingOtherFees.forEach((item) => {
    const key = (item.category || '').trim();
    if (key) {
      paidByCategory.set(key, (paidByCategory.get(key) || 0) + (Number(item.paid) || 0));
    }
  });

  const mergedByCategory = new Map();
  incomingOtherFees.forEach((item) => {
    const category = (item.category || 'Other Fee').trim();
    const amount = Math.max(0, Number(item.amount) || 0);
    if (!mergedByCategory.has(category)) {
      const preservedPaid = Math.min(amount, paidByCategory.get(category) || 0);
      mergedByCategory.set(category, { category, amount, paid: preservedPaid });
    } else {
      const prev = mergedByCategory.get(category);
      prev.amount += amount;
      prev.paid = Math.min(prev.amount, paidByCategory.get(category) || 0);
    }
  });

  return Array.from(mergedByCategory.values());
};

const extractPaidAndStatus = (rec, isConfigured, amountDue) => {
  const amountPaid = rec ? (Number(rec.amountPaid) || 0) : 0;
  const compensationAmount = rec ? (Number(rec.compensationAmount) || 0) : 0;
  const compensationRemark = rec ? (rec.compensationRemark || '') : '';
  const carriedOut = rec ? (Number(rec.carriedForwardTo?.amount) || 0) : 0;
  const effectiveSettled = amountPaid + compensationAmount;

  let status = 'Not Set';
  if (isConfigured) {
    if (carriedOut > 0 && effectiveSettled >= amountDue) status = 'Carried';
    else if (amountDue === 0 || effectiveSettled >= amountDue) status = 'Paid';
    else if (effectiveSettled === 0) status = 'Due';
    else status = 'Partial';
  }

  const paymentsList = rec ? (rec.payments || []) : [];
  const sumFromPayments = (field) => paymentsList.reduce((sum, p) => sum + (Number(p[field]) || 0), 0);
  const tuitionPaid = (rec && Number(rec.tuitionPaid) > 0) ? Number(rec.tuitionPaid) : sumFromPayments('tuitionPaid');
  const transportPaid = (rec && Number(rec.transportPaid) > 0) ? Number(rec.transportPaid) : sumFromPayments('transportPaid');
  const otherPaid = (rec && Number(rec.otherPaid) > 0) ? Number(rec.otherPaid) : sumFromPayments('otherPaid');
  const carriedPaid = (rec && Number(rec.carriedPaid) > 0) ? Number(rec.carriedPaid) : sumFromPayments('carriedPaid');

  return {
    amountPaid,
    compensationAmount,
    compensationRemark,
    carriedOut,
    effectiveSettled,
    status,
    paymentsList,
    tuitionPaid,
    transportPaid,
    otherPaid,
    carriedPaid
  };
};

// @desc    Record a new fee collection payment
// @route   POST /api/fees/collect
// @access  Private
const collectFee = asyncHandler(async (req, res) => {
  const {
    studentId,
    academicYear,
    feeItems,
    paymentMode,
    bankDetails,
    payableAt,
    remark
  } = req.body;

  if (!studentId || !feeItems || !feeItems.length) {
    res.status(400);
    throw new Error('Student ID and at least one fee item is required');
  }

  const student = await Student.findById(studentId);
  if (!student) {
    res.status(404);
    throw new Error('Student not found');
  }

  let totalDues = 0;
  let totalReceived = 0;
  let totalBalance = 0;

  const processedFeeItems = feeItems.map((item) => {
    const dues = Number(item.dues);
    const received = Number(item.received);
    if (!Number.isFinite(dues) || dues < 0 || !Number.isFinite(received) || received < 0) {
      res.status(400);
      throw new Error('Fee item dues and received amounts must be non-negative numbers');
    }
    const balance = dues - received;

    totalDues += dues;
    totalReceived += received;
    totalBalance += balance;

    return {
      particular: typeof item.particular === 'string' ? item.particular.trim() : 'Fee Item',
      dueDate: item.dueDate || new Date(),
      dues,
      received,
      balance
    };
  });

  const receiptNo = await generateReceiptNo(academicYear);

  const feePayment = await FeePayment.create({
    student: studentId,
    receiptNo,
    receiptDate: new Date(),
    academicYear: academicYear || student.academicYear,
    feeItems: processedFeeItems,
    totalDues,
    totalReceived,
    totalBalance,
    paymentMode: paymentMode || 'Cash',
    bankDetails: bankDetails || {},
    payableAt: payableAt || '',
    remark: remark || '',
    collectedBy: req.admin._id
  });

  invalidateDashboardCache();

  await feePayment.populate('student', FEE_STUDENT_POPULATE_FIELDS);
  res.status(201).json(feePayment);
});

// @desc    Get fee collection history for a student
// @route   GET /api/fees/history/:studentId
// @access  Private
const getFeeHistoryByStudent = asyncHandler(async (req, res) => {
  const { studentId } = req.params;

  const student = await Student.findById(studentId);
  if (!student) {
    res.status(404);
    throw new Error('Student not found');
  }

  const payments = await FeePayment.find({ student: studentId })
    .populate('student', FEE_STUDENT_POPULATE_FIELDS)
    .populate('collectedBy', 'name email')
    .sort({ createdAt: -1 });

  res.status(200).json(payments);
});

// @desc    Update student dues (Assign new fee items or adjust balance)
// @route   PUT /api/fees/update-dues/:studentId
// @access  Private
const updateStudentDues = asyncHandler(async (req, res) => {
  const { studentId } = req.params;
  const { tuitionFee, transportFee } = req.body;

  const student = await Student.findById(studentId);
  if (!student) {
    res.status(404);
    throw new Error('Student not found');
  }

  if (tuitionFee !== undefined) {
    const parsedTuition = Number(tuitionFee);
    if (!Number.isFinite(parsedTuition) || parsedTuition < 0) {
      res.status(400);
      throw new Error('Tuition fee must be a non-negative number');
    }
    student.tuitionFee = parsedTuition;
  }
  if (transportFee !== undefined) {
    const parsedTransport = Number(transportFee);
    if (!Number.isFinite(parsedTransport) || parsedTransport < 0) {
      res.status(400);
      throw new Error('Transport fee must be a non-negative number');
    }
    student.transportFee = parsedTransport;
  }

  student.totalFee = (student.tuitionFee || 0) + (student.usesTransport ? (student.transportFee || 0) : 0);
  await student.save();

  // Sync the updated fee structure to all unpaid FeeRecords for the current academic year
  const unpaidRecords = await FeeRecord.find({
    student: studentId,
    academicYear: student.academicYear,
    amountPaid: 0,
    compensationAmount: { $in: [0, null] },
    'carriedForwardTo.amount': { $in: [0, null] }
  });

  if (unpaidRecords.length > 0) {
    for (const record of unpaidRecords) {
      let targetTuition = student.tuitionFee;
      if (targetTuition === 0) {
        // Fallback to monthly config if tuition is 0
        const feeConfig = await MonthlyFee.findOne({
          class: student.class,
          academicYear: record.academicYear,
          monthIndex: record.monthIndex
        }) || await MonthlyFee.findOne({
          class: student.class,
          month: record.month,
          year: record.year
        });
        targetTuition = feeConfig ? feeConfig.amountDue : 0;
      }

      const transport = student.usesTransport ? (student.transportFee || 0) : 0;
      const other = record.otherFee || 0;
      const carried = record.carriedForwardFrom?.amount || 0;

      record.tuitionFee = targetTuition;
      record.transportFee = transport;
      record.amountDue = targetTuition + transport + other + carried;
      await record.save();
    }
  }

  invalidateDashboardCache();

  res.status(200).json({
    message: 'Fee dues updated successfully',
    student
  });
});

// @desc    Get fee summary stats for a student
// @route   GET /api/fees/student/:studentId/summary
// @access  Private
const getStudentFeeSummary = asyncHandler(async (req, res) => {
  const { studentId } = req.params;

  const student = await Student.findById(studentId).lean();
  if (!student) {
    res.status(404);
    throw new Error('Student not found');
  }

  const targetAcademicYear = student.academicYear || getCurrentAcademicYear();
  const [payments, feeRecords] = await Promise.all([
    FeePayment.find({ student: studentId }).lean(),
    FeeRecord.find({ student: studentId, academicYear: targetAcademicYear }).lean()
  ]);

  const totalPaid = payments.reduce((acc, curr) => acc + (Number(curr.totalReceived) || 0), 0);
  const monthlyDueTotal = feeRecords.reduce((acc, r) => acc + (Number(r.amountDue) || 0), 0);
  const monthlySettledTotal = feeRecords.reduce(
    (acc, r) => acc + (Number(r.amountPaid) || 0) + (Number(r.compensationAmount) || 0),
    0
  );
  const monthlyRemainingBalance = feeRecords.reduce(
    (acc, r) => acc + Math.max(0, (Number(r.amountDue) || 0) - ((Number(r.amountPaid) || 0) + (Number(r.compensationAmount) || 0))),
    0
  );

  const assignedTuition = Number(student.tuitionFee) || 0;
  const assignedTransport = student.usesTransport ? (Number(student.transportFee) || 0) : 0;
  const assignedTotal = assignedTuition + assignedTransport;

  let paidTuition = 0;
  let paidTransport = 0;
  payments.forEach((p) => {
    if (Array.isArray(p.feeItems)) {
      p.feeItems.forEach((item) => {
        const label = (item.particular || '').toLowerCase();
        if (label.includes('transport')) paidTransport += Number(item.received) || 0;
        else if (label.includes('tuition')) paidTuition += Number(item.received) || 0;
      });
    }
  });

  const hasMonthlyRecords = feeRecords.length > 0;
  const currentTotalFee = hasMonthlyRecords ? monthlyDueTotal : assignedTotal;
  const remainingBalance = hasMonthlyRecords
    ? monthlyRemainingBalance
    : Math.max(0, assignedTotal - totalPaid);
  const remainingTuition = hasMonthlyRecords
    ? feeRecords.reduce((acc, r) => acc + Math.max(0, (Number(r.tuitionFee) || 0) - (Number(r.tuitionPaid) || 0)), 0)
    : Math.max(0, assignedTuition - paidTuition);
  const remainingTransport = hasMonthlyRecords
    ? feeRecords.reduce((acc, r) => acc + Math.max(0, (Number(r.transportFee) || 0) - (Number(r.transportPaid) || 0)), 0)
    : Math.max(0, assignedTransport - paidTransport);

  res.status(200).json({
    studentId: student._id,
    serialNo: student.serialNo,
    studentName: [student.firstName, student.lastName].filter(Boolean).join(' '),
    class: student.class,
    section: student.section,
    usesTransport: Boolean(student.usesTransport),
    tuitionFee: assignedTuition,
    transportFee: assignedTransport,
    currentTotalFee,
    totalAssignedFee: currentTotalFee,
    totalPaid: hasMonthlyRecords ? monthlySettledTotal : totalPaid,
    currentDue: remainingBalance,
    remainingBalance,
    remainingTuition,
    remainingTransport,
    paymentCount: payments.length
  });
});

// In-memory cache for dashboard analytics to achieve instant sub-millisecond responses
let dashboardCache = {
  data: null,
  expiresAt: 0
};

// @desc    Get overall fee collection dashboard analytics
// @route   GET /api/fees/dashboard-stats
// @access  Private
const getDashboardStats = asyncHandler(async (req, res) => {
  const { className, section } = req.query;

  const isGlobal = !className && !section;

  // Serve from memory cache if available and not expired
  if (isGlobal && dashboardCache.data && Date.now() < dashboardCache.expiresAt) {
    return res.status(200).json(dashboardCache.data);
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const startOfYear = new Date(today.getFullYear(), 0, 1);

  const studentQuery = { isActive: true, isRemoved: { $ne: true } };
  if (typeof className === 'string' && className.trim()) {
    studentQuery.class = new RegExp(`^${escapeRegex(className.trim())}$`, 'i');
  }
  if (typeof section === 'string' && section.trim()) {
    studentQuery.section = new RegExp(`^${escapeRegex(section.trim())}$`, 'i');
  }

  const matchedStudents = await Student.find(studentQuery).select('_id').lean();
  const matchedStudentIds = matchedStudents.map(s => s._id);

  const paymentQueryMonth = { receiptDate: { $gte: startOfMonth } };
  if (className || section) {
    paymentQueryMonth.student = { $in: matchedStudentIds };
  }

  // Parallel database execution using MongoDB server-side aggregations for lightning-fast metrics
  const [paymentStatsAgg, studentStatsFacet, pendingDuesAgg] = await Promise.all([
    FeePayment.aggregate([
      { $match: paymentQueryMonth },
      {
        $group: {
          _id: null,
          totalMonth: { $sum: '$totalReceived' },
          countMonth: { $sum: 1 },
          totalToday: {
            $sum: {
              $cond: [{ $gte: ['$receiptDate', today] }, '$totalReceived', 0]
            }
          },
          countToday: {
            $sum: {
              $cond: [{ $gte: ['$receiptDate', today] }, 1, 0]
            }
          }
        }
      }
    ]),
    Student.aggregate([
      { $match: studentQuery },
      {
        $facet: {
          metrics: [
            {
              $group: {
                _id: null,
                totalStudents: { $sum: 1 },
                transportStudents: {
                  $sum: { $cond: [{ $eq: ['$usesTransport', true] }, 1, 0] }
                },
                studentsThisYear: {
                  $sum: { $cond: [{ $gte: ['$createdAt', startOfYear] }, 1, 0] }
                }
              }
            }
          ],
          recentAdmissions: [
            { $sort: { createdAt: -1 } },
            { $limit: 5 },
            {
              $project: {
                firstName: 1,
                lastName: 1,
                class: 1,
                section: 1,
                serialNo: 1,
                rollNo: 1,
                photo: 1,
                createdAt: 1
              }
            }
          ]
        }
      }
    ]),
    FeeRecord.aggregate([
      { $match: { student: { $in: matchedStudentIds }, isConfigured: true } },
      {
        $project: {
          pending: {
            $max: [
              0,
              {
                $subtract: [
                  { $ifNull: ['$amountDue', 0] },
                  { $add: [{ $ifNull: ['$amountPaid', 0] }, { $ifNull: ['$compensationAmount', 0] }] }
                ]
              }
            ]
          }
        }
      },
      {
        $group: {
          _id: null,
          totalPendingDues: { $sum: '$pending' }
        }
      }
    ])
  ]);

  const pStats = paymentStatsAgg[0] || {};
  const sMetrics = studentStatsFacet[0]?.metrics[0] || {};
  const recentAdmissions = studentStatsFacet[0]?.recentAdmissions || [];
  const totalPendingDues = pendingDuesAgg[0]?.totalPendingDues || 0;

  const result = {
    totalTodayCollected: pStats.totalToday || 0,
    totalMonthCollected: pStats.totalMonth || 0,
    monthlyFeeCollected: pStats.totalMonth || 0,
    totalPendingDues,
    totalStudents: sMetrics.totalStudents || 0,
    transportStudents: sMetrics.transportStudents || 0,
    studentsThisYear: sMetrics.studentsThisYear || 0,
    todayTransactionCount: pStats.countToday || 0,
    monthTransactionCount: pStats.countMonth || 0,
    recentAdmissions
  };

  if (isGlobal) {
    dashboardCache = {
      data: result,
      expiresAt: Date.now() + 15000 // Cache for 15 seconds
    };
  }

  res.status(200).json(result);
});

// =========================================================================
// MONTHLY FEE TRACKING CONTROLLERS (ADMIN-CONTROLLED INDIAN SCHOOL WORKFLOW)
// =========================================================================

// @desc    Set or update class-wide fee amount for a specific month & year
// @route   POST /api/fees/monthly/config
// @access  Private
const setMonthlyFeeConfig = asyncHandler(async (req, res) => {
  const { className, month, monthIndex, year, academicYear, amountDue } = req.body;

  const {
    monthIndex: numMonthIndex,
    academicYear: targetAcademicYear,
    actualYear
  } = resolveMonthContext({ month, monthIndex, year, academicYear });

  if (!className || !month || !numMonthIndex || !year || amountDue === undefined || amountDue === null) {
    res.status(400);
    throw new Error('Please provide class, month, monthIndex, year, and a valid amountDue');
  }

  const parsedAmount = Number(amountDue);
  if (isNaN(parsedAmount) || parsedAmount < 0) {
    res.status(400);
    throw new Error('Monthly fee amount cannot be negative');
  }

  // Upsert MonthlyFee configuration for class + month + year
  const config = await MonthlyFee.findOneAndUpdate(
    { class: className, month, year: actualYear },
    {
      class: className,
      month,
      monthIndex: numMonthIndex,
      year: actualYear,
      academicYear: targetAcademicYear,
      amountDue: parsedAmount,
      configuredBy: req.admin._id
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  // Generate missing FeeRecords and update only unpaid/uncompensated FeeRecords,
  // preserving existing otherFees and carriedForwardFrom amounts.
  const activeStudents = await Student.find({
    class: className,
    isActive: true,
    isRemoved: { $ne: true }
  })
    .select('_id class section usesTransport transportFee')
    .lean();

  if (activeStudents.length > 0) {
    const studentIds = activeStudents.map((st) => st._id);
    const existingRecords = await FeeRecord.find({
      student: { $in: studentIds },
      academicYear: targetAcademicYear,
      monthIndex: numMonthIndex
    }).lean();

    const recordByStudent = new Map(
      existingRecords.map((rec) => [rec.student.toString(), rec])
    );

    const ops = [];
    for (const st of activeStudents) {
      const existing = recordByStudent.get(st._id.toString());
      const stTransport = (st.usesTransport && st.transportFee > 0) ? st.transportFee : 0;

      if (!existing) {
        ops.push({
          insertOne: {
            document: {
              student: st._id,
              class: st.class,
              section: st.section,
              academicYear: targetAcademicYear,
              month,
              monthIndex: numMonthIndex,
              year: actualYear,
              isConfigured: true,
              amountDue: parsedAmount + stTransport,
              tuitionFee: parsedAmount,
              transportFee: stTransport,
              otherFee: 0,
              otherFees: [],
              amountPaid: 0,
              payments: []
            }
          }
        });
      } else if (
        (Number(existing.amountPaid) || 0) === 0 &&
        (Number(existing.compensationAmount) || 0) === 0 &&
        (Number(existing.carriedForwardTo?.amount) || 0) === 0
      ) {
        const transport = (existing.transportFee > 0) ? existing.transportFee : stTransport;
        const other = Number(existing.otherFee) || 0;
        const carried = Number(existing.carriedForwardFrom?.amount) || 0;

        ops.push({
          updateOne: {
            filter: { _id: existing._id },
            update: {
              $set: {
                class: st.class,
                section: st.section,
                month,
                year: actualYear,
                isConfigured: true,
                tuitionFee: parsedAmount,
                transportFee: transport,
                amountDue: parsedAmount + transport + other + carried
              }
            }
          }
        });
      } else {
        ops.push({
          updateOne: {
            filter: { _id: existing._id },
            update: {
              $set: {
                class: st.class,
                section: st.section,
                isConfigured: true
              }
            }
          }
        });
      }
    }

    if (ops.length > 0) {
      await FeeRecord.bulkWrite(ops);
    }
  }

  invalidateDashboardCache();

  res.status(200).json({
    success: true,
    message: `Fee of ₹${parsedAmount} configured for Class ${className} (${month} ${actualYear}). Synced ${activeStudents.length} student records.`,
    data: config
  });
});

// @desc    Get configured monthly fee for a class + month + year
// @route   GET /api/fees/monthly/config
// @access  Private
const getMonthlyFeeConfig = asyncHandler(async (req, res) => {
  const { className, month, monthIndex, year, academicYear } = req.query;

  if (!className || !month || (!year && !academicYear)) {
    res.status(400);
    throw new Error('Please provide className, month, and year or academicYear');
  }

  const {
    monthIndex: numMonthIndex,
    academicYear: targetAcademicYear,
    actualYear
  } = resolveMonthContext({ month, monthIndex, year, academicYear });

  const config =
    await MonthlyFee.findOne({ class: className, academicYear: targetAcademicYear, monthIndex: numMonthIndex }) ||
    await MonthlyFee.findOne({ class: className, month, year: actualYear });

  res.status(200).json({
    isConfigured: Boolean(config),
    monthlyFee: config || null
  });
});

// @desc    Get class monthly fee overview roster (Status badges: Not Set, Due, Partial, Paid)
// @route   GET /api/fees/monthly/class
// @access  Private
const getClassMonthlyFeeOverview = asyncHandler(async (req, res) => {
  const { className, section, month, monthIndex, year = new Date().getFullYear(), academicYear } = req.query;

  if (!className || !month) {
    res.status(400);
    throw new Error('Please select class and month');
  }

  const query = { class: className, isActive: true, isRemoved: { $ne: true } };
  if (section) query.section = section;

  const activeStudents = await Student.find(query)
    .sort({ firstName: 1 })
    .select('firstName lastName serialNo rollNo class section usesTransport transportFee transportRoute admissionDate academicYear reattemptCount')
    .lean();

  const {
    monthIndex: numMonthIndex,
    academicYear: targetYearStr,
    actualYear
  } = resolveMonthContext({ month, monthIndex, year, academicYear });

  // Check if MonthlyFee is configured for this class + academicYear + month
  const feeConfig =
    await MonthlyFee.findOne({ class: className, academicYear: targetYearStr, monthIndex: numMonthIndex }).lean() ||
    await MonthlyFee.findOne({ class: className, month, year: actualYear }).lean();

  const studentIds = activeStudents.map(s => s._id);
  const existingRecords = await FeeRecord.find({
    student: { $in: studentIds },
    academicYear: targetYearStr,
    monthIndex: numMonthIndex
  }).lean();

  const recordMap = new Map();
  existingRecords.forEach(r => recordMap.set(r.student.toString(), r));

  // If class fee is configured, lazy-upsert missing student records
  if (feeConfig) {
    const missingStudents = activeStudents.filter(st => !recordMap.has(st._id.toString()));

    if (missingStudents.length > 0) {
      const ops = missingStudents.map(st => {
        const baseTuition = feeConfig.amountDue;
        const transport = (st.usesTransport && st.transportFee > 0) ? st.transportFee : 0;
        const studentFeeDue = baseTuition + transport;
        return {
          updateOne: {
            filter: { student: st._id, academicYear: targetYearStr, monthIndex: numMonthIndex },
            update: {
              $set: {
                student: st._id,
                class: st.class,
                section: st.section,
                academicYear: targetYearStr,
                month,
                monthIndex: numMonthIndex,
                year: actualYear,
                isConfigured: true,
                tuitionFee: baseTuition,
                transportFee: transport,
                amountDue: studentFeeDue
              },
              $setOnInsert: { amountPaid: 0, payments: [] }
            },
            upsert: true
          }
        };
      });
      await FeeRecord.bulkWrite(ops);
    }
  }

  // Refetch current month records and resolve both current-session & prior-session carry-forward options
  const [allRecords, priorUnpaidMap] = await Promise.all([
    FeeRecord.find({
      student: { $in: studentIds },
      academicYear: targetYearStr,
      monthIndex: numMonthIndex
    }).lean(),
    buildPriorUnpaidMonthsMap({
      students: activeStudents,
      targetAcademicYear: targetYearStr,
      targetMonthIndex: numMonthIndex
    })
  ]);

  const updatedRecordMap = new Map();
  allRecords.forEach(r => updatedRecordMap.set(r.student.toString(), r));

  let paidCount = 0;
  let partialCount = 0;
  let dueCount = 0;
  let carriedCount = 0;
  let notSetCount = 0;

  const roster = activeStudents.map(st => {
    const rec = updatedRecordMap.get(st._id.toString());
    let isConfigured = false;
    let amountDue = 0;

    const stTransport = (st.usesTransport && st.transportFee > 0) ? st.transportFee : 0;

    if (rec && rec.isConfigured) {
      isConfigured = true;
      amountDue = rec.amountDue;
    } else if (feeConfig) {
      isConfigured = true;
      amountDue = feeConfig.amountDue + stTransport;
    }

    const {
      amountPaid,
      compensationAmount,
      compensationRemark,
      carriedOut,
      effectiveSettled,
      status,
      paymentsList,
      tuitionPaid,
      transportPaid,
      otherPaid,
      carriedPaid
    } = extractPaidAndStatus(rec, isConfigured, amountDue);

    if (status === 'Carried') carriedCount++;
    else if (status === 'Paid') paidCount++;
    else if (status === 'Due') dueCount++;
    else if (status === 'Partial') partialCount++;
    else notSetCount++;

    const transport = (rec && rec.transportFee !== undefined && rec.transportFee !== null && rec.transportFee > 0)
      ? rec.transportFee
      : (rec && rec.tuitionFee !== undefined && rec.transportFee === 0 ? 0 : stTransport);

    const other = rec ? (rec.otherFee || 0) : 0;
    const otherType = rec ? (rec.otherFeeType || '') : '';
    const carriedAmt = rec ? (rec.carriedForwardFrom?.amount || 0) : 0;

    const baseTuition = (rec && rec.tuitionFee !== undefined && rec.tuitionFee !== null && rec.tuitionFee > 0)
      ? rec.tuitionFee
      : Math.max(0, amountDue + carriedOut - carriedAmt - transport - other);

    const priorUnpaidMonths = priorUnpaidMap.get(st._id.toString()) || [];

    return {
      feeRecordId: rec ? rec._id : null,
      student: {
        _id: st._id,
        serialNo: st.serialNo,
        rollNo: st.rollNo,
        firstName: st.firstName,
        lastName: st.lastName,
        class: st.class,
        section: st.section,
        usesTransport: st.usesTransport,
        transportFee: st.transportFee,
        transportRoute: st.transportRoute
      },
      isConfigured,
      amountDue,
      tuitionFee: baseTuition,
      transportFee: transport,
      otherFee: other,
      otherFeeType: otherType,
      otherFees: rec ? (rec.otherFees || []) : [],
      amountPaid,
      tuitionPaid,
      transportPaid,
      otherPaid,
      carriedPaid,
      compensationAmount,
      compensationRemark,
      balance: Math.max(0, amountDue - effectiveSettled),
      status,
      payments: paymentsList,
      carriedForwardFrom: rec ? rec.carriedForwardFrom : undefined,
      carriedForwardTo: rec ? rec.carriedForwardTo : undefined,
      carriedNote: rec ? rec.carriedNote : '',
      priorUnpaidMonths
    };
  });

  res.status(200).json({
    isConfigured: Boolean(feeConfig || roster.some(r => r.isConfigured)),
    month,
    year: actualYear,
    academicYear: targetYearStr,
    class: className,
    section: section || 'All',
    configAmount: feeConfig ? feeConfig.amountDue : 0,
    summary: {
      totalStudents: roster.length,
      paidCount,
      partialCount,
      dueCount,
      carriedCount,
      notSetCount
    },
    students: roster
  });
});

// @desc    Get 12-month matrix for a student (April to March)
// @route   GET /api/fees/monthly/student/:studentId
// @access  Private
const getStudentMonthlyFees = asyncHandler(async (req, res) => {
  const { studentId } = req.params;
  const { academicYear } = req.query;

  const student = await Student.findById(studentId).lean();
  if (!student) {
    res.status(404);
    throw new Error('Student not found');
  }

  const targetYear = academicYear || student.academicYear || getCurrentAcademicYear();
  const years = (targetYear || '').split('-');
  const startYear = parseInt(years[0], 10) || new Date().getFullYear();
  const endYear = parseInt(years[1], 10) || (startYear + 1);

  const existingRecords = await FeeRecord.find({
    student: studentId,
    academicYear: targetYear
  }).lean();

  const studentAy = student.academicYear || getCurrentAcademicYear();
  const effectiveClass = compareAcademicYears(targetYear, studentAy) < 0
    ? inferPriorSessionClass(student, targetYear, existingRecords)
    : student.class;

  // Batch query all 12 monthly fee configs + prior-session unpaid dues at once
  const [monthlyConfigs, priorUnpaidMap] = await Promise.all([
    MonthlyFee.find({
      class: effectiveClass,
      $or: [
        { academicYear: targetYear },
        { year: { $in: [startYear, endYear] } }
      ]
    }).lean(),
    buildPriorUnpaidMonthsMap({
      students: [student],
      targetAcademicYear: targetYear,
      targetMonthIndex: 1
    })
  ]);

  const recordMap = new Map();
  existingRecords.forEach(r => recordMap.set(r.monthIndex, r));

  const configMap = new Map();
  monthlyConfigs.forEach(c => {
    configMap.set(`${c.month}_${c.year}`, c);
    if (c.academicYear === targetYear && c.monthIndex) {
      configMap.set(`idx_${c.monthIndex}`, c);
    }
  });

  const monthlyMatrix = [];

  for (let index = 0; index < MONTH_NAMES.length; index++) {
    const monthName = MONTH_NAMES[index];
    const monthIndex = index + 1;
    const year = getMonthYear(targetYear, monthIndex);

    // Fast O(1) in-memory lookup instead of DB query inside loop
    const feeConfig = configMap.get(`idx_${monthIndex}`) || configMap.get(`${monthName}_${year}`);
    let rec = recordMap.get(monthIndex);

    let isConfigured = false;
    let amountDue = 0;
    let tuitionFee = 0;
    let transportFee = 0;
    let otherFee = 0;
    let otherFeeType = '';

    const stTransport = (student.usesTransport && student.transportFee > 0) ? student.transportFee : 0;

    if (rec && rec.isConfigured) {
      isConfigured = true;
      amountDue = rec.amountDue;
      transportFee = (rec.transportFee !== undefined && rec.transportFee !== null && rec.transportFee > 0)
        ? rec.transportFee
        : (rec.tuitionFee !== undefined && rec.transportFee === 0 ? 0 : stTransport);
      otherFee = rec.otherFee || 0;
      otherFeeType = rec.otherFeeType || '';
      const carriedAmt = rec.carriedForwardFrom?.amount || 0;
      const carriedOutAmt = rec.carriedForwardTo?.amount || 0;
      tuitionFee = (rec.tuitionFee !== undefined && rec.tuitionFee !== null && rec.tuitionFee > 0)
        ? rec.tuitionFee
        : Math.max(0, amountDue + carriedOutAmt - carriedAmt - transportFee - otherFee);
    } else if (feeConfig) {
      isConfigured = true;
      transportFee = stTransport;
      tuitionFee = feeConfig.amountDue;
      otherFee = 0;
      otherFeeType = '';
      amountDue = tuitionFee + transportFee;
    }

    const {
      amountPaid,
      compensationAmount,
      compensationRemark,
      status,
      paymentsList,
      tuitionPaid,
      transportPaid,
      otherPaid,
      carriedPaid
    } = extractPaidAndStatus(rec, isConfigured, amountDue);

    if (!isConfigured) {
      amountDue = 0;
    }

    monthlyMatrix.push({
      monthIndex,
      month: monthName,
      year,
      isConfigured,
      amountDue,
      tuitionFee,
      transportFee,
      otherFee,
      otherFeeType,
      otherFees: rec ? (rec.otherFees || []) : [],
      amountPaid,
      tuitionPaid,
      transportPaid,
      otherPaid,
      carriedPaid,
      compensationAmount,
      compensationRemark,
      status,
      payments: paymentsList,
      carriedForwardFrom: rec ? rec.carriedForwardFrom : undefined,
      carriedForwardTo: rec ? rec.carriedForwardTo : undefined,
      carriedNote: rec ? rec.carriedNote : ''
    });
  }

  res.status(200).json({
    student,
    academicYear: targetYear,
    monthlyMatrix,
    priorSessionUnpaidMonths: priorUnpaidMap.get(student._id.toString()) || []
  });
});

// @desc    Collect monthly fee payment for a student
// @route   POST /api/fees/monthly/payment
// @access  Private
const collectMonthlyFeePayment = asyncHandler(async (req, res) => {
  const {
    studentId, month, year, amount, paymentMode, remark,
    carryForwardPreviousDue, carryForwardMonths,
    tuitionPaid, transportPaid, otherPaid, carriedPaid, otherFeesPaid,
    compensationAmount, compensationRemark, compensationAuthority
  } = req.body;

  const parsedAmount = amount !== undefined && amount !== null && amount !== '' ? Number(amount) : 0;
  const rawComp = compensationAmount !== undefined && compensationAmount !== null && compensationAmount !== ''
    ? Number(compensationAmount)
    : 0;
  if (!Number.isFinite(parsedAmount) || parsedAmount < 0 || !Number.isFinite(rawComp) || rawComp < 0) {
    res.status(400);
    throw new Error('Payment and compensation amounts must be non-negative numbers');
  }

  for (const [label, rawVal] of [
    ['tuitionPaid', tuitionPaid],
    ['transportPaid', transportPaid],
    ['otherPaid', otherPaid],
    ['carriedPaid', carriedPaid]
  ]) {
    if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
      const n = Number(rawVal);
      if (!Number.isFinite(n) || n < 0) {
        res.status(400);
        throw new Error(`${label} must be a non-negative number`);
      }
    }
  }

  if (otherFeesPaid !== undefined && Array.isArray(otherFeesPaid)) {
    for (const item of otherFeesPaid) {
      const n = Number(item?.paid);
      if (item?.paid !== undefined && (!Number.isFinite(n) || n < 0)) {
        res.status(400);
        throw new Error('Other fee paid amounts must be non-negative numbers');
      }
    }
  }

  const parsedComp = month === 'March' ? rawComp : 0;

  if (!studentId || !month || !year || (parsedAmount <= 0 && parsedComp <= 0)) {
    res.status(400);
    throw new Error('Please provide studentId, month, year, and a valid payment or compensation amount');
  }

  const student = await Student.findById(studentId);
  if (!student) {
    res.status(404);
    throw new Error('Student not found');
  }

  const numYear = Number(year);
  const paymentAmount = parsedAmount;
  const {
    monthIndex,
    academicYear: targetYear,
    actualYear
  } = resolveMonthContext({ month, year: numYear, academicYear: req.body.academicYear });

  const { record, feePayment, compAmount } = await runWithOptionalTransaction(async (session) => {
    const withSession = (q) => (session ? q.session(session) : q);

    let record = await withSession(FeeRecord.findOne({
      student: studentId,
      academicYear: targetYear,
      monthIndex
    })) || await withSession(FeeRecord.findOne({
      student: studentId,
      month,
      year: actualYear
    }));

    const studentAy = student.academicYear || getCurrentAcademicYear();
    let effectiveClass = student.class;
    if (compareAcademicYears(targetYear, studentAy) < 0) {
      const sampleTargetRec = record || await withSession(
        FeeRecord.findOne({ student: studentId, academicYear: targetYear }).lean()
      );
      effectiveClass = inferPriorSessionClass(student, targetYear, sampleTargetRec ? [sampleTargetRec] : []);
    }

    // Validation: Check if MonthlyFee or individual FeeRecord has been configured
    const feeConfig = await withSession(MonthlyFee.findOne({
      class: effectiveClass,
      academicYear: targetYear,
      monthIndex
    })) || await withSession(MonthlyFee.findOne({
      class: effectiveClass,
      month,
      year: actualYear
    }));

    if (!feeConfig && (!record || !record.isConfigured)) {
      res.status(400);
      throw new Error(`Fee for Class ${effectiveClass} (${month} ${actualYear}) has not been configured by admin yet.`);
    }

    const stTransport = (student.usesTransport && student.transportFee > 0) ? student.transportFee : 0;

    if (!record) {
      const baseTuition = feeConfig ? feeConfig.amountDue : 0;
      record = new FeeRecord({
        student: studentId,
        class: effectiveClass,
        section: student.section,
        academicYear: targetYear,
        month,
        monthIndex,
        year: actualYear,
        isConfigured: true,
        tuitionFee: baseTuition,
        transportFee: stTransport,
        amountDue: baseTuition + stTransport,
        otherFee: 0,
        otherFees: [],
        amountPaid: 0,
        payments: []
      });
    }

    // Handle optional Carry Forward from prior unpaid months (within this session or any earlier session)
    const carryTargetsMap = new Map();
    if (Array.isArray(carryForwardMonths) && carryForwardMonths.length > 0) {
      carryForwardMonths.forEach((entry) => {
        let srcAy = targetYear;
        let idx = 0;

        if (entry && typeof entry === 'object') {
          srcAy = typeof entry.academicYear === 'string' && /^\d{4}-\d{4}$/.test(entry.academicYear.trim())
            ? entry.academicYear.trim()
            : targetYear;
          if (entry.monthIndex !== undefined && entry.monthIndex !== null) {
            idx = Number(entry.monthIndex);
          } else if (typeof entry.month === 'string') {
            idx = MONTH_NAMES.indexOf(entry.month.trim()) + 1;
          }
        } else if (typeof entry === 'string' && entry.includes('__')) {
          const [ayPart, idxPart] = entry.split('__');
          if (/^\d{4}-\d{4}$/.test(ayPart.trim())) {
            srcAy = ayPart.trim();
            idx = Number(idxPart);
          }
        } else {
          idx = typeof entry === 'number' || /^\d+$/.test(String(entry))
            ? Number(entry)
            : (MONTH_NAMES.indexOf(String(entry).trim()) + 1);
        }

        const ayComparison = compareAcademicYears(srcAy, targetYear);
        const isValidEarlierSession = ayComparison < 0 && idx >= 1 && idx <= 12;
        const isValidEarlierMonth = srcAy === targetYear && idx >= 1 && idx < monthIndex;
        if (isValidEarlierSession || isValidEarlierMonth) {
          carryTargetsMap.set(getCarryOptionKey(srcAy, idx), { academicYear: srcAy, monthIndex: idx });
        }
      });
    } else if (carryForwardPreviousDue && monthIndex > 1) {
      carryTargetsMap.set(getCarryOptionKey(targetYear, monthIndex - 1), {
        academicYear: targetYear,
        monthIndex: monthIndex - 1
      });
    }

    const carryTargets = Array.from(carryTargetsMap.values()).sort((a, b) => {
      const ayDiff = compareAcademicYears(a.academicYear, b.academicYear);
      return ayDiff !== 0 ? ayDiff : (a.monthIndex - b.monthIndex);
    });

    const prevRecordsToSave = [];
    if (carryTargets.length > 0) {
      let totalNewlyCarried = 0;
      const newlyCarriedLabels = [];

      for (const target of carryTargets) {
        const srcAy = target.academicYear;
        const prevMonthIndex = target.monthIndex;
        const prevMonthName = MONTH_NAMES[prevMonthIndex - 1];
        const prevActualYear = getMonthYear(srcAy, prevMonthIndex);

        let prevRecord = await withSession(FeeRecord.findOne({
          student: studentId,
          academicYear: srcAy,
          monthIndex: prevMonthIndex
        }));

        if (!prevRecord) {
          let srcClass = student.class;
          if (srcAy !== targetYear) {
            const anySrcRec = await withSession(FeeRecord.findOne({
              student: studentId,
              academicYear: srcAy
            }).lean());
            srcClass = inferPriorSessionClass(student, srcAy, anySrcRec ? [anySrcRec] : []);
          }

          const prevFeeConfig = await withSession(MonthlyFee.findOne({
            class: srcClass,
            academicYear: srcAy,
            monthIndex: prevMonthIndex
          })) || await withSession(MonthlyFee.findOne({
            class: srcClass,
            month: prevMonthName,
            year: prevActualYear
          }));

          if (prevFeeConfig) {
            prevRecord = new FeeRecord({
              student: studentId,
              class: srcClass,
              section: student.section,
              academicYear: srcAy,
              month: prevMonthName,
              monthIndex: prevMonthIndex,
              year: prevActualYear,
              isConfigured: true,
              tuitionFee: prevFeeConfig.amountDue,
              transportFee: stTransport,
              amountDue: prevFeeConfig.amountDue + stTransport,
              otherFee: 0,
              otherFees: [],
              amountPaid: 0,
              payments: []
            });
          }
        }

        if (prevRecord) {
          const prevSettled = (Number(prevRecord.amountPaid) || 0) + (Number(prevRecord.compensationAmount) || 0);
          const carriedAmount = Math.max(0, (Number(prevRecord.amountDue) || 0) - prevSettled);

          if (carriedAmount > 0) {
            totalNewlyCarried += carriedAmount;
            const sourceLabel = srcAy === targetYear
              ? prevRecord.month
              : `${prevRecord.month} ${prevActualYear} (${srcAy})`;
            newlyCarriedLabels.push(sourceLabel);

            prevRecord.carriedForwardTo = {
              month,
              year: actualYear,
              academicYear: targetYear,
              amount: (Number(prevRecord.carriedForwardTo?.amount) || 0) + carriedAmount,
              carriedAt: new Date()
            };
            prevRecord.amountDue = prevSettled;
            prevRecordsToSave.push(prevRecord);
          }
        }
      }

      if (totalNewlyCarried > 0) {
        const existingCarriedAmount = Number(record.carriedForwardFrom?.amount) || 0;
        const existingMonths = (record.carriedForwardFrom?.month || '')
          .split(',')
          .map(s => s.trim())
          .filter(Boolean);
        const mergedMonths = [...existingMonths];
        newlyCarriedLabels.forEach((mLabel) => {
          if (!mergedMonths.includes(mLabel)) mergedMonths.push(mLabel);
        });

        record.amountDue += totalNewlyCarried;
        record.carriedForwardFrom = {
          month: mergedMonths.join(', '),
          year: actualYear,
          academicYear: carryTargets.map(t => t.academicYear).every(ay => ay !== targetYear)
            ? carryTargets[0].academicYear
            : (record.carriedForwardFrom?.academicYear || targetYear),
          amount: existingCarriedAmount + totalNewlyCarried
        };
      }
    }

    const priorAmountPaid = Number(record.amountPaid) || 0;
    const priorComp = Number(record.compensationAmount) || 0;
    const priorSettled = priorAmountPaid + priorComp;
    const openingDues = Math.max(0, record.amountDue - priorSettled);

    const recTransport = (record.transportFee !== undefined && record.transportFee !== null && record.transportFee > 0)
      ? record.transportFee
      : (record.tuitionFee !== undefined && record.transportFee === 0 ? 0 : stTransport);
    const recOther = Number(record.otherFee) || 0;
    const recOtherType = record.otherFeeType || 'Other Fee';
    const recCarried = Number(record.carriedForwardFrom?.amount) || 0;
    const recTuition = (record.tuitionFee !== undefined && record.tuitionFee !== null && record.tuitionFee > 0)
      ? record.tuitionFee
      : Math.max(0, record.amountDue - recCarried - recTransport - recOther);

    const fromLabel = record.carriedForwardFrom?.month || '';
    const hasEmbeddedSession = /\(\d{4}-\d{4}\)/.test(fromLabel);
    const carriedNoteStr = recCarried > 0
      ? `Includes ₹${recCarried} carried forward from ${fromLabel}${hasEmbeddedSession ? '' : ` ${record.carriedForwardFrom?.year || actualYear}`}`
      : '';

    // Compute remaining unpaid dues per category BEFORE this payment
    let priorPaidCarried = Number(record.carriedPaid) || 0;
    let priorPaidTuition = Number(record.tuitionPaid) || 0;
    let priorPaidTransport = Number(record.transportPaid) || 0;
    let priorPaidOther = Number(record.otherPaid) || 0;

    if ((priorPaidCarried + priorPaidTuition + priorPaidTransport + priorPaidOther) === 0 && priorAmountPaid > 0) {
      let remLegacy = priorAmountPaid;
      priorPaidCarried = Math.min(remLegacy, recCarried);
      remLegacy = Math.max(0, remLegacy - priorPaidCarried);
      priorPaidTuition = Math.min(remLegacy, recTuition);
      remLegacy = Math.max(0, remLegacy - priorPaidTuition);
      priorPaidTransport = Math.min(remLegacy, recTransport);
      remLegacy = Math.max(0, remLegacy - priorPaidTransport);
      priorPaidOther = Math.min(remLegacy, recOther);
    }

    // Allocate prior compensation in order: Tuition -> Transport -> Other -> Carried
    let remPriorComp = priorComp;
    const priorCompTuition = Math.min(remPriorComp, Math.max(0, recTuition - priorPaidTuition));
    remPriorComp = Math.max(0, remPriorComp - priorCompTuition);
    const priorCompTransport = Math.min(remPriorComp, Math.max(0, recTransport - priorPaidTransport));
    remPriorComp = Math.max(0, remPriorComp - priorCompTransport);
    const priorCompOther = Math.min(remPriorComp, Math.max(0, recOther - priorPaidOther));
    remPriorComp = Math.max(0, remPriorComp - priorCompOther);
    const priorCompCarried = Math.min(remPriorComp, Math.max(0, recCarried - priorPaidCarried));

    const carriedDues = Math.max(0, recCarried - priorPaidCarried - priorCompCarried);
    const tuitionDues = Math.max(0, recTuition - priorPaidTuition - priorCompTuition);
    const transportDues = Math.max(0, recTransport - priorPaidTransport - priorCompTransport);
    const otherDues = Math.max(0, recOther - priorPaidOther - priorCompOther);

    // Calculate received amounts for THIS payment per category
    let remPayment = paymentAmount;

    const carriedReceived = (carriedPaid !== undefined && carriedPaid !== null)
      ? Math.max(0, Number(carriedPaid) || 0)
      : Math.min(remPayment, carriedDues);
    remPayment = Math.max(0, remPayment - carriedReceived);

    const tuitionReceived = (tuitionPaid !== undefined && tuitionPaid !== null)
      ? Math.max(0, Number(tuitionPaid) || 0)
      : Math.min(remPayment, tuitionDues);
    remPayment = Math.max(0, remPayment - tuitionReceived);

    const transportReceived = (transportPaid !== undefined && transportPaid !== null)
      ? Math.max(0, Number(transportPaid) || 0)
      : Math.min(remPayment, transportDues);
    remPayment = Math.max(0, remPayment - transportReceived);

    const incomingOtherPaidMap = new Map();
    if (otherFeesPaid !== undefined && Array.isArray(otherFeesPaid)) {
      otherFeesPaid.forEach((item) => {
        const cat = (item.category || '').trim();
        if (cat) {
          incomingOtherPaidMap.set(cat, (incomingOtherPaidMap.get(cat) || 0) + Math.max(0, Number(item.paid) || 0));
        }
      });
    }

    let otherReceived = 0;
    if (otherFeesPaid !== undefined && Array.isArray(otherFeesPaid)) {
      otherReceived = Array.from(incomingOtherPaidMap.values()).reduce((sum, val) => sum + val, 0);
    } else {
      otherReceived = (otherPaid !== undefined && otherPaid !== null)
        ? Math.max(0, Number(otherPaid) || 0)
        : Math.min(remPayment, otherDues);
    }

    const hasExplicitBreakdown =
      carriedPaid !== undefined ||
      tuitionPaid !== undefined ||
      transportPaid !== undefined ||
      otherPaid !== undefined ||
      (otherFeesPaid !== undefined && Array.isArray(otherFeesPaid));

    if (hasExplicitBreakdown) {
      const breakdownTotal = carriedReceived + tuitionReceived + transportReceived + otherReceived;
      if (Math.abs(breakdownTotal - paymentAmount) > 0.01) {
        res.status(400);
        throw new Error('Category payment breakdown must sum to the total payment amount.');
      }
      if (tuitionReceived > tuitionDues + 0.01) {
        res.status(400);
        throw new Error(`Tuition payment (₹${tuitionReceived}) exceeds remaining tuition due (₹${tuitionDues}).`);
      }
      if (transportReceived > transportDues + 0.01) {
        res.status(400);
        throw new Error(`Transport payment (₹${transportReceived}) exceeds remaining transport due (₹${transportDues}).`);
      }
      if (otherReceived > otherDues + 0.01) {
        res.status(400);
        throw new Error(`Other fee payment (₹${otherReceived}) exceeds remaining due (₹${otherDues}).`);
      }
      if (carriedReceived > carriedDues + 0.01) {
        res.status(400);
        throw new Error(`Carried due payment (₹${carriedReceived}) exceeds remaining carried due (₹${carriedDues}).`);
      }
    }

    if (paymentAmount > openingDues + 0.01) {
      res.status(400);
      throw new Error(`Total payment (₹${paymentAmount}) exceeds remaining dues balance (₹${openingDues}).`);
    }

    // Track per-otherFee opening dues, payment received, and remaining balance
    let remOtherForGreedy = otherReceived;
    let remPriorOtherSettled = priorPaidOther + priorCompOther;
    const paymentOtherFees = [];

    if (record.otherFees && record.otherFees.length > 0) {
      const hasExplicitItemPaid = record.otherFees.some(f => (Number(f.paid) || 0) > 0);
      const hasExplicitIncomingOther = otherFeesPaid !== undefined && Array.isArray(otherFeesPaid);

      record.otherFees = record.otherFees.map(fee => {
        const feeAmount = Number(fee.amount) || 0;
        const catKey = (fee.category || '').trim();
        const explicitPrevPaid = Number(fee.paid) || 0;
        const prevSettledItem = hasExplicitItemPaid
          ? Math.min(feeAmount, explicitPrevPaid)
          : Math.min(feeAmount, remPriorOtherSettled);
        if (!hasExplicitItemPaid) {
          remPriorOtherSettled = Math.max(0, remPriorOtherSettled - prevSettledItem);
        }
        const itemOpeningDues = Math.max(0, feeAmount - prevSettledItem);

        let paidThisTime = 0;
        if (hasExplicitIncomingOther) {
          paidThisTime = incomingOtherPaidMap.get(catKey) || 0;
          incomingOtherPaidMap.set(catKey, 0); // Prevent double-counting duplicate category rows
          if (paidThisTime > itemOpeningDues + 0.01) {
            res.status(400);
            throw new Error(`Payment for "${fee.category}" (₹${paidThisTime}) exceeds remaining due (₹${itemOpeningDues}).`);
          }
        } else {
          paidThisTime = Math.min(remOtherForGreedy, itemOpeningDues);
          remOtherForGreedy = Math.max(0, remOtherForGreedy - paidThisTime);
        }
        fee.paid = explicitPrevPaid + paidThisTime;

        paymentOtherFees.push({
          category: fee.category,
          amount: feeAmount,
          openingDues: itemOpeningDues,
          paid: paidThisTime
        });

        return fee;
      });

      if (!hasExplicitIncomingOther && remOtherForGreedy > 0 && paymentOtherFees.length > 0) {
        paymentOtherFees[paymentOtherFees.length - 1].paid += remOtherForGreedy;
        const lastCategory = paymentOtherFees[paymentOtherFees.length - 1].category;
        const recFee = record.otherFees.find(of => of.category === lastCategory);
        if (recFee) recFee.paid += remOtherForGreedy;
      }
    } else if (otherDues > 0 || otherReceived > 0) {
      paymentOtherFees.push({
        category: recOtherType,
        amount: recOther,
        openingDues: otherDues,
        paid: otherReceived
      });
    }

    const compAmount = (month === 'March' && parsedComp > 0) ? parsedComp : 0;
    if (paymentAmount + compAmount > openingDues + 0.01) {
      res.status(400);
      throw new Error(`Combined payment and March compensation (₹${paymentAmount + compAmount}) cannot exceed remaining dues (₹${openingDues}).`);
    }
    const compRemark = (month === 'March' && compAmount > 0)
      ? (compensationRemark || compensationAuthority || '').trim()
      : '';

    // Allocate THIS compensation across remaining category balances: Tuition -> Transport -> Other -> Carried
    let remThisComp = compAmount;
    const compTuition = Math.min(remThisComp, Math.max(0, tuitionDues - tuitionReceived));
    remThisComp = Math.max(0, remThisComp - compTuition);
    const compTransport = Math.min(remThisComp, Math.max(0, transportDues - transportReceived));
    remThisComp = Math.max(0, remThisComp - compTransport);
    const compOther = Math.min(remThisComp, Math.max(0, otherDues - otherReceived));
    remThisComp = Math.max(0, remThisComp - compOther);
    const compCarried = Math.min(remThisComp, Math.max(0, carriedDues - carriedReceived));

    const receiptNo = await generateReceiptNo(targetYear);

    record.payments.push({
      amount: paymentAmount,
      paymentMode: paymentMode || 'Cash',
      receiptNo,
      date: new Date(),
      remark: remark || `Monthly Fee for ${month}`,
      tuitionFee: recTuition,
      transportFee: recTransport,
      otherFee: recOther,
      otherFeeType: recOtherType,
      otherFees: paymentOtherFees.map(({ category, amount: amt, paid }) => ({ category, amount: amt, paid })),
      carriedForwardFrom: record.carriedForwardFrom?.amount > 0 ? record.carriedForwardFrom : undefined,
      carriedNote: carriedNoteStr,
      tuitionPaid: tuitionReceived,
      transportPaid: transportReceived,
      otherPaid: otherReceived,
      carriedPaid: carriedReceived,
      compensationAmount: compAmount,
      compensationRemark: compRemark
    });

    record.amountPaid += paymentAmount;
    record.tuitionPaid = priorPaidTuition + tuitionReceived;
    record.transportPaid = priorPaidTransport + transportReceived;
    record.otherPaid = priorPaidOther + otherReceived;
    record.carriedPaid = priorPaidCarried + carriedReceived;
    if (compAmount > 0) {
      record.compensationAmount = priorComp + compAmount;
      record.compensationRemark = compRemark;
    }

    for (const prevRec of prevRecordsToSave) {
      await prevRec.save(session ? { session } : undefined);
    }
    await record.save(session ? { session } : undefined);

    const closingBalance = Math.max(0, record.amountDue - (record.amountPaid + (record.compensationAmount || 0)));

    const carriedBalance = Math.max(0, carriedDues - carriedReceived - compCarried);
    const tuitionBalance = Math.max(0, tuitionDues - tuitionReceived - compTuition);
    const transportBalance = Math.max(0, transportDues - transportReceived - compTransport);

    const feeItems = [];

    if (tuitionDues > 0 || tuitionReceived > 0) {
      feeItems.push({
        particular: `Tuition Fee - ${month} ${actualYear}`,
        dueDate: new Date(),
        dues: tuitionDues,
        received: tuitionReceived,
        balance: tuitionBalance
      });
    }

    if (transportDues > 0 || transportReceived > 0) {
      feeItems.push({
        particular: `Transport Fee (${student.transportRoute || 'School Bus'}) - ${month} ${actualYear}`,
        dueDate: new Date(),
        dues: transportDues,
        received: transportReceived,
        balance: transportBalance
      });
    }

    let remCompOther = compOther;
    paymentOtherFees.forEach(fee => {
      const feeDues = fee.openingDues !== undefined ? fee.openingDues : (fee.amount || 0);
      const feeReceived = fee.paid || 0;
      const itemComp = Math.min(remCompOther, Math.max(0, feeDues - feeReceived));
      remCompOther = Math.max(0, remCompOther - itemComp);
      const feeBalance = Math.max(0, feeDues - feeReceived - itemComp);

      if (feeDues > 0 || feeReceived > 0) {
        feeItems.push({
          particular: `${fee.category} - ${month} ${actualYear}`,
          dueDate: new Date(),
          dues: feeDues,
          received: feeReceived,
          balance: feeBalance
        });
      }
    });

    if (carriedDues > 0 || carriedReceived > 0) {
      feeItems.push({
        particular: `Previous month due (carried forward from ${record.carriedForwardFrom?.month}) - ${month} ${actualYear}`,
        dueDate: new Date(),
        dues: carriedDues,
        received: carriedReceived,
        balance: carriedBalance
      });
    }

    if (feeItems.length === 0) {
      feeItems.push({
        particular: `Monthly Fee - ${month} ${actualYear}`,
        dueDate: new Date(),
        dues: openingDues,
        received: paymentAmount,
        balance: closingBalance
      });
    }

    // Synchronize receipt in FeePayment collection with accurate Opening Dues & Closing Balance
    const [createdPayment] = await FeePayment.create(
      [{
        student: studentId,
        receiptNo,
        receiptDate: new Date(),
        academicYear: targetYear,
        month,
        year: actualYear,
        tuitionFee: recTuition,
        transportFee: recTransport,
        otherFee: recOther,
        otherFeeType: recOtherType,
        otherFees: record.otherFees || [],
        carriedForwardFrom: record.carriedForwardFrom?.amount > 0 ? record.carriedForwardFrom : undefined,
        carriedNote: carriedNoteStr,
        feeItems,
        totalDues: openingDues,
        totalReceived: paymentAmount,
        totalBalance: closingBalance,
        compensationAmount: compAmount,
        compensationRemark: compRemark,
        paymentMode: paymentMode || 'Cash',
        remark: remark || `Monthly Fee payment for ${month}`,
        collectedBy: req.admin._id
      }],
      session ? { session } : undefined
    );

    return { record, feePayment: createdPayment, compAmount };
  });

  await feePayment.populate('student', FEE_STUDENT_POPULATE_FIELDS);

  // Invalidate in-memory dashboard cache so metrics update instantly
  dashboardCache = { data: null, expiresAt: 0 };

  res.status(200).json({
    success: true,
    message: `Payment of ₹${paymentAmount} recorded for ${month} ${actualYear}${compAmount > 0 ? ` (with ₹${compAmount} March compensation)` : ''}`,
    data: record,
    payment: feePayment
  });
});

// @desc    Set or update individual student monthly fee amount
// @route   PUT /api/fees/monthly/student-fee
// @access  Private (Admin)
const setIndividualStudentMonthlyFee = asyncHandler(async (req, res) => {
  const { studentId, month, year, amountDue, tuitionFee, transportFee, otherFee, otherFeeType, otherFees } = req.body;

  if (!studentId || !month || !year) {
    res.status(400);
    throw new Error('Please provide studentId, month, and year');
  }

  const student = await Student.findById(studentId);
  if (!student) {
    res.status(404);
    throw new Error('Student not found');
  }

  const parsedTuition = (tuitionFee !== undefined && tuitionFee !== '') ? Number(tuitionFee) : undefined;
  const parsedTransport = (transportFee !== undefined && transportFee !== '') ? Number(transportFee) : undefined;
  if (parsedTuition !== undefined && (!Number.isFinite(parsedTuition) || parsedTuition < 0)) {
    res.status(400);
    throw new Error('Tuition fee cannot be negative');
  }
  if (parsedTransport !== undefined && (!Number.isFinite(parsedTransport) || parsedTransport < 0)) {
    res.status(400);
    throw new Error('Transport fee cannot be negative');
  }
  if (otherFee !== undefined && otherFee !== '' && (!Number.isFinite(Number(otherFee)) || Number(otherFee) < 0)) {
    res.status(400);
    throw new Error('Other fee cannot be negative');
  }

  const numYear = Number(year);
  const {
    monthIndex,
    academicYear: targetYear,
    actualYear
  } = resolveMonthContext({ month, year: numYear, academicYear: req.body.academicYear });

  // Find existing FeeRecord first so we can preserve otherFees[].paid and carriedForwardFrom
  let record = await FeeRecord.findOne({
    student: studentId,
    academicYear: targetYear,
    monthIndex
  }) || await FeeRecord.findOne({
    student: studentId,
    month,
    year: actualYear
  });

  if (record && (Number(record.carriedForwardTo?.amount) || 0) > 0) {
    res.status(400);
    throw new Error(`Dues for ${month} ${actualYear} have already been carried forward to ${record.carriedForwardTo.month}. Please adjust ${record.carriedForwardTo.month} instead.`);
  }

  const aggregateByCategory = (items = [], field = 'amount') => {
    const totals = new Map();
    items.forEach((item) => {
      const cat = (item?.category || '').trim();
      if (cat) {
        totals.set(cat, (totals.get(cat) || 0) + Math.max(0, Number(item?.[field]) || 0));
      }
    });
    return totals;
  };

  let mergedOtherFees = undefined;
  let parsedOther = 0;
  let computedOtherFeeType = '';

  if (otherFees !== undefined && Array.isArray(otherFees)) {
    const existingPaidMap = aggregateByCategory(record?.otherFees || [], 'paid');
    const incomingAmountMap = aggregateByCategory(otherFees, 'amount');
    for (const [cat, paidAmt] of existingPaidMap.entries()) {
      if (paidAmt > 0 && (incomingAmountMap.get(cat) || 0) + 0.01 < paidAmt) {
        res.status(400);
        throw new Error(`Cannot remove or reduce "${cat}" below already paid amount (₹${paidAmt}).`);
      }
    }
    mergedOtherFees = mergeOtherFeesPreservingPaid(record?.otherFees || [], otherFees);
    parsedOther = mergedOtherFees.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    computedOtherFeeType = mergedOtherFees.filter(i => i.amount > 0).map(item => item.category).filter(Boolean).join(', ');
  } else if (otherFee !== undefined) {
    parsedOther = Math.max(0, Number(otherFee) || 0);
    if (record && parsedOther + 0.01 < (Number(record.otherPaid) || 0)) {
      res.status(400);
      throw new Error(`Cannot reduce other fees below already paid amount (₹${record.otherPaid}).`);
    }
    computedOtherFeeType = otherFeeType || 'Other Fee';
    mergedOtherFees = mergeOtherFeesPreservingPaid(record?.otherFees || [], [{ category: computedOtherFeeType, amount: parsedOther }]);
  } else if (record) {
    parsedOther = Number(record.otherFee) || 0;
    computedOtherFeeType = record.otherFeeType || '';
  }

  const totalAmountDue = (parsedTuition !== undefined || parsedTransport !== undefined || otherFees !== undefined || otherFee !== undefined)
    ? ((parsedTuition || 0) + (parsedTransport || 0) + parsedOther)
    : Number(amountDue);

  if (isNaN(totalAmountDue) || totalAmountDue < 0) {
    res.status(400);
    throw new Error('Fee amount cannot be negative');
  }

  if (record && parsedOther + 0.01 < (Number(record.otherPaid) || 0)) {
    res.status(400);
    throw new Error(`Cannot reduce other fees below already paid amount (₹${record.otherPaid}).`);
  }

  if (!record) {
    record = await FeeRecord.create({
      student: studentId,
      class: student.class,
      section: student.section,
      academicYear: targetYear,
      month,
      monthIndex,
      year: actualYear,
      isConfigured: true,
      amountDue: totalAmountDue,
      tuitionFee: parsedTuition !== undefined ? parsedTuition : totalAmountDue,
      transportFee: parsedTransport !== undefined ? parsedTransport : 0,
      otherFee: parsedOther,
      otherFeeType: computedOtherFeeType,
      otherFees: mergedOtherFees || [],
      amountPaid: 0,
      payments: []
    });
  } else {
    const carriedIn = Number(record.carriedForwardFrom?.amount) || 0;
    const settledAmount = (Number(record.amountPaid) || 0) + (Number(record.compensationAmount) || 0);
    if (totalAmountDue + carriedIn + 0.01 < settledAmount) {
      res.status(400);
      throw new Error(`Cannot set monthly fee below already settled amount (₹${settledAmount}).`);
    }
    record.amountDue = totalAmountDue + carriedIn;
    if (parsedTuition !== undefined) record.tuitionFee = parsedTuition;
    if (parsedTransport !== undefined) record.transportFee = parsedTransport;
    record.otherFee = parsedOther;
    record.otherFeeType = computedOtherFeeType;
    if (mergedOtherFees !== undefined) {
      record.otherFees = mergedOtherFees;
    }
    record.academicYear = targetYear;
    record.year = actualYear;
    record.isConfigured = true;
    await record.save();
  }

  // Invalidate in-memory dashboard cache
  dashboardCache = { data: null, expiresAt: 0 };

  res.status(200).json({
    success: true,
    message: `Monthly fee for ${[student.firstName, student.lastName].filter(Boolean).join(' ')} (${month} ${actualYear}) set to ₹${totalAmountDue}`,
    data: record
  });
});

const invalidateDashboardCache = () => {
  dashboardCache = { data: null, expiresAt: 0 };
};

module.exports = {
  collectFee,
  getFeeHistoryByStudent,
  updateStudentDues,
  getStudentFeeSummary,
  getDashboardStats,
  setMonthlyFeeConfig,
  getMonthlyFeeConfig,
  getClassMonthlyFeeOverview,
  getStudentMonthlyFees,
  collectMonthlyFeePayment,
  setIndividualStudentMonthlyFee,
  invalidateDashboardCache
};
