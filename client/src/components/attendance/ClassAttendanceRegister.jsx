import React, { useState, useEffect, useCallback, useRef } from 'react';
import { getClassMonthlyRegister, markStudentAttendanceBulk } from '../../services/attendanceService';
import { useBranding } from '../../utils/brandingConfig';
import { ATTENDANCE_YEARS, getLocalDateString } from '../../utils/themeConstants';
import { printElement } from '../../utils/printElement';
import ClassSectionFilter from '../common/ClassSectionFilter';
import LoadingSpinner from '../common/LoadingSpinner';
import StatCard from '../common/StatCard';
import Modal from '../common/Modal';
import { 
  Calendar, 
  UserCheck, 
  CheckCircle2, 
  XCircle, 
  Clock, 
  Printer, 
  Search,
  Users,
  Percent,
  Check,
  X,
  Edit3
} from 'lucide-react';
import toast from 'react-hot-toast';

const MONTH_OPTIONS = [
  { value: 4, name: 'April' },
  { value: 5, name: 'May' },
  { value: 6, name: 'June' },
  { value: 7, name: 'July' },
  { value: 8, name: 'August' },
  { value: 9, name: 'September' },
  { value: 10, name: 'October' },
  { value: 11, name: 'November' },
  { value: 12, name: 'December' },
  { value: 1, name: 'January' },
  { value: 2, name: 'February' },
  { value: 3, name: 'March' }
];

