import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Calendar, DollarSign, CheckCircle2, Clock, ShieldAlert, CreditCard, User, Edit2 } from 'lucide-react';
import feeService from '../../services/feeService';
import { FEE_STATUS_THEME } from '../../utils/themeConstants';
import { computeMonthlyCategoryBreakdown, computePaymentInputValues } from '../../utils/feeBreakdown';
import LoadingSpinner from '../common/LoadingSpinner';
import Modal from '../common/Modal';
import CarryForwardSelector from './CarryForwardSelector';
import PaymentSuccessReceiptModal from './PaymentSuccessReceiptModal';
import toast from 'react-hot-toast';

const MonthlyFeeGrid = ({ studentId, academicYear }) => {
  const isMounted = useRef(true);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  // Payment modal states
  const [selectedMonthItem, setSelectedMonthItem] = useState(null);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState('Cash');
  const [remark, setRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // March Month Compensation states
  const [applyCompensation, setApplyCompensation] = useState(false);
  const [compensationInput, setCompensationInput] = useState('');
  const [compensationRemarkInput, setCompensationRemarkInput] = useState('');

  // Payment Success Receipt Modal states
  const [successReceiptData, setSuccessReceiptData] = useState(null);
  const [successModalOpen, setSuccessModalOpen] = useState(false);

  // Edit Individual Student Fee states
  const [editFeeItem, setEditFeeItem] = useState(null);
  const [editFeeModalOpen, setEditFeeModalOpen] = useState(false);
  const [editFeeAmount, setEditFeeAmount] = useState('');
  const [tuitionFeeInput, setTuitionFeeInput] = useState('');
  const [transportFeeInput, setTransportFeeInput] = useState('');
  const [otherFeesInput, setOtherFeesInput] = useState([{ category: 'Exam Fee', amount: '0' }]);
  const [savingFee, setSavingFee] = useState(false);

  const fetchStudentMatrix = useCallback(() => {
    if (!studentId) return;

    setLoading(true);
    feeService.getStudentMonthlyFees(studentId, { academicYear })
      .then((res) => {
        if (isMounted.current) setData(res);
      })
      .catch(() => {
        if (isMounted.current) toast.error('Failed to load student fee matrix');
      })
      .finally(() => {
        if (isMounted.current) setLoading(false);
      });
  }, [studentId, academicYear]);

  useEffect(() => {
    fetchStudentMatrix();
  }, [fetchStudentMatrix]);

  const handleOpenEditFeeModal = (item) => {
    setEditFeeItem(item);
    const st = data?.student || {};
    const currentTotal = item.amountDue || 0;
    const carriedAmt = item.carriedForwardFrom?.amount || 0;
    const carriedOutAmt = item.carriedForwardTo?.amount || 0;
    const baseTotal = Math.max(0, currentTotal + carriedOutAmt - carriedAmt);

    const transport = item.transportFee !== undefined && item.transportFee !== null && item.transportFee >= 0
      ? item.transportFee
      : ((st.usesTransport && st.transportFee > 0) ? st.transportFee : 0);

    const other = item.otherFee !== undefined && item.otherFee !== null ? item.otherFee : 0;
    const otherType = item.otherFeeType || 'Exam Fee';

    const tuition = item.tuitionFee !== undefined && item.tuitionFee !== null && item.tuitionFee > 0
      ? item.tuitionFee
      : (baseTotal > 0 ? Math.max(0, baseTotal - transport - other) : 0);

    setTuitionFeeInput(tuition.toString());
    setTransportFeeInput(transport.toString());

    let otherFeesList = [];
    if (item.otherFees && item.otherFees.length > 0) {
      otherFeesList = item.otherFees.map(of => ({ category: of.category, amount: of.amount.toString() }));
    } else if (other > 0) {
      otherFeesList = [{ category: otherType, amount: other.toString() }];
    } else {
      otherFeesList = [{ category: 'Exam Fee', amount: '0' }];
    }
    setOtherFeesInput(otherFeesList);

    setEditFeeAmount(baseTotal > 0 ? baseTotal.toString() : '');
    setEditFeeModalOpen(true);
  };

  const handleSaveEditFeeSubmit = async (e) => {
    e.preventDefault();
    const totalOtherFeeInput = otherFeesInput.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    const computedTotal = (Number(tuitionFeeInput) || 0) + (Number(transportFeeInput) || 0) + totalOtherFeeInput;

    if (computedTotal < 0 || isNaN(computedTotal)) {
      toast.error('Please enter valid non-negative fee amounts');
      return;
    }

    setSavingFee(true);
    const toastId = toast.loading(`Updating fee for ${editFeeItem.month}...`);

    try {
      await feeService.setIndividualStudentMonthlyFee({
        studentId,
        month: editFeeItem.month,
        year: editFeeItem.year,
        academicYear: data.academicYear,
        tuitionFee: Number(tuitionFeeInput) || 0,
        transportFee: Number(transportFeeInput) || 0,
        otherFees: otherFeesInput.map(of => ({ category: of.category, amount: Number(of.amount) || 0 })),
        amountDue: computedTotal
      });

      toast.success(`Fee for ${editFeeItem.month} updated to ₹${computedTotal}`, { id: toastId });
      setEditFeeModalOpen(false);
      fetchStudentMatrix();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to update student fee', { id: toastId });
    } finally {
      setSavingFee(false);
    }
  };

  const [tuitionPayInput, setTuitionPayInput] = useState('0');
  const [transportPayInput, setTransportPayInput] = useState('0');
  const [otherPayInputs, setOtherPayInputs] = useState({});
  const [carriedPayInput, setCarriedPayInput] = useState('0');
  const [selectedCarryMonths, setSelectedCarryMonths] = useState([]);

  const getPriorUnpaidMonths = (item) => {
    if (!item) return [];
    const currentAy = data?.academicYear || academicYear || '';

    // 1. Unpaid dues from prior academic sessions (e.g., Feb/Mar 2026-2027 into April 2027-2028)
    const priorSessionOptions = (data?.priorSessionUnpaidMonths || []).map((m) => ({
      ...m,
      key: m.key || `${m.academicYear}__${m.monthIndex}`,
      isPriorSession: true
    }));

    // 2. Unpaid earlier months from the current academic session
    const currentSessionOptions = item.monthIndex > 1
      ? (data?.monthlyMatrix || [])
          .filter((m) => m.monthIndex < item.monthIndex && m.isConfigured)
          .map((m) => {
            const unpaidAmount = Math.max(
              0,
              (Number(m.amountDue) || 0) - ((Number(m.amountPaid) || 0) + (Number(m.compensationAmount) || 0))
            );
            return {
              key: `${currentAy}__${m.monthIndex}`,
              academicYear: currentAy,
              monthIndex: m.monthIndex,
              month: m.month,
              year: m.year,
              unpaidAmount,
              isPriorSession: false
            };
          })
          .filter((m) => m.unpaidAmount > 0)
      : [];

    return [...priorSessionOptions, ...currentSessionOptions];
  };

  const priorUnpaidMonths = getPriorUnpaidMonths(selectedMonthItem);
  const selectedCarryItems = priorUnpaidMonths.filter((m) => selectedCarryMonths.includes(m.key || String(m.monthIndex)));
  const selectedCarryTotal = selectedCarryItems.reduce((sum, m) => sum + m.unpaidAmount, 0);
  const selectedCarryLabel = selectedCarryItems
    .map((m) => (m.isPriorSession ? `${m.month} ${m.year} (${m.academicYear})` : m.month))
    .join(', ');

  const totalOtherPaymentSum = Object.values(otherPayInputs).reduce((sum, val) => sum + (Number(val) || 0), 0);
  const hasCarriedDue = selectedCarryTotal > 0 || ((selectedMonthItem?.carriedForwardFrom?.amount || 0) > 0);
  const totalPaymentSum = (Number(tuitionPayInput) || 0) + (Number(transportPayInput) || 0) + totalOtherPaymentSum + (hasCarriedDue ? (Number(carriedPayInput) || 0) : 0);

  const applyBreakdownToInputs = (item, carryDueVal, compVal = 0) => {
    const computed = computePaymentInputValues(item, data?.student || {}, {
      includeCarryForward: carryDueVal > 0,
      prevMonthDue: carryDueVal,
      compensationAmount: compVal
    });
    setTuitionPayInput(computed.tuition);
    setTransportPayInput(computed.transport);
    setOtherPayInputs(computed.otherPayInputs);
    setCarriedPayInput(computed.carried);
  };

  const getCarrySumForSelection = (item, selectedKeys) => {
    return getPriorUnpaidMonths(item)
      .filter((m) => selectedKeys.includes(m.key || String(m.monthIndex)))
      .reduce((sum, m) => sum + m.unpaidAmount, 0);
  };

  const handleToggleCarryMonth = (carryKey) => {
    const nextSelected = selectedCarryMonths.includes(carryKey)
      ? selectedCarryMonths.filter((id) => id !== carryKey)
      : [...selectedCarryMonths, carryKey];
    setSelectedCarryMonths(nextSelected);
    const compVal = (selectedMonthItem?.month === 'March' && applyCompensation) ? (Number(compensationInput) || 0) : 0;
    applyBreakdownToInputs(selectedMonthItem, getCarrySumForSelection(selectedMonthItem, nextSelected), compVal);
  };

  const handleToggleAllCarryMonths = (checked) => {
    const nextSelected = checked ? priorUnpaidMonths.map((m) => m.key || String(m.monthIndex)) : [];
    setSelectedCarryMonths(nextSelected);
    const compVal = (selectedMonthItem?.month === 'March' && applyCompensation) ? (Number(compensationInput) || 0) : 0;
    applyBreakdownToInputs(selectedMonthItem, getCarrySumForSelection(selectedMonthItem, nextSelected), compVal);
  };

  const handleCompensationToggle = (e) => {
    const isChecked = e.target.checked;
    setApplyCompensation(isChecked);
    if (!isChecked) {
      setCompensationInput('');
      setCompensationRemarkInput('');
      applyBreakdownToInputs(selectedMonthItem, selectedCarryTotal, 0);
    }
  };

  const handleCompensationAmountChange = (val) => {
    setCompensationInput(val);
    applyBreakdownToInputs(selectedMonthItem, selectedCarryTotal, Number(val) || 0);
  };

  const handleOpenPaymentModal = (item) => {
    if (!item.isConfigured || item.status === 'Not Set') {
      toast.error(`Fee for ${item.month} ${item.year} has not been configured by admin yet.`);
      return;
    }

    setSelectedMonthItem(item);
    setSelectedCarryMonths([]);
    setApplyCompensation(false);
    setCompensationInput('');
    setCompensationRemarkInput('');

    applyBreakdownToInputs(item, 0, 0);

    setPaymentMode('Cash');
    setRemark('');
    setPaymentModalOpen(true);
  };

  const handlePaymentSubmit = async (e) => {
    e.preventDefault();
    const compAmount = (selectedMonthItem.month === 'March' && applyCompensation) ? Number(compensationInput) || 0 : 0;
    const compRemark = (selectedMonthItem.month === 'March' && applyCompensation) ? compensationRemarkInput.trim() : '';

    if (!selectedMonthItem || (totalPaymentSum <= 0 && compAmount <= 0)) {
      toast.error('Please enter a valid payment amount or compensation amount');
      return;
    }

    if (totalPaymentSum + compAmount > effectiveBalance + 0.01) {
      toast.error(`Total payment and waiver (₹${totalPaymentSum + compAmount}) cannot exceed remaining dues (₹${effectiveBalance})`);
      return;
    }

    setSubmitting(true);
    const toastId = toast.loading(`Processing ${totalPaymentSum > 0 ? `₹${totalPaymentSum}` : 'settlement'} for ${selectedMonthItem.month}...`);

    try {
      const res = await feeService.collectMonthlyFeePayment({
        studentId,
        month: selectedMonthItem.month,
        year: selectedMonthItem.year,
        academicYear: data.academicYear,
        amount: totalPaymentSum,
        tuitionPaid: Number(tuitionPayInput) || 0,
        transportPaid: Number(transportPayInput) || 0,
        otherPaid: totalOtherPaymentSum,
        otherFeesPaid: Object.keys(otherPayInputs).map(category => ({
          category,
          paid: Number(otherPayInputs[category]) || 0
        })),
        carriedPaid: Number(carriedPayInput) || 0,
        compensationAmount: compAmount,
        compensationRemark: compRemark,
        paymentMode,
        remark: remark.trim() || `Monthly Fee for ${selectedMonthItem.month}`,
        carryForwardPreviousDue: selectedCarryItems.length > 0,
        carryForwardMonths: selectedCarryItems.map((m) => ({
          academicYear: m.academicYear,
          monthIndex: m.monthIndex
        }))
      });

      toast.success('Payment recorded successfully!', { id: toastId });
      
      const priorPaid = selectedMonthItem.amountPaid || 0;
      const priorComp = selectedMonthItem.compensationAmount || 0;
      const openingDues = Math.max(0, effectiveDue - priorPaid - priorComp);
      const remainingBalance = Math.max(0, openingDues - totalPaymentSum - compAmount);

      setSuccessReceiptData(res?.payment ? { ...res.payment, student } : {
        student,
        receiptNo: res?.data?.payments?.slice(-1)[0]?.receiptNo || `REC-${Date.now().toString().slice(-6)}`,
        receiptDate: new Date(),
        totalDues: openingDues,
        totalReceived: totalPaymentSum,
        totalBalance: remainingBalance,
        compensationAmount: compAmount,
        compensationRemark: compRemark,
        amountPaid: totalPaymentSum,
        paymentMode,
        date: new Date(),
        month: selectedMonthItem.month,
        year: selectedMonthItem.year,
        academicYear: data.academicYear,
        amountDue: openingDues,
        remainingBalance,
        remark: remark.trim(),
        feeItems: res?.payment?.feeItems || []
      });

      setPaymentModalOpen(false);
      setSuccessModalOpen(true);
      fetchStudentMatrix();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Payment collection failed', { id: toastId });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <div className="py-12 flex justify-center"><LoadingSpinner size="lg" /></div>;
  }

  if (!data) {
    return (
      <div className="rounded-card border border-gray-200 bg-white/80 backdrop-blur-xs p-12 text-center shadow-flat flex flex-col items-center justify-center space-y-3">
        <div className="h-16 w-16 rounded-full bg-navy-50 border border-navy-100 flex items-center justify-center text-navy-900 shadow-xs">
          <Calendar className="h-8 w-8 text-schoolGreen-800" />
        </div>
        <h3 className="text-base font-bold text-navy-900">Student Fee Matrix</h3>
        <p className="text-xs text-gray-500 font-medium max-w-sm">
          Select a student from the dropdown above to view and manage their 12-month fee breakdown, payment logs, and receipts.
        </p>
      </div>
    );
  }

  const student = data.student || {};
  const matrix = data.monthlyMatrix || [];

  const baseDue = selectedMonthItem ? selectedMonthItem.amountDue : 0;
  const effectiveDue = baseDue + selectedCarryTotal;
  const effectivePaid = selectedMonthItem ? selectedMonthItem.amountPaid : 0;
  const effectiveComp = selectedMonthItem ? (selectedMonthItem.compensationAmount || 0) : 0;
  const effectiveBalance = Math.max(0, effectiveDue - (effectivePaid + effectiveComp));



  return (
    <div className="space-y-6">
      {/* Student Banner */}
      <div className="rounded-card border border-gray-200 bg-white p-5 shadow-flat flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-full bg-navy-50 border border-navy-100 flex items-center justify-center text-navy-900 font-bold">
            <User className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-navy-900">
              {student.firstName} {student.lastName}
            </h3>
            <p className="text-xs text-gray-500 font-semibold">
              Class {student.class}-{student.section} | SR: {student.serialNo} | Roll: {student.rollNo || '-'}
            </p>
            
          </div>
        </div>

        <div className="text-right">
          <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Academic Session</span>
          <p className="text-sm font-extrabold text-navy-900">{data.academicYear}</p>
        </div>
      </div>

      {/* 12 Month Grid Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {matrix.map((item) => {
          const theme = FEE_STATUS_THEME[item.status] || FEE_STATUS_THEME['Not Set'];
          const compVal = item.compensationAmount || 0;
          const carriedIn = item.carriedForwardFrom?.amount || 0;
          const carriedOut = item.carriedForwardTo?.amount || 0;
          const monthAmount = Math.max(0, (Number(item.amountDue) || 0) + carriedOut - carriedIn);
          const balance = Math.max(0, (Number(item.amountDue) || 0) - ((Number(item.amountPaid) || 0) + compVal));

          return (
            <div
              key={item.monthIndex}
              className={`rounded-card border bg-white p-4 shadow-flat transition-all hover:shadow-md flex flex-col justify-between ${theme.borderClass}`}
            >
              <div>
                <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                  <div>
                    <h4 className="font-bold text-sm text-navy-900">{item.month}</h4>
                    <span className="text-[10px] text-gray-400 font-medium">{item.year}</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className={`px-2.5 py-0.5 text-[10px] font-extrabold uppercase rounded-full border ${theme.badgeClass}`}>
                      {theme.label}
                    </span>
                    <button
                      onClick={() => handleOpenEditFeeModal(item)}
                      title="Set/Edit Individual Fee for this month"
                      className="p-1 rounded-md text-gray-400 hover:text-navy-900 hover:bg-gray-100 transition-colors"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 my-3 text-xs">
                  <div>
                    <span className="text-[10px] text-gray-400 font-semibold uppercase block">Amount</span>
                    <p className="font-extrabold text-navy-900">₹{monthAmount}</p>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-400 font-semibold uppercase block">Paid</span>
                    <p className="font-extrabold text-schoolGreen-900">₹{item.amountPaid}</p>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-400 font-semibold uppercase block">Balance</span>
                    <p className={`font-extrabold ${balance > 0 ? 'text-red-700' : 'text-schoolGreen-800'}`}>
                      ₹{balance}
                    </p>
                  </div>
                </div>

                {compVal > 0 && (
                  <div className="mb-2 text-[10px] font-bold text-amber-900 bg-amber-50 border border-amber-300 px-2 py-1 rounded-md flex items-center justify-between">
                    <span>🏷️ Compensation: ₹{compVal}</span>
                    {item.compensationRemark && <span className="text-[9px] text-amber-700 italic">({item.compensationRemark})</span>}
                  </div>
                )}

                {carriedIn > 0 && (
                  <div className="mb-2 text-[10px] font-bold text-purple-950 bg-purple-50 border border-purple-200 px-2 py-1 rounded-md">
                    📌 Carried from {item.carriedForwardFrom.month}: +₹{carriedIn}
                  </div>
                )}

                {carriedOut > 0 && (
                  <div className="mb-2 text-[10px] font-bold text-indigo-950 bg-indigo-50 border border-indigo-200 px-2 py-1 rounded-md">
                    ↗️ Carried to {item.carriedForwardTo.month}
                    {item.carriedForwardTo.academicYear ? ` (${item.carriedForwardTo.academicYear})` : ''}: ₹{carriedOut}
                  </div>
                )}
              </div>

              <div className="space-y-1.5 mt-2">
                <button
                  onClick={() => handleOpenPaymentModal(item)}
                  disabled={!item.isConfigured || item.status === 'Not Set'}
                  className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition-all ${
                    item.isConfigured && item.status !== 'Not Set'
                      ? 'bg-navy-900 text-white hover:bg-navy-800 shadow-xs'
                      : 'bg-gray-100 text-gray-400 cursor-not-allowed border border-gray-200'
                  }`}
                >
                  <CreditCard className="h-3.5 w-3.5" />
                  {item.isConfigured && item.status !== 'Not Set'
                    ? (balance > 0 ? 'Pay Month Fee' : (carriedOut > 0 ? 'Carried (View / Add)' : 'Record Payment'))
                    : 'Fee Not Set'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Collect Monthly Fee Modal */}
      {selectedMonthItem && (
        <Modal
          isOpen={paymentModalOpen}
          onClose={() => setPaymentModalOpen(false)}
          title={`Collect Fee — ${selectedMonthItem.month} ${selectedMonthItem.year}`}
          size="md"
        >
          <form onSubmit={handlePaymentSubmit} className="space-y-4">
            <div className="bg-navy-50 p-3.5 rounded-lg border border-navy-100 text-xs space-y-1.5">
              <div className="flex justify-between text-navy-900 font-semibold border-b border-navy-100 pb-1">
                <span>Month & Session:</span>
                <span>{selectedMonthItem.month} {selectedMonthItem.year}</span>
              </div>
              {(() => {
                const breakdown = computeMonthlyCategoryBreakdown(selectedMonthItem, student, {
                  includeCarryForward: selectedCarryTotal > 0,
                  prevMonthDue: selectedCarryTotal
                });
                const { tuition, transport, carried } = breakdown.totals;
                const carriedSourceLabel = [selectedMonthItem.carriedForwardFrom?.month, selectedCarryLabel]
                  .filter(Boolean)
                  .join(', ');

                return (
                  <>
                    <div className="flex justify-between text-gray-700">
                      <span>Tuition / Class Fee:</span>
                      <span>
                        ₹{tuition.due}
                        {tuition.paid > 0 && (
                          <span className="ml-1.5 text-[10px] text-gray-500">
                            (Paid: ₹{tuition.paid} | Rem: ₹{tuition.remaining})
                          </span>
                        )}
                      </span>
                    </div>
                    {(transport.due > 0 || student.usesTransport) && (
                      <div className="flex justify-between text-amber-900 font-medium">
                        <span>Transport Fee {student.transportRoute ? `(${student.transportRoute})` : ''}:</span>
                        <span>
                          ₹{transport.due}
                          {transport.paid > 0 && (
                            <span className="ml-1.5 text-[10px] text-amber-700">
                              (Paid: ₹{transport.paid} | Rem: ₹{transport.remaining})
                            </span>
                          )}
                        </span>
                      </div>
                    )}
                    {breakdown.otherFeesBreakdown.map((fee, idx) => (
                      <div key={idx} className="flex justify-between text-blue-900 font-medium">
                        <span>{fee.category}:</span>
                        <span>
                          ₹{fee.amount}
                          {fee.paid > 0 && (
                            <span className="ml-1.5 text-[10px] text-blue-700">
                              (Paid: ₹{fee.paid} | Rem: ₹{fee.due})
                            </span>
                          )}
                        </span>
                      </div>
                    ))}
                    {carried.due > 0 && (
                      <div className="flex justify-between text-purple-950 font-bold bg-purple-100/70 px-2 py-1 rounded border border-purple-200">
                        <span>
                          Carried Due ({carriedSourceLabel || 'Previous'}):
                        </span>
                        <span>
                          +₹{carried.due}
                          {carried.paid > 0 && (
                            <span className="ml-1.5 text-[10px] text-purple-800 font-semibold">
                              (Paid: ₹{carried.paid} | Rem: ₹{carried.remaining})
                            </span>
                          )}
                        </span>
                      </div>
                    )}
                  </>
                );
              })()}
              <div className="flex justify-between text-navy-900 font-bold border-t border-navy-200 pt-1">
                <span>Total Month Dues:</span>
                <span>₹{effectiveDue}</span>
              </div>
              <div className="flex justify-between text-schoolGreen-900 font-bold">
                <span>Already Paid:</span>
                <span>₹{effectivePaid}</span>
              </div>
              <div className="flex justify-between text-red-900 font-extrabold border-t border-navy-200 pt-1 text-sm">
                <span>Net Remaining Dues to Collect:</span>
                <span>₹{effectiveBalance}</span>
              </div>
            </div>

            <CarryForwardSelector
              priorUnpaidMonths={priorUnpaidMonths}
              selectedCarryMonths={selectedCarryMonths}
              onToggleMonth={handleToggleCarryMonth}
              onToggleAll={handleToggleAllCarryMonths}
              targetMonthName={selectedMonthItem.month}
            />

            {/* March Month Special Compensation / Concession Section */}
            {selectedMonthItem.month === 'March' && (
              <div className="bg-amber-50/90 border-2 border-amber-300 rounded-xl p-3.5 space-y-3 shadow-xs">
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    id="marchCompensationCheck"
                    checked={applyCompensation}
                    onChange={handleCompensationToggle}
                    className="h-4 w-4 text-navy-900 rounded border-amber-400 focus:ring-navy-900 cursor-pointer"
                  />
                  <label htmlFor="marchCompensationCheck" className="text-xs font-black text-amber-950 cursor-pointer flex items-center gap-1.5">
                    <span>🏷️ Apply March Month Fee Compensation / Concession</span>
                  </label>
                </div>

                {applyCompensation && (
                  <div className="space-y-3 pt-2 border-t border-amber-200">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-amber-900 uppercase tracking-wider mb-1">
                          Compensation Amount (₹) *
                        </label>
                        <input
                          type="number"
                          min="0"
                          placeholder="e.g. 500"
                          value={compensationInput}
                          onChange={(e) => handleCompensationAmountChange(e.target.value)}
                          className="w-full rounded-lg border border-amber-400 bg-white px-3 py-2 text-xs font-bold text-amber-950 focus:border-navy-900 focus:ring-1 focus:ring-navy-900 shadow-xs"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-amber-900 uppercase tracking-wider mb-1">
                          Source / Authority of Compensation *
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. Approved by Principal / Director"
                          value={compensationRemarkInput}
                          onChange={(e) => setCompensationRemarkInput(e.target.value)}
                          className="w-full rounded-lg border border-amber-400 bg-white px-3 py-2 text-xs text-amber-950 focus:border-navy-900 focus:ring-1 focus:ring-navy-900 shadow-xs"
                        />
                      </div>
                    </div>

                    {/* Calculation Summary Bar */}
                    <div className="bg-white/90 rounded-lg p-2.5 text-[11px] font-bold text-amber-950 flex flex-wrap items-center justify-between gap-2 border border-amber-300 shadow-xs">
                      <div>
                        <span>Original Due: <span className="font-extrabold text-navy-900">₹{effectiveBalance}</span></span>
                        <span className="mx-2 text-amber-500">|</span>
                        <span>Waiver: <span className="font-extrabold text-rose-700">-₹{Number(compensationInput) || 0}</span></span>
                      </div>
                      <div className="text-xs font-black text-schoolGreen-900 bg-emerald-50 px-2.5 py-1 rounded-md border border-emerald-300">
                        Net Collectible: ₹{Math.max(0, effectiveBalance - (Number(compensationInput) || 0))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Itemized Payment Category Inputs */}
            <div className="space-y-3 bg-gray-50 p-3.5 rounded-xl border border-gray-200">
              <span className="text-[11px] font-black uppercase text-navy-900 tracking-wider block border-b border-gray-200 pb-1">
                Enter Payment Breakdown by Fee Category (₹)
              </span>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-gray-700 uppercase tracking-wider mb-1">
                    Tuition Fee Payment (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={tuitionPayInput}
                    onChange={(e) => setTuitionPayInput(e.target.value)}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-xs font-bold text-gray-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                  />
                </div>

                {(selectedMonthItem.transportFee > 0 || student.usesTransport) && (
                  <div>
                    <label className="block text-[10px] font-bold text-amber-900 uppercase tracking-wider mb-1">
                      Transport Fee Payment (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={transportPayInput}
                      onChange={(e) => setTransportPayInput(e.target.value)}
                      className="w-full rounded-lg border border-amber-300 bg-amber-50/40 px-3 py-2 text-xs font-bold text-navy-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                    />
                  </div>
                )}

                {Object.keys(otherPayInputs).map((category) => (
                  <div key={category}>
                    <label className="block text-[10px] font-bold text-blue-900 uppercase tracking-wider mb-1">
                      {category} Payment (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={otherPayInputs[category]}
                      onChange={(e) => {
                        setOtherPayInputs({
                          ...otherPayInputs,
                          [category]: e.target.value
                        });
                      }}
                      className="w-full rounded-lg border border-blue-300 bg-blue-50/40 px-3 py-2 text-xs font-bold text-navy-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                    />
                  </div>
                ))}

                {((selectedCarryTotal > 0) || (selectedMonthItem?.carriedForwardFrom?.amount > 0)) && (
                  <div>
                    <label className="block text-[10px] font-bold text-purple-900 uppercase tracking-wider mb-1">
                      Carried Due Payment (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={carriedPayInput}
                      onChange={(e) => setCarriedPayInput(e.target.value)}
                      className="w-full rounded-lg border border-purple-300 bg-purple-50/40 px-3 py-2 text-xs font-bold text-navy-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                    />
                  </div>
                )}
              </div>

              <div className="bg-navy-900 text-white p-3 rounded-lg flex items-center justify-between font-bold text-xs">
                <span>Total Payment to Submit:</span>
                <span className="text-sm font-extrabold text-schoolGreen-400">₹{totalPaymentSum}</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                Payment Mode
              </label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-xs font-semibold text-gray-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
              >
                {['Cash', 'UPI', 'Online', 'Cheque', 'DD'].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                Remark / Note (Optional)
              </label>
              <input
                type="text"
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                placeholder="e.g. Paid in cash"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-xs text-gray-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
              />
            </div>

            {totalPaymentSum <= 0 && (!applyCompensation || Number(compensationInput) <= 0) && (
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800 font-semibold flex items-center gap-2">
                <span>✅</span>
                <span>Fee for {selectedMonthItem.month} {selectedMonthItem.year} is already fully settled. No pending dues remain.</span>
              </div>
            )}

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                disabled={submitting}
                className="flex-1 rounded-lg border border-gray-300 px-4 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || (totalPaymentSum <= 0 && (!applyCompensation || Number(compensationInput) <= 0))}
                className="flex-1 rounded-lg bg-navy-900 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-navy-800 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
              >
                {submitting ? 'Recording...' : (totalPaymentSum <= 0 && (!applyCompensation || Number(compensationInput) <= 0)) ? 'No Dues Pending (₹0)' : 'Submit Payment'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Set/Edit Individual Student Monthly Fee Modal */}
      {editFeeItem && (
        <Modal
          isOpen={editFeeModalOpen}
          onClose={() => setEditFeeModalOpen(false)}
          title={`Set Monthly Fee — ${student.firstName} ${student.lastName} (${editFeeItem.month} ${editFeeItem.year})`}
          size="md"
        >
          <form onSubmit={handleSaveEditFeeSubmit} className="space-y-4">
            <div className="bg-navy-50 p-3.5 rounded-lg border border-navy-100 text-xs space-y-1">
              <p className="text-navy-900 font-semibold">
                Set custom monthly fee for <span className="font-bold">{student.firstName} {student.lastName}</span> for <span className="font-bold">{editFeeItem.month} {editFeeItem.year}</span>.
              </p>
              <p className="text-gray-500 text-[11px]">
                This overrides the class default fee for this student for this specific month.
              </p>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-gray-700 uppercase tracking-wider mb-1">
                    Tuition Fee (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="50"
                    value={tuitionFeeInput}
                    onChange={(e) => setTuitionFeeInput(e.target.value)}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-xs font-bold text-gray-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-gray-700 uppercase tracking-wider mb-1">
                    Transport Fee (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="50"
                    value={transportFeeInput}
                    onChange={(e) => setTransportFeeInput(e.target.value)}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-xs font-bold text-gray-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                  />
                </div>
              </div>

              <div className="space-y-2 border border-gray-200 rounded-lg p-3 bg-gray-50/50">
                <div className="flex justify-between items-center mb-1">
                  <span className="block text-[10px] font-bold text-gray-700 uppercase tracking-wider">
                    Other Fee Categories
                  </span>
                  <button
                    type="button"
                    onClick={() => setOtherFeesInput([...otherFeesInput, { category: 'Exam Fee', amount: '0' }])}
                    className="text-[10px] font-bold text-navy-900 hover:underline flex items-center gap-1"
                  >
                    + Add Category
                  </button>
                </div>
                {otherFeesInput.map((fee, idx) => (
                  <div key={idx} className="flex gap-2 items-center">
                    <div className="flex-1">
                      <select
                        value={fee.category}
                        onChange={(e) => {
                          const newList = [...otherFeesInput];
                          newList[idx].category = e.target.value;
                          setOtherFeesInput(newList);
                        }}
                        className="w-full rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900 bg-white"
                      >
                        {['Exam Fee', 'Admission Fee', 'Annual Fee', 'Activity Fee', 'Computer / Lab Fee', 'Late Fee', 'Miscellaneous'].map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </div>
                    <div className="w-1/3">
                      <input
                        type="number"
                        min="0"
                        step="50"
                        value={fee.amount}
                        onChange={(e) => {
                          const newList = [...otherFeesInput];
                          newList[idx].amount = e.target.value;
                          setOtherFeesInput(newList);
                        }}
                        placeholder="Amount"
                        className="w-full rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-bold text-gray-900 focus:border-navy-900 focus:ring-1 focus:ring-navy-900 bg-white"
                      />
                    </div>
                    {otherFeesInput.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setOtherFeesInput(otherFeesInput.filter((_, i) => i !== idx));
                        }}
                        className="text-red-500 hover:text-red-700 text-xs font-bold p-1"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="bg-navy-900 text-white p-3 rounded-lg flex items-center justify-between font-bold text-xs mt-2">
                <span>Calculated Total Month Fee:</span>
                <span className="text-sm font-extrabold text-amber-300">
                  ₹{(Number(tuitionFeeInput) || 0) + (Number(transportFeeInput) || 0) + otherFeesInput.reduce((sum, item) => sum + (Number(item.amount) || 0), 0)}
                </span>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditFeeModalOpen(false)}
                disabled={savingFee}
                className="flex-1 rounded-lg border border-gray-300 px-4 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingFee}
                className="flex-1 rounded-lg bg-navy-900 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-navy-800 disabled:opacity-50"
              >
                {savingFee ? 'Saving...' : 'Update Monthly Fee'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Payment Success Confirmation & Receipt Modal */}
      <PaymentSuccessReceiptModal
        isOpen={successModalOpen}
        onClose={() => setSuccessModalOpen(false)}
        receiptData={successReceiptData}
      />
    </div>
  );
};

export default MonthlyFeeGrid;
