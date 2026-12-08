// Shared academic session start years (2024-2025 through 2035-2036)
export const SESSION_START_YEARS = Array.from({ length: 12 }, (_, idx) => 2024 + idx);

// Shared attendance year picker options (2026 through 2036)
export const ATTENDANCE_YEARS = Array.from({ length: 11 }, (_, idx) => 2026 + idx);

// Format local calendar date as YYYY-MM-DD (avoids UTC midnight shift around 12:00-5:30 AM IST)
export const getLocalDateString = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// Resolve actual calendar year for an academic month within a YYYY-YYYY session string
export const getAcademicMonthYear = (academicYearOrStart, monthName) => {
  const str = String(academicYearOrStart || '').trim();
  const match = str.match(/^(\d{4})/);
  const startYear = match ? parseInt(match[1], 10) : new Date().getFullYear();
  return ['January', 'February', 'March'].includes(monthName) ? startYear + 1 : startYear;
};

// Format optional residential address without stray commas or dashes
export const formatStudentAddress = (address, fallback = 'N/A') => {
  if (!address || typeof address !== 'object') return fallback;
  const parts = [address.current, address.city, address.state]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean)
    .join(', ');
  const pin = typeof address.pincode === 'string' ? address.pincode.trim() : '';
  if (!parts && !pin) return fallback;
  if (!parts) return pin;
  return pin ? `${parts} - ${pin}` : parts;
};

// Shared Theme Color Tokens for Status Badges (No hardcoded hex codes inline in components)

export const FEE_STATUS_THEME = {
  'Not Set': {
    label: 'Not Set',
    badgeClass: 'bg-gray-100 text-gray-600 border-gray-300',
    borderClass: 'border-gray-200',
    dotClass: 'bg-gray-400',
    colorHex: '#9ca3af'
  },
  Due: {
    label: 'Due',
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
    borderClass: 'border-red-300',
    dotClass: 'bg-red-600',
    colorHex: '#dc2626'
  },
  Partial: {
    label: 'Partially Paid',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    borderClass: 'border-amber-300',
    dotClass: 'bg-amber-500',
    colorHex: '#d97706'
  },
  Paid: {
    label: 'Paid',
    badgeClass: 'bg-schoolGreen-50 text-schoolGreen-800 border-schoolGreen-200',
    borderClass: 'border-schoolGreen-300',
    dotClass: 'bg-schoolGreen-600',
    colorHex: '#16a34a'
  },
  Carried: {
    label: 'Carried Forward',
    badgeClass: 'bg-purple-50 text-purple-800 border-purple-200',
    borderClass: 'border-purple-300',
    dotClass: 'bg-purple-600',
    colorHex: '#7e22ce'
  }
};