const ClassAttendanceRegister = ({ 
  initialClass = '10th', 
  initialSection = 'A',
  selectedClass: controlledClass,
  selectedSection: controlledSection,
  onClassChange,
  onSectionChange,
  onSwitchToDailyMark = null
}) => {
  const { branding } = useBranding();
  const [internalClass, setInternalClass] = useState(initialClass);
  const [internalSection, setInternalSection] = useState(initialSection);
  const selectedClass = controlledClass !== undefined ? controlledClass : internalClass;
  const selectedSection = controlledSection !== undefined ? controlledSection : internalSection;
  const setSelectedClass = onClassChange || setInternalClass;
  const setSelectedSection = onSectionChange || setInternalSection;
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [searchQuery, setSearchQuery] = useState('');

  const [loading, setLoading] = useState(false);
  const [registerData, setRegisterData] = useState(null);

  // Quick Cell Edit Modal / Popover State
  const [editCell, setEditCell] = useState(null); // { student, day, date, status, remark }
  const [editStatus, setEditStatus] = useState('Present');
  const [editRemark, setEditRemark] = useState('');
  const [savingCell, setSavingCell] = useState(false);

  const printRef = useRef(null);

  const fetchRegister = useCallback(async () => {
    if (!selectedClass || !selectedSection) return;
    setLoading(true);
    try {
      const res = await getClassMonthlyRegister({
        class: selectedClass,
        section: selectedSection,
        month: selectedMonth,
        year: selectedYear
      });
      if (res?.data) {
        setRegisterData(res.data);
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to fetch class monthly attendance register');
    } finally {
      setLoading(false);
    }
  }, [selectedClass, selectedSection, selectedMonth, selectedYear]);

  useEffect(() => {
    fetchRegister();
  }, [fetchRegister]);

  // Quick inline status change save
  const handleSaveCell = async () => {
    if (!editCell || !editCell.date) return;
    setSavingCell(true);
    const toastId = toast.loading('Updating attendance...');
    try {
      await markStudentAttendanceBulk({
        date: editCell.date,
        class: selectedClass,
        section: selectedSection,
        records: [
          {
            studentId: editCell.student._id,
            status: editStatus,
            remark: editRemark.trim()
          }
        ]
      });

      // Optimistically update local register state
      setRegisterData((prev) => {
        if (!prev) return prev;
        const updatedStudents = prev.students.map((stRow) => {
          if (stRow.student._id !== editCell.student._id) return stRow;

          const oldDayRecord = stRow.attendance[editCell.day] || {};

          const newAttendance = {
            ...stRow.attendance,
            [editCell.day]: {
              ...oldDayRecord,
              status: editStatus,
              remark: editRemark.trim()
            }
          };

          // Recalculate student stats (only for valid calendar days)
          let present = 0;
          let absent = 0;
          let leave = 0;
          let notMarked = 0;

          Object.values(newAttendance).forEach((rec) => {
            if (!rec.isValidDay) return;
            if (rec.status === 'Present') present++;
            else if (rec.status === 'Absent') absent++;
            else if (rec.status === 'Leave') leave++;
            else if (rec.status === 'Not Marked') notMarked++;
          });

          const totalMarked = present + absent + leave;
          const percentage = totalMarked > 0 ? Math.round((present / totalMarked) * 100) : 0;

          return {
            ...stRow,
            attendance: newAttendance,
            stats: {
              present,
              absent,
              leave,
              notMarked,
              totalMarked,
              percentage
            }
          };
        });

        // Recalculate dailyStats
        const updatedDailyStats = { ...prev.dailyStats };
        if (updatedDailyStats[editCell.day]) {
          let dayPresent = 0;
          let dayAbsent = 0;
          let dayLeave = 0;
          let dayTotal = 0;

          updatedStudents.forEach((s) => {
            const st = s.attendance[editCell.day]?.status;
            if (st === 'Present') dayPresent++;
            else if (st === 'Absent') dayAbsent++;
            else if (st === 'Leave') dayLeave++;
            if (st === 'Present' || st === 'Absent' || st === 'Leave') dayTotal++;
          });

          updatedDailyStats[editCell.day] = {
            ...updatedDailyStats[editCell.day],
            present: dayPresent,
            absent: dayAbsent,
            leave: dayLeave,
            totalMarked: dayTotal
          };
        }

        return {
          ...prev,
          students: updatedStudents,
          dailyStats: updatedDailyStats
        };
      });

      toast.success('Attendance updated', { id: toastId });
      setEditCell(null);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to update attendance', { id: toastId });
    } finally {
      setSavingCell(false);
    }
  };

  const handleCellClick = (student, dayInfo, dayRecord) => {
    // If day is not a valid day in the current month, disable edit
    if (!dayInfo.isValidDay) return;

    const initialSt = (dayRecord?.status === 'Not Marked' || dayRecord?.status === 'Sunday')
      ? 'Present'
      : dayRecord?.status || 'Present';

    setEditCell({
      student,
      day: dayInfo.day,
      date: dayInfo.date,
      dayOfWeek: dayInfo.dayOfWeek,
      currentStatus: dayRecord?.status || 'Not Marked'
    });
    setEditStatus(initialSt);
    setEditRemark(dayRecord?.remark || '');
  };

  const handlePrint = () => {
    if (!printRef.current) return;
    const title = `Attendance_Register_${selectedClass}_${selectedSection}_${registerData?.monthName || ''}_${selectedYear}`;
    printElement(printRef.current, title, { landscape: true, margin: '3mm' });
  };

  // Filter students based on search query
  const filteredStudents = registerData?.students.filter((stRow) => {
    if (!searchQuery.trim()) return true;
    const query = searchQuery.toLowerCase().trim();
    const name = stRow.student.fullName?.toLowerCase() || '';
    const roll = stRow.student.rollNo?.toLowerCase() || '';
    const serial = stRow.student.serialNo?.toLowerCase() || '';
    const father = stRow.student.fatherName?.toLowerCase() || '';
    return name.includes(query) || roll.includes(query) || serial.includes(query) || father.includes(query);
  }) || [];

  // Summary statistics across whole class
  const classTotals = registerData ? {
    totalStudents: registerData.students.length,
    overallPresentCount: registerData.students.reduce((acc, s) => acc + s.stats.present, 0),
    overallAbsentCount: registerData.students.reduce((acc, s) => acc + s.stats.absent, 0),
    overallLeaveCount: registerData.students.reduce((acc, s) => acc + s.stats.leave, 0),
    avgPercentage: registerData.students.length > 0
      ? Math.round(registerData.students.reduce((acc, s) => acc + s.stats.percentage, 0) / registerData.students.length)
      : 0
  } : { totalStudents: 0, overallPresentCount: 0, overallAbsentCount: 0, overallLeaveCount: 0, avgPercentage: 0 };

  const getCellBadge = (status, isSunday, isValidDay) => {
    if (!isValidDay) {
      return (
        <span className="inline-flex h-5 w-full items-center justify-center text-[10px] text-gray-300 font-normal select-none">
          /
        </span>
      );
    }
    if (status === 'Present') {
      return (
        <span className="inline-flex h-5 w-5 items-center justify-center rounded font-bold text-[10px] bg-emerald-100 text-emerald-800 border border-emerald-300">
          P
        </span>
      );
    }
    if (status === 'Absent') {
      return (
        <span className="inline-flex h-5 w-5 items-center justify-center rounded font-bold text-[10px] bg-rose-100 text-rose-800 border border-rose-300">
          A
        </span>
      );
    }
    if (status === 'Leave') {
      return (
        <span className="inline-flex h-5 w-5 items-center justify-center rounded font-bold text-[10px] bg-amber-100 text-amber-800 border border-amber-300">
          L
        </span>
      );
    }
    if (isSunday || status === 'Sunday') {
      return (
        <span className="inline-flex h-5 w-5 items-center justify-center rounded font-bold text-[9px] bg-purple-100/80 text-purple-700 border border-purple-200">
          S
        </span>
      );
    }
    return (
      <span className="inline-flex h-5 w-5 items-center justify-center rounded text-[10px] text-gray-300 font-medium hover:bg-gray-200 hover:text-gray-600 transition-colors">
        -
      </span>
    );
  };

  const todayStr = getLocalDateString();

  return (
    <div className="space-y-6">
      {/* 1. Control Toolbar (Hidden during print) */}
      <div className="rounded-card border border-gray-200 bg-white p-5 shadow-flat space-y-4 no-print">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <ClassSectionFilter
              selectedClass={selectedClass}
              onClassChange={setSelectedClass}
              selectedSection={selectedSection}
              onSectionChange={setSelectedSection}
              showAllOption={false}
            />

            {/* Month Picker */}
            <div className="flex items-center gap-1.5">
              <label className="text-xs font-bold text-gray-500 uppercase tracking-wider">Month:</label>
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-bold text-gray-900 shadow-xs focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>{m.name}</option>
                ))}
              </select>
            </div>

            {/* Year Picker */}
            <div className="flex items-center gap-1.5">
              <label className="text-xs font-bold text-gray-500 uppercase tracking-wider">Year:</label>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-bold text-gray-900 shadow-xs focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
              >
                {ATTENDANCE_YEARS.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onSwitchToDailyMark && (
              <button
                onClick={onSwitchToDailyMark}
                className="flex items-center gap-1.5 rounded-lg bg-navy-900 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-navy-800 transition-colors"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Mark Today's Attendance
              </button>
            )}

            <button
              onClick={handlePrint}
              className="flex items-center gap-1.5 rounded-lg border border-navy-900 bg-white px-3.5 py-1.5 text-xs font-bold text-navy-900 hover:bg-navy-50 transition-colors shadow-xs"
            >
              <Printer className="h-3.5 w-3.5" />
              Print Register
            </button>
          </div>
        </div>

        {/* Student Search bar & Legend */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-gray-150">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-gray-400" />
            <input
              type="text"
              placeholder="Search student by name, roll no, or serial no..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-lg border border-gray-300 pl-8 pr-3 py-1.5 text-xs text-gray-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
            />
          </div>

          {/* Legend Guide */}
          <div className="flex items-center gap-3 text-xs font-bold">
            <span className="text-gray-500 uppercase text-[10px] tracking-wider">Legend:</span>
            <div className="flex items-center gap-1 text-emerald-800">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-emerald-100 border border-emerald-300 text-[10px]">P</span>
              <span className="text-[11px]">Present</span>
            </div>
            <div className="flex items-center gap-1 text-rose-800">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-rose-100 border border-rose-300 text-[10px]">A</span>
              <span className="text-[11px]">Absent</span>
            </div>
            <div className="flex items-center gap-1 text-amber-800">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-amber-100 border border-amber-300 text-[10px]">L</span>
              <span className="text-[11px]">Leave</span>
            </div>
            <div className="flex items-center gap-1 text-purple-800">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-purple-100 border border-purple-300 text-[10px]">S</span>
              <span className="text-[11px]">Sunday</span>
            </div>
            <div className="flex items-center gap-1 text-gray-400">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-gray-100 border border-gray-300 text-[10px]">/</span>
              <span className="text-[11px]">No Day</span>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Monthly Summary Overview Cards (No print) */}
      {registerData && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 no-print">
          <StatCard
            title="Total Students"
            value={classTotals.totalStudents}
            icon={Users}
            variant="navy"
          />
          <StatCard
            title="Total Presents Logged"
            value={classTotals.overallPresentCount}
            icon={CheckCircle2}
            variant="green"
          />
          <StatCard
            title="Total Absents Logged"
            value={classTotals.overallAbsentCount}
            icon={XCircle}
            variant="amber"
          />
          <StatCard
            title="Average Class Attendance"
            value={`${classTotals.avgPercentage}%`}
            icon={Percent}
            variant={classTotals.avgPercentage >= 75 ? 'green' : 'amber'}
          />
        </div>
      )}

      {/* 3. The Register Sheet Matrix */}
      {loading ? (
        <LoadingSpinner message="Generating monthly class attendance register..." />
      ) : !registerData || registerData.students.length === 0 ? (
        <div className="rounded-card border border-gray-200 bg-white p-12 text-center text-gray-500 shadow-flat">
          No active students found in Class {selectedClass} - Section {selectedSection}.
        </div>
      ) : (
        <div ref={printRef} className="rounded-card border border-gray-300 bg-white shadow-flat overflow-hidden">
          {/* Printable Register Header */}
          <div className="p-3 bg-gray-50/90 border-b border-gray-300">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-black text-navy-900 uppercase tracking-tight">
                  Monthly Class Attendance Register
                </h2>
                <p className="text-[11px] sm:text-xs font-bold text-gray-700">
                  {branding.schoolName} | Class: <span className="text-navy-900">{selectedClass} - {selectedSection}</span>
                </p>
              </div>

              <div className="flex items-center gap-3">
                <div className="text-left sm:text-right">
                  <p className="text-xs font-extrabold uppercase text-navy-900">
                    Month: {registerData.monthName} {registerData.year}
                  </p>
                  <p className="text-[10px] sm:text-[11px] text-gray-600 font-semibold">
                    Strength: {registerData.students.length} Students | Class Avg: {classTotals.avgPercentage}%
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Interactive Responsive Grid Table */}
          <div className="overflow-x-auto max-h-[75vh]">
            <table className="w-full border-collapse border border-gray-300 text-left text-[10px]" style={{ minWidth: '980px' }}>
              {/* Column Width Sizing Definition */}
              <colgroup>
                <col style={{ width: '3.5%' }} />
                <col style={{ width: '17.5%' }} />
                {registerData.days.map((d) => (
                  <col key={`col-${d.day}`} style={{ width: '2.1%' }} />
                ))}
                <col style={{ width: '3.5%' }} />
                <col style={{ width: '3.5%' }} />
                <col style={{ width: '3.4%' }} />
                <col style={{ width: '3.5%' }} />
              </colgroup>

              {/* Table Header: Weekday Abbreviations & Date Numbers */}
              <thead className="bg-gray-100 text-gray-900 sticky top-0 z-20 shadow-xs">
                {/* Row 1: Weekday Short Initials */}
                <tr className="border-b border-gray-300 text-[9px] uppercase font-extrabold text-gray-600">
                  <th className="sticky left-0 z-30 bg-gray-100 border border-gray-300 px-1 py-1 text-center">
                    Roll
                  </th>
                  <th className="sticky left-8 z-30 bg-gray-100 border border-gray-300 px-2 py-1">
                    Student Details
                  </th>

                  {/* Day Weekday Headers (1..31) */}
                  {registerData.days.map((d) => (
                    <th
                      key={`wd-${d.day}`}
                      className={`border border-gray-300 px-0.5 py-1 text-center font-bold ${
                        !d.isValidDay
                          ? 'bg-gray-200/90 text-gray-400 font-normal'
                          : d.isSunday
                          ? 'bg-purple-100 text-purple-900 font-black'
                          : d.date === todayStr
                          ? 'bg-blue-100 text-blue-900 font-black'
                          : 'text-gray-700'
                      }`}
                    >
                      {d.isValidDay ? d.dayShort : '-'}
                    </th>
                  ))}

                  {/* Summary Metric Column Headers */}
                  <th className="border border-gray-300 px-1 py-1 text-center bg-emerald-50 text-emerald-900 font-extrabold">
                    P
                  </th>
                  <th className="border border-gray-300 px-1 py-1 text-center bg-rose-50 text-rose-900 font-extrabold">
                    A
                  </th>
                  <th className="border border-gray-300 px-1 py-1 text-center bg-amber-50 text-amber-900 font-extrabold">
                    L
                  </th>
                  <th className="border border-gray-300 px-1 py-1 text-center bg-gray-200 text-navy-950 font-black">
                    %
                  </th>
                </tr>

                {/* Row 2: Date Numbers (1..31) */}
                <tr className="border-b-2 border-gray-400 text-[10px] font-black text-gray-900">
                  <th className="sticky left-0 z-30 bg-gray-100 border border-gray-300 px-1 py-1 text-center text-[9px]">
                    #
                  </th>
                  <th className="sticky left-8 z-30 bg-gray-100 border border-gray-300 px-2 py-1 text-[10px]">
                    Scholar Name
                  </th>

                  {registerData.days.map((d) => (
                    <th
                      key={`num-${d.day}`}
                      className={`border border-gray-300 px-0.5 py-1 text-center font-black ${
                        !d.isValidDay
                          ? 'bg-gray-200/90 text-gray-400 font-normal'
                          : d.isSunday
                          ? 'bg-purple-100 text-purple-900'
                          : d.date === todayStr
                          ? 'bg-blue-100 text-blue-900 ring-1 ring-blue-500'
                          : 'bg-gray-50 text-gray-900'
                      }`}
                      title={d.isValidDay ? `${d.date} (${d.dayOfWeek})` : `Day ${d.day} (N/A in this month)`}
                    >
                      {d.day}
                    </th>
                  ))}

                  <th className="border border-gray-300 px-0.5 py-1 text-center bg-emerald-50 text-emerald-900 text-[9px]">
                    Pres
                  </th>
                  <th className="border border-gray-300 px-0.5 py-1 text-center bg-rose-50 text-rose-900 text-[9px]">
                    Abs
                  </th>
                  <th className="border border-gray-300 px-0.5 py-1 text-center bg-amber-50 text-amber-900 text-[9px]">
                    Leave
                  </th>
                  <th className="border border-gray-300 px-0.5 py-1 text-center bg-gray-200 text-navy-950 text-[9px]">
                    Att%
                  </th>
                </tr>
              </thead>

              {/* Student Rows */}
              <tbody className="divide-y divide-gray-200 font-medium">
                {filteredStudents.map((stRow, idx) => {
                  const { student, attendance, stats } = stRow;
                  return (
                    <tr
                      key={student._id}
                      className="hover:bg-blue-50/40 transition-colors group"
                    >
                      {/* Sticky Roll No Column */}
                      <td className="sticky left-0 z-10 bg-white group-hover:bg-blue-50/70 border border-gray-300 px-1 py-1 text-center font-bold text-gray-900 text-[10px]">
                        {student.rollNo || idx + 1}
                      </td>

                      {/* Sticky Student Name Column */}
                      <td className="sticky left-8 z-10 bg-white group-hover:bg-blue-50/70 border border-gray-300 px-2 py-1">
                        <div>
                          <p className="font-bold text-gray-950 text-[10px] leading-tight truncate max-w-[160px]">
                            {student.fullName}
                          </p>
                          <p className="text-[9px] text-gray-500 font-medium leading-tight truncate max-w-[160px]">
                            SR: {student.serialNo} {student.fatherName ? `| F: ${student.fatherName}` : ''}
                          </p>
                        </div>
                      </td>

                      {/* Days 1..31 Attendance Cells */}
                      {registerData.days.map((d) => {
                        const dayRecord = attendance[d.day];
                        const status = dayRecord?.status || (d.isValidDay ? 'Not Marked' : 'N/A');

                        if (!d.isValidDay) {
                          return (
                            <td
                              key={`cell-${student._id}-${d.day}`}
                              className="border border-gray-300 p-0 text-center bg-gray-100/90 text-gray-300 select-none pointer-events-none"
                              title={`Day ${d.day} is not in this month`}
                            >
                              <span className="inline-flex h-5 w-full items-center justify-center text-[10px] text-gray-300 font-normal">
                                /
                              </span>
                            </td>
                          );
                        }

                        return (
                          <td
                            key={`cell-${student._id}-${d.day}`}
                            onClick={() => handleCellClick(student, d, dayRecord)}
                            className={`border border-gray-300 p-0.5 text-center cursor-pointer select-none transition-all ${
                              d.isSunday
                                ? 'bg-purple-50/50'
                                : d.date === todayStr
                                ? 'bg-blue-50/40 font-bold'
                                : ''
                            } hover:bg-navy-100/50`}
                            title={`${student.fullName} | ${d.date} (${d.dayOfWeek}): ${status} ${dayRecord?.remark ? `- ${dayRecord.remark}` : ''} (Click to edit)`}
                          >
                            {getCellBadge(status, d.isSunday, true)}
                          </td>
                        );
                      })}

                      {/* Summary Columns per student */}
                      <td className="border border-gray-300 px-1 py-1 text-center font-black text-emerald-800 bg-emerald-50/40 text-[10px]">
                        {stats.present}
                      </td>
                      <td className="border border-gray-300 px-1 py-1 text-center font-black text-rose-700 bg-rose-50/40 text-[10px]">
                        {stats.absent}
                      </td>
                      <td className="border border-gray-300 px-1 py-1 text-center font-bold text-amber-700 bg-amber-50/40 text-[10px]">
                        {stats.leave}
                      </td>
                      <td className={`border border-gray-300 px-1 py-1 text-center font-black text-[10px] ${
                        stats.percentage >= 75
                          ? 'bg-emerald-100/60 text-emerald-900'
                          : stats.percentage >= 50
                          ? 'bg-amber-100/60 text-amber-900'
                          : 'bg-rose-100/60 text-rose-900'
                      }`}>
                        {stats.percentage}%
                      </td>
                    </tr>
                  );
                })}

                {/* Bottom Row: Daily Total Present / Absent Count */}
                <tr className="bg-gray-100 font-extrabold border-t-2 border-gray-400 text-[10px] text-gray-900 sticky bottom-0 z-20">
                  <td colSpan={2} className="sticky left-0 z-30 bg-gray-100 border border-gray-300 px-2 py-1.5 text-right uppercase tracking-wider font-black text-[9px]">
                    Daily Present:
                  </td>

                  {registerData.days.map((d) => {
                    const st = registerData.dailyStats[d.day];
                    if (!d.isValidDay) {
                      return (
                        <td
                          key={`dt-${d.day}`}
                          className="border border-gray-300 px-0.5 py-1 text-center font-normal text-[10px] bg-gray-200/90 text-gray-400"
                        >
                          /
                        </td>
                      );
                    }
                    return (
                      <td
                        key={`dt-${d.day}`}
                        className={`border border-gray-300 px-0.5 py-1 text-center font-black text-[10px] ${
                          d.isSunday
                            ? 'bg-purple-100 text-purple-900'
                            : st?.present > 0
                            ? 'text-emerald-800 bg-emerald-50'
                            : 'text-gray-400'
                        }`}
                      >
                        {d.isSunday ? 'S' : st?.present || 0}
                      </td>
                    );
                  })}

                  <td className="border border-gray-300 px-1 py-1.5 text-center font-black text-emerald-900 bg-emerald-100 text-[10px]">
                    {classTotals.overallPresentCount}
                  </td>
                  <td className="border border-gray-300 px-1 py-1.5 text-center font-black text-rose-900 bg-rose-100 text-[10px]">
                    {classTotals.overallAbsentCount}
                  </td>
                  <td className="border border-gray-300 px-1 py-1.5 text-center font-bold text-amber-900 bg-amber-100 text-[10px]">
                    {classTotals.overallLeaveCount}
                  </td>
                  <td className="border border-gray-300 px-1 py-1.5 text-center font-black text-navy-950 bg-gray-200 text-[10px]">
                    {classTotals.avgPercentage}%
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Teacher Signature & Verification Area */}
          <div className="p-3 border-t border-gray-300 flex flex-wrap items-center justify-between gap-4 text-xs text-gray-600">
            <p className="italic text-[10px]">
              * Legend: P = Present, A = Absent, L = Leave, S = Sunday, / = Non-calendar date. Click any valid cell to update.
            </p>
            <div className="flex items-center gap-8 pt-2">
              <div className="text-center">
                <div className="w-28 border-b border-gray-400 mb-1" />
                <p className="font-bold text-navy-900 text-[10px]">Class Teacher Signature</p>
              </div>
              <div className="text-center">
                <div className="w-28 border-b border-gray-400 mb-1" />
                <p className="font-bold text-navy-900 text-[10px]">Principal Signature</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. Quick Cell Edit Modal */}
      {editCell && (
        <Modal
          isOpen={!!editCell}
          onClose={() => setEditCell(null)}
          title="Update Attendance Record"
          size="sm"
        >
          <div className="space-y-4 text-xs font-semibold text-gray-700">
            <div className="bg-navy-50/60 p-3 rounded-lg border border-navy-100">
              <p className="text-xs font-bold text-navy-900">
                {editCell.student.fullName} (Roll: {editCell.student.rollNo})
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5">
                Date: <span className="font-bold text-gray-800">{editCell.date} ({editCell.dayOfWeek})</span>
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-2 uppercase tracking-wider">
                Select Status:
              </label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setEditStatus('Present')}
                  className={`flex flex-col items-center justify-center p-3 rounded-lg border font-bold text-xs transition-all ${
                    editStatus === 'Present'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-white text-gray-700 border-gray-300 hover:bg-emerald-50 hover:border-emerald-300'
                  }`}
                >
                  <Check className="h-4 w-4 mb-1" />
                  Present
                </button>

                <button
                  type="button"
                  onClick={() => setEditStatus('Absent')}
                  className={`flex flex-col items-center justify-center p-3 rounded-lg border font-bold text-xs transition-all ${
                    editStatus === 'Absent'
                      ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                      : 'bg-white text-gray-700 border-gray-300 hover:bg-rose-50 hover:border-rose-300'
                  }`}
                >
                  <X className="h-4 w-4 mb-1" />
                  Absent
                </button>

                <button
                  type="button"
                  onClick={() => setEditStatus('Leave')}
                  className={`flex flex-col items-center justify-center p-3 rounded-lg border font-bold text-xs transition-all ${
                    editStatus === 'Leave'
                      ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                      : 'bg-white text-gray-700 border-gray-300 hover:bg-amber-50 hover:border-amber-300'
                  }`}
                >
                  <Clock className="h-4 w-4 mb-1" />
                  Leave
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Remark / Note (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Medical leave, Late arrival..."
                value={editRemark}
                onChange={(e) => setEditRemark(e.target.value)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-xs text-gray-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
              />
            </div>

            <div className="flex gap-2 pt-2 border-t border-gray-150">
              <button
                type="button"
                onClick={() => setEditCell(null)}
                disabled={savingCell}
                className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveCell}
                disabled={savingCell}
                className="flex-1 rounded-lg bg-navy-900 px-3 py-2 text-xs font-bold text-white shadow-xs hover:bg-navy-800 disabled:opacity-50"
              >
                {savingCell ? 'Saving...' : 'Save Status'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default ClassAttendanceRegister;

