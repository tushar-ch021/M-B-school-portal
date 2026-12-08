import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import studentService from '../services/studentService';
import feeService from '../services/feeService';
import ClassSectionFilter from '../components/common/ClassSectionFilter';
import SearchBar from '../components/common/SearchBar';
import DataTable from '../components/common/DataTable';
import Modal from '../components/common/Modal';
import MonthlyFeeConfig from '../components/fees/MonthlyFeeConfig';
import ClassFeeOverview from '../components/fees/ClassFeeOverview';
import MonthlyFeeGrid from '../components/fees/MonthlyFeeGrid';
import FeeHistoryTable from '../components/fees/FeeHistoryTable';
import FeeReceiptTemplate from '../components/fees/FeeReceiptTemplate';
import { downloadPDF } from '../utils/generatePDF';
import { printElement } from '../utils/printElement';
import { useBranding } from '../utils/brandingConfig';
import { SESSION_START_YEARS } from '../utils/themeConstants';
import { IndianRupee, Printer, Download, Calendar, Users, FileText, Settings } from 'lucide-react';
import toast from 'react-hot-toast';

const CALENDAR_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const getDefaultSessionStartYear = () => {
  const now = new Date();
  return (now.getMonth() < 3 ? now.getFullYear() - 1 : now.getFullYear()).toString();
};

const getDefaultMonthName = () => CALENDAR_MONTHS[new Date().getMonth()];

