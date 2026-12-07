/**
 * Computes per-category dues, already-paid amounts, and remaining collectible amounts
 * for a monthly fee item, using actual recorded category payments instead of greedy subtraction.
 */
export const computeMonthlyCategoryBreakdown = (
  item,
  student = {},
  { includeCarryForward = false, prevMonthDue = 0 } = {}
) => {
  if (!item) {
    return {
      tuition: '0',
      transport: '0',
      other: '0',
      carried: '0',
      otherFeesBreakdown: [],
      totals: {
        tuition: { due: 0, paid: 0, remaining: 0 },
        transport: { due: 0, paid: 0, remaining: 0 },
        other: { due: 0, paid: 0, remaining: 0 },
        carried: { due: 0, paid: 0, remaining: 0 }
      }
    };
  }

  const stTransport = (student?.usesTransport && Number(student?.transportFee) > 0)
    ? Number(student.transportFee)
    : 0;

  const transportVal = (item.transportFee !== undefined && item.transportFee !== null && Number(item.transportFee) > 0)
    ? Number(item.transportFee)
    : (item.tuitionFee !== undefined && Number(item.transportFee) === 0 ? 0 : stTransport);

  const otherVal = Number(item.otherFee) || 0;
  const existingCarried = Number(item.carriedForwardFrom?.amount) || 0;
  const addedCarried = (includeCarryForward && Number(prevMonthDue) > 0) ? Number(prevMonthDue) : 0;
  const carriedVal = existingCarried + addedCarried;
  const carriedOutVal = Number(item.carriedForwardTo?.amount) || 0;

  const baseDueNoCarried = Math.max(0, (Number(item.amountDue) || 0) + carriedOutVal - existingCarried);
  const tuitionVal = (item.tuitionFee !== undefined && item.tuitionFee !== null && Number(item.tuitionFee) > 0)
    ? Number(item.tuitionFee)
    : Math.max(0, baseDueNoCarried - transportVal - otherVal);

  const paymentsList = Array.isArray(item.payments) ? item.payments : [];
  const sumPaymentField = (field) => paymentsList.reduce((sum, p) => sum + (Number(p[field]) || 0), 0);

  let paidCarried = Number(item.carriedPaid) > 0 ? Number(item.carriedPaid) : sumPaymentField('carriedPaid');
  let paidTuition = Number(item.tuitionPaid) > 0 ? Number(item.tuitionPaid) : sumPaymentField('tuitionPaid');
  let paidTransport = Number(item.transportPaid) > 0 ? Number(item.transportPaid) : sumPaymentField('transportPaid');
  let paidOther = Number(item.otherPaid) > 0 ? Number(item.otherPaid) : sumPaymentField('otherPaid');

  const totalCategoryPaid = paidCarried + paidTuition + paidTransport + paidOther;
  const amountPaid = Number(item.amountPaid) || 0;
  const compensation = Number(item.compensationAmount) || 0;

  // Fallback to greedy allocation only for legacy payments that lack category fields
  if (totalCategoryPaid === 0 && amountPaid > 0) {
    let rem = amountPaid;
    paidCarried = Math.min(rem, existingCarried);
    rem = Math.max(0, rem - paidCarried);
    paidTuition = Math.min(rem, tuitionVal);
    rem = Math.max(0, rem - paidTuition);
    paidTransport = Math.min(rem, transportVal);
    rem = Math.max(0, rem - paidTransport);
    paidOther = Math.min(rem, otherVal);
  }

  // Deduct already-saved March compensation in order: Tuition -> Transport -> Other -> Carried
  let remComp = compensation;
  const compTuition = Math.min(remComp, Math.max(0, tuitionVal - paidTuition));
  remComp = Math.max(0, remComp - compTuition);
  const compTransport = Math.min(remComp, Math.max(0, transportVal - paidTransport));
  remComp = Math.max(0, remComp - compTransport);
  const compOther = Math.min(remComp, Math.max(0, otherVal - paidOther));
  remComp = Math.max(0, remComp - compOther);
  const compCarried = Math.min(remComp, Math.max(0, existingCarried - paidCarried));

  const effectiveTotalDue = (Number(item.amountDue) || 0) + addedCarried;
  const netRemainingMonthDue = Math.max(0, effectiveTotalDue - (amountPaid + compensation));

  let dueTuition = Math.max(0, tuitionVal - paidTuition - compTuition);
  let dueTransport = Math.max(0, transportVal - paidTransport - compTransport);
  let dueOther = Math.max(0, otherVal - paidOther - compOther);
  let dueCarried = Math.max(0, carriedVal - paidCarried - compCarried);

  // If this month's unpaid balance was already carried out to the next month, nothing remains due here
  if (carriedOutVal > 0 && netRemainingMonthDue <= addedCarried) {
    dueTuition = 0;
    dueTransport = 0;
    dueOther = 0;
    dueCarried = addedCarried;
  } else if (netRemainingMonthDue === 0) {
    dueTuition = 0;
    dueTransport = 0;
    dueOther = 0;
    dueCarried = 0;
  }

  let otherFeesBreakdown = [];
  const activeOtherFees = Array.isArray(item.otherFees)
    ? item.otherFees.filter((fee) => (Number(fee.amount) || 0) > 0 || (Number(fee.paid) || 0) > 0)
    : [];
  if (activeOtherFees.length > 0) {
    const hasExplicitItemPaid = activeOtherFees.some((fee) => Number(fee.paid) > 0);
    let remFallbackOther = paidOther;
    let remCompOther = compOther;

    otherFeesBreakdown = activeOtherFees.map((fee) => {
      const feeAmount = Number(fee.amount) || 0;
      let feePaid = 0;
      if (hasExplicitItemPaid) {
        feePaid = Math.min(feeAmount, Number(fee.paid) || 0);
      } else {
        feePaid = Math.min(feeAmount, remFallbackOther);
        remFallbackOther = Math.max(0, remFallbackOther - feePaid);
      }
      const itemComp = Math.min(remCompOther, Math.max(0, feeAmount - feePaid));
      remCompOther = Math.max(0, remCompOther - itemComp);

      const remainingDue = netRemainingMonthDue === 0 || (carriedOutVal > 0 && netRemainingMonthDue <= addedCarried)
        ? 0
        : Math.max(0, feeAmount - feePaid - itemComp);

      return {
        category: fee.category,
        amount: feeAmount,
        paid: feePaid,
        due: remainingDue
      };
    });
  } else if (otherVal > 0) {
    otherFeesBreakdown = [{
      category: item.otherFeeType || 'Other Fee',
      amount: otherVal,
      paid: paidOther,
      due: dueOther
    }];
  }

  return {
    tuition: dueTuition.toString(),
    transport: dueTransport.toString(),
    other: dueOther.toString(),
    carried: dueCarried.toString(),
    otherFeesBreakdown,
    totals: {
      tuition: { due: tuitionVal, paid: paidTuition + compTuition, remaining: dueTuition },
      transport: { due: transportVal, paid: paidTransport + compTransport, remaining: dueTransport },
      other: { due: otherVal, paid: paidOther + compOther, remaining: dueOther },
      carried: { due: carriedVal, paid: paidCarried + compCarried, remaining: dueCarried }
    }
  };
};

