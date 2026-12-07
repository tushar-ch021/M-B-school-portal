import React from 'react';

const getOptionKey = (pm) => pm?.key || String(pm?.monthIndex);

const formatOptionLabel = (pm) => {
  if (!pm) return '';
  return pm.isPriorSession
    ? `${pm.month} ${pm.year} (${pm.academicYear})`
    : `${pm.month} ${pm.year}`;
};

const CarryForwardSelector = ({
  priorUnpaidMonths = [],
  selectedCarryMonths = [],
  onToggleMonth,
  onToggleAll,
  targetMonthName
}) => {
  if (!Array.isArray(priorUnpaidMonths) || priorUnpaidMonths.length === 0) {
    return null;
  }

  const totalPriorDue = priorUnpaidMonths.reduce((sum, m) => sum + (Number(m.unpaidAmount) || 0), 0);
  const allSelected = priorUnpaidMonths.every((m) => selectedCarryMonths.includes(getOptionKey(m)));

  if (priorUnpaidMonths.length === 1) {
    const onlyMonth = priorUnpaidMonths[0];
    const onlyKey = getOptionKey(onlyMonth);
    const isChecked = selectedCarryMonths.includes(onlyKey);

    return (
      <div className="bg-amber-50 border border-amber-200 p-2.5 rounded-lg flex items-center gap-2">
        <input
          type="checkbox"
          id={`carryForwardSingle_${targetMonthName}`}
          checked={isChecked}
          onChange={() => onToggleMonth(onlyKey)}
          className="h-4 w-4 text-navy-900 rounded border-gray-300 focus:ring-navy-900 cursor-pointer"
        />
        <label htmlFor={`carryForwardSingle_${targetMonthName}`} className="text-xs font-bold text-amber-950 cursor-pointer">
          Include previous due (₹{onlyMonth.unpaidAmount} from {formatOptionLabel(onlyMonth)}) into {targetMonthName}
        </label>
      </div>
    );
  }

  return (
    <div className="bg-amber-50 border border-amber-200 p-3 rounded-lg space-y-2">
      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id={`carryForwardAll_${targetMonthName}`}
          checked={allSelected}
          onChange={(e) => onToggleAll(e.target.checked)}
          className="h-4 w-4 text-navy-900 rounded border-gray-300 focus:ring-navy-900 cursor-pointer"
        />
        <label htmlFor={`carryForwardAll_${targetMonthName}`} className="text-xs font-bold text-amber-950 cursor-pointer">
          Include all previous unpaid dues (₹{totalPriorDue} across {priorUnpaidMonths.length} months) into {targetMonthName}
        </label>
      </div>

      <div className="flex flex-wrap gap-2 pl-6">
        {priorUnpaidMonths.map((pm) => {
          const itemKey = getOptionKey(pm);
          const isChecked = selectedCarryMonths.includes(itemKey);
          return (
            <label
              key={itemKey}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-bold cursor-pointer transition-colors ${
                isChecked
                  ? 'bg-purple-100 border-purple-300 text-purple-950'
                  : 'bg-white border-amber-200 text-amber-950 hover:bg-amber-100/60'
              }`}
            >
              <input
                type="checkbox"
                checked={isChecked}
                onChange={() => onToggleMonth(itemKey)}
                className="h-3.5 w-3.5 text-navy-900 rounded border-gray-300 focus:ring-navy-900 cursor-pointer"
              />
              <span>
                {pm.month} {pm.year}
                {pm.isPriorSession ? ` [${pm.academicYear}]` : ''}: ₹{pm.unpaidAmount}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
};

export default CarryForwardSelector;