const FeeManagement = () => {
  const { branding } = useBranding();
  const [searchParams] = useSearchParams();
  const studentIdParam = searchParams.get('studentId');

  const [activeTab, setActiveTab] = useState(studentIdParam ? 'monthly_student' : 'monthly_class'); // 'monthly_class' | 'monthly_student' | 'ledger'

  const [selectedClass, setSelectedClass] = useState('10th');
  const [selectedSection, setSelectedSection] = useState('');
  const [selectedMonth, setSelectedMonth] = useState(getDefaultMonthName);
  const [selectedYear, setSelectedYear] = useState(getDefaultSessionStartYear);

  const [students, setStudents] = useState([]);
  const [totalStudentsCount, setTotalStudentsCount] = useState(0);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [monthlyStudentId, setMonthlyStudentId] = useState(studentIdParam || '');
  const [initialSyncing, setInitialSyncing] = useState(!!studentIdParam);

  const [search, setSearch] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  // History & Receipt Modal state
  const [historyStudent, setHistoryStudent] = useState(null);
  const [historyPayments, setHistoryPayments] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [activeReceipt, setActiveReceipt] = useState(null);
  const [receiptOpen, setReceiptOpen] = useState(false);

  const receiptRef = useRef(null);

  // Auto-switch tab and sync filters if studentId param passed from Student Profile
  useEffect(() => {
    if (studentIdParam) {
      setInitialSyncing(true);
      setMonthlyStudentId(studentIdParam);
      setActiveTab('monthly_student');
      studentService.getStudentById(studentIdParam)
        .then((student) => {
          if (student) {
            if (student.class) setSelectedClass(student.class);
            if (student.section) setSelectedSection(student.section);
          }
        })
        .catch((err) => {
          console.error('Failed to sync student filters:', err);
        })
        .finally(() => {
          setInitialSyncing(false);
        });
    } else {
      setInitialSyncing(false);
    }
  }, [studentIdParam]);

  // Fetch students list for Class/Student dropdown filters
  useEffect(() => {
    if (initialSyncing) return;

    let cancelled = false;
    setLoadingStudents(true);
    studentService.getStudents({
      className: search.trim() ? '' : selectedClass,
      section: search.trim() ? '' : selectedSection,
      search,
      limit: 1000
    })
      .then((res) => {
        if (cancelled) return;
        const stList = res?.students || res?.data?.students || [];
        setStudents(stList);
        setTotalStudentsCount(res?.totalCount ?? res?.data?.totalCount ?? stList.length);
        if (stList.length > 0) {
          setMonthlyStudentId((prevId) => {
            const exists = stList.some(st => st._id === prevId);
            return exists ? prevId : stList[0]._id;
          });
        } else {
          setMonthlyStudentId('');
        }
      })
      .catch(() => {
        if (!cancelled) toast.error('Failed to load students');
      })
      .finally(() => {
        if (!cancelled) setLoadingStudents(false);
      });

    return () => { cancelled = true; };
  }, [selectedClass, selectedSection, search, initialSyncing]);

  const handleReceiptPrint = () => {
    printElement(receiptRef.current, `Receipt_${activeReceipt?.receiptNo || 'payment'}`);
  };

  const handleReceiptDownload = async () => {
    if (!activeReceipt) return;
    const toastId = toast.loading('Compiling fee receipt PDF...');
    try {
      const filename = `Fee_Receipt_${activeReceipt.receiptNo}.pdf`;
      await downloadPDF(receiptRef.current, filename, { useA4: true });
      toast.success('Fee receipt PDF downloaded', { id: toastId });
    } catch (err) {
      toast.error('Failed to compile PDF', { id: toastId });
    }
  };

  const handleHistoryTrigger = async (st) => {
    setHistoryStudent(st);
    setHistoryLoading(true);
    setHistoryOpen(true);
    try {
      const logs = await feeService.getFeeHistory(st._id);
      setHistoryPayments(Array.isArray(logs) ? logs : []);
    } catch (err) {
      toast.error('Failed to query fee history');
      setHistoryOpen(false);
    } finally {
      setHistoryLoading(false);
    }
  };

  const columns = [
    {
      header: 'Serial No',
      key: 'serialNo',
      className: 'font-semibold text-navy-900'
    },
    {
      header: 'Student Name',
      key: 'name',
      render: (st) => (
        <div className="flex items-center gap-3">
          {st.photo?.thumbnailUrl || st.photo?.url ? (
            <img
              src={st.photo.thumbnailUrl || st.photo.url}
              alt={`${st.firstName} ${st.lastName}`}
              className="h-8 w-8 rounded-full object-cover border border-gray-200"
            />
          ) : (
            <div className="h-8 w-8 rounded-full bg-navy-50 border border-navy-100 flex items-center justify-center text-[10px] font-bold text-navy-900 shrink-0">
              {`${st.firstName?.[0] || ''}${st.lastName?.[0] || ''}`.toUpperCase() || 'ST'}
            </div>
          )}
          <div>
            <p className="font-bold text-gray-900">{st.firstName} {st.lastName}</p>
            <p className="text-[10px] text-gray-400">Roll: {st.rollNo || '-'}</p>
          </div>
        </div>
      )
    },
    {
      header: 'Class',
      key: 'class',
      render: (st) => `${st.class} - ${st.section}`
    },
    {
      header: 'Actions',
      key: 'actions',
      render: (st) => (
        <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
          <button
            onClick={() => {
              if (st.class) setSelectedClass(st.class);
              if (st.section) setSelectedSection(st.section);
              setMonthlyStudentId(st._id);
              setActiveTab('monthly_student');
            }}
            className="flex items-center gap-1 px-3 py-1.5 bg-navy-900 text-white rounded-md text-xs font-bold hover:bg-navy-800 transition-colors shadow-xs"
          >
            <Calendar className="h-3.5 w-3.5" />
            12-Month Matrix
          </button>

          <button
            onClick={() => handleHistoryTrigger(st)}
            className="flex items-center gap-1 px-2.5 py-1.5 border border-gray-300 bg-white text-gray-700 rounded-md text-xs font-bold hover:bg-gray-50 transition-colors"
          >
            <FileText className="h-3.5 w-3.5 text-gray-500" />
            Ledger Receipts
          </button>
        </div>
      )
    }
  ];

  return (
    <div className="relative space-y-6 pb-12 min-h-[85vh]">
      {/* Background School Logo Watermark: ONLY displayed in Monthly Fee Management section */}
      {activeTab === 'monthly_class' && (
        <div className="mt-10 pointer-events-none fixed inset-0 flex items-center justify-center overflow-hidden z-0 select-none no-print">
          <img
            src="/logo.png"
            alt="School Logo"
            className="w-[520px] max-w-[85vw] max-h-[85vh] object-contain opacity-20 pointer-events-none"
          />
        </div>
      )}

      {/* Title Header */}
      <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-gray-200 pb-4 no-print">
        <div>
          <h2 className="text-2xl font-black text-navy-900 flex items-center gap-2">
            <IndianRupee className="h-7 w-7 text-schoolGreen-800" />
            {branding.schoolName} Monthly Fee Management
          </h2>
          <p className="text-xs text-gray-500 mt-1">
            Admin month-by-month fee configuration, class payment status board, and student 12-month matrices.
          </p>
        </div>

        {/* View Switcher Tabs */}
        <div className="flex items-center bg-gray-100 p-1 rounded-lg border border-gray-200 shrink-0 overflow-x-auto">
          <button
            onClick={() => setActiveTab('monthly_class')}
            className={`flex items-center gap-2 px-3 py-2 text-xs font-bold rounded-md transition-all ${
              activeTab === 'monthly_class'
                ? 'bg-navy-900 text-white shadow-xs'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <IndianRupee className="h-4 w-4" />
            Monthly Fee Management
          </button>

          <button
            onClick={() => setActiveTab('monthly_student')}
            className={`flex items-center gap-2 px-3 py-2 text-xs font-bold rounded-md transition-all ${
              activeTab === 'monthly_student'
                ? 'bg-navy-900 text-white shadow-xs'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Calendar className="h-4 w-4" />
            Student 12-Month Matrix
          </button>

          <button
            onClick={() => setActiveTab('ledger')}
            className={`flex items-center gap-2 px-3 py-2 text-xs font-bold rounded-md transition-all ${
              activeTab === 'ledger'
                ? 'bg-navy-900 text-white shadow-xs'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <FileText className="h-4 w-4" />
            Receipts Ledger
          </button>
        </div>
      </div>

      {/* TAB 1: MAIN MONTHLY FEE MANAGEMENT SECTION */}
      {activeTab === 'monthly_class' && (
        <div className="relative z-10 space-y-6">
          <MonthlyFeeConfig
            selectedClass={selectedClass}
            onClassChange={setSelectedClass}
            selectedMonth={selectedMonth}
            onMonthChange={setSelectedMonth}
            selectedYear={selectedYear}
            onYearChange={setSelectedYear}
            onConfigSaved={() => setRefreshKey((prev) => prev + 1)}
          />

          <div className="rounded-card border border-gray-200 bg-white p-4 shadow-flat flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-navy-900">
              <Users className="h-4 w-4 text-schoolGreen-800" />
              <span>Class {selectedClass} — {selectedMonth} ({selectedYear}-{Number(selectedYear) + 1}) Status Board</span>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-[11px] font-bold text-gray-500 uppercase">Section:</label>
              <select
                value={selectedSection}
                onChange={(e) => setSelectedSection(e.target.value)}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
              >
                <option value="">All Sections</option>
                {['A', 'B', 'C', 'D'].map((sec) => (
                  <option key={sec} value={sec}>Section {sec}</option>
                ))}
              </select>
            </div>
          </div>

          <ClassFeeOverview
            selectedClass={selectedClass}
            selectedSection={selectedSection}
            selectedMonth={selectedMonth}
            selectedYear={selectedYear}
            academicYear={`${selectedYear}-${Number(selectedYear) + 1}`}
            refreshKey={refreshKey}
          />
        </div>
      )}

      {/* TAB 2: STUDENT 12-MONTH MATRIX */}
      {activeTab === 'monthly_student' && (
        <div className="space-y-6">
          {/* Class & Student Filter Bar */}
          <div className="rounded-card border border-gray-200 bg-white p-4 shadow-flat space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <ClassSectionFilter
                selectedClass={selectedClass}
                onClassChange={setSelectedClass}
                selectedSection={selectedSection}
                onSectionChange={setSelectedSection}
              />
              <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
                <div className="flex items-center gap-2">
                  <label className="text-xs font-bold text-gray-500 uppercase">Session:</label>
                  <select
                    value={selectedYear}
                    onChange={(e) => setSelectedYear(e.target.value)}
                    className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-bold text-navy-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                  >
                    {SESSION_START_YEARS.map((y) => (
                      <option key={y} value={y.toString()}>{y}-{y + 1}</option>
                    ))}
                  </select>
                </div>
                <div className="w-full sm:w-64">
                  <SearchBar value={search} onChange={setSearch} placeholder="Search student name or SR no..." />
                </div>
              </div>
            </div>

            {/* Active Student Select Dropdown */}
            {students.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-2 border-t border-gray-100">
                <label className="text-xs font-bold text-navy-900 uppercase tracking-wider shrink-0">
                  Select Student:
                </label>
                <select
                  value={monthlyStudentId}
                  onChange={(e) => setMonthlyStudentId(e.target.value)}
                  className="w-full sm:max-w-md rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                >
                  {students.map((st) => (
                    <option key={st._id} value={st._id}>
                      {st.firstName} {st.lastName} (Class {st.class}-{st.section} | SR: {st.serialNo})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <MonthlyFeeGrid
            studentId={monthlyStudentId}
            academicYear={`${selectedYear}-${Number(selectedYear) + 1}`}
          />
        </div>
      )}

      {/* TAB 3: RECEIPTS LEDGER */}
      {activeTab === 'ledger' && (
        <div className="space-y-6">
          <div className="rounded-card border border-gray-200 bg-white p-5 shadow-flat flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between no-print">
            <SearchBar value={search} onChange={setSearch} placeholder="Search by student name or SR no..." />
            <ClassSectionFilter
              selectedClass={selectedClass}
              onClassChange={setSelectedClass}
              selectedSection={selectedSection}
              onSectionChange={setSelectedSection}
              showAllOption={true}
            />
          </div>

          <DataTable
            columns={columns}
            data={students}
            loading={loadingStudents}
            emptyMessage="No active students found in this class segment."
          />
          {totalStudentsCount > students.length && (
            <p className="text-xs text-amber-700 font-semibold">
              Showing first {students.length} of {totalStudentsCount} matching students. Filter by Class/Section or use Search to locate specific records.
            </p>
          )}
        </div>
      )}

      {/* Transaction History Modal */}
      <Modal
        isOpen={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title={`Transaction History Ledger — ${historyStudent?.firstName} ${historyStudent?.lastName}`}
        size="lg"
      >
        <FeeHistoryTable
          payments={historyPayments}
          loading={historyLoading}
          onReprint={(p) => {
            setActiveReceipt(p);
            setHistoryOpen(false);
            setReceiptOpen(true);
          }}
        />
      </Modal>

      {/* Receipt Print Modal */}
      <Modal
        isOpen={receiptOpen}
        onClose={() => setReceiptOpen(false)}
        title={`Fee Receipt — ${activeReceipt?.receiptNo || ''}`}
        size="lg"
      >
        {activeReceipt && (
          <div className="space-y-4">
            <div className="flex items-center justify-end gap-3 border-b border-gray-200 pb-3 no-print">
              <button
                onClick={handleReceiptPrint}
                className="flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-xs font-bold text-white hover:bg-navy-800 shadow-flat"
              >
                <Printer className="h-4 w-4" />
                Print Receipt
              </button>
              <button
                onClick={handleReceiptDownload}
                className="flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50"
              >
                <Download className="h-4 w-4" />
                Download PDF
              </button>
            </div>

            <div className="shadow-premium rounded-[12px] bg-white p-2">
              <FeeReceiptTemplate ref={receiptRef} payment={activeReceipt} />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default FeeManagement;