/**
 * Computes initial category input strings after applying optional carry-forward and March compensation.
 */
export const computePaymentInputValues = (
  item,
  student = {},
  { includeCarryForward = false, prevMonthDue = 0, compensationAmount = 0 } = {}
) => {
  const rawInputs = computeMonthlyCategoryBreakdown(item, student, {
    includeCarryForward,
    prevMonthDue
  });

  let remainingComp = Math.max(0, Number(compensationAmount) || 0);

  const rawTuition = Number(rawInputs.tuition) || 0;
  const tuitionDeduction = Math.min(remainingComp, rawTuition);
  remainingComp = Math.max(0, remainingComp - tuitionDeduction);

  const rawTransport = Number(rawInputs.transport) || 0;
  const transportDeduction = Math.min(remainingComp, rawTransport);
  remainingComp = Math.max(0, remainingComp - transportDeduction);

  const otherPayInputs = {};
  rawInputs.otherFeesBreakdown.forEach((of) => {
    const rawOther = Number(of.due) || 0;
    const otherDeduction = Math.min(remainingComp, rawOther);
    remainingComp = Math.max(0, remainingComp - otherDeduction);
    otherPayInputs[of.category] = Math.max(0, rawOther - otherDeduction).toString();
  });

  const rawCarried = Number(rawInputs.carried) || 0;
  const carriedDeduction = Math.min(remainingComp, rawCarried);

  return {
    tuition: Math.max(0, rawTuition - tuitionDeduction).toString(),
    transport: Math.max(0, rawTransport - transportDeduction).toString(),
    otherPayInputs,
    carried: Math.max(0, rawCarried - carriedDeduction).toString()
  };
};
