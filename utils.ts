import { Student } from './types';

/**
 * Chuẩn hoá chuỗi bỏ dấu tiếng Việt và chuyển về chữ thường:
 * - Sử dụng bảng mã NFD và loại bỏ các dấu thanh / dấu phụ ([\u0300-\u036f])
 * - Chuyển đổi ký tự đặc biệt đ/Đ ➔ d
 * - Chuyển toàn bộ về chữ thường và cắt khoảng trắng dư thừa
 */
export const removeVietnameseTones = (str: unknown): string => {
  if (str === null || str === undefined) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd');
};

export const normalizeSearchText = (text: unknown): string => {
  return removeVietnameseTones(text).toLowerCase().trim();
};

/**
 * Kiểm tra học sinh có khớp với từ khoá tìm kiếm hay không:
 * - Không phân biệt chữ hoa / chữ thường
 * - Không phân biệt dấu tiếng Việt (NFD, đ/Đ -> d, á/à/ả... -> a)
 * - Phạm vi tìm kiếm linh hoạt:
 *   + Họ và tên học sinh
 *   + Số điện thoại 1 hoặc Số điện thoại 2
 *   + Tên lớp (VD: 12A1, 10...)
 *   + Khối / Nhóm
 * - Hỗ trợ cả tìm cụm từ chính xác hoặc tìm nhiều từ khoá kết hợp (VD: "hiep 12a1")
 */
export const matchStudentSearch = (student: Partial<Student> | null | undefined, searchTerm: unknown): boolean => {
  const normalizedTerm = normalizeSearchText(searchTerm);
  if (!normalizedTerm) return true;
  if (!student) return false;

  const nameNorm = normalizeSearchText(student['HỌ TÊN HS']);
  const phone1Norm = normalizeSearchText(student['SỐ ĐIỆN THOẠI 1']);
  const phone2Norm = normalizeSearchText(student['SỐ ĐIỆN THOẠI 2']);
  const classNorm = normalizeSearchText(student['TÊN LỚP']);
  const gradeNorm = normalizeSearchText(student['KHỐI']);

  // Kiểm tra từng trường cụ thể
  if (
    nameNorm.includes(normalizedTerm) ||
    phone1Norm.includes(normalizedTerm) ||
    phone2Norm.includes(normalizedTerm) ||
    classNorm.includes(normalizedTerm) ||
    gradeNorm.includes(normalizedTerm)
  ) {
    return true;
  }

  // Chuỗi tổng hợp để hỗ trợ tìm kiếm kết hợp nhiều từ (VD: "hiệp 12a1", "duc 0912")
  const combinedInfo = `${nameNorm} ${phone1Norm} ${phone2Norm} ${classNorm} ${gradeNorm}`;
  if (combinedInfo.includes(normalizedTerm)) {
    return true;
  }

  const words = normalizedTerm.split(/\s+/).filter(w => w.length > 0);
  if (words.length > 1) {
    return words.every(word => combinedInfo.includes(word));
  }

  return false;
};

/**
 * Chuẩn hoá chuỗi ngày thành YYYY-MM-DD an toàn theo giờ địa phương
 */
export const cleanDateStr = (val: any): string => {
  if (!val) return '';
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const holidayMatch = str.match(/^\((\d{4}-\d{1,2}-\d{1,2})\)-Ngh[iỉ]$/i);
  if (holidayMatch) return '';
  const dmyMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }
  const dateObj = new Date(val);
  if (isNaN(dateObj.getTime())) return str.split(/[T ]/)[0];
  return dateObj.toLocaleDateString('en-CA');
};

export const isHolidayScheduleToken = (token: unknown): boolean => {
  if (!token) return false;
  return /^\(\d{4}-\d{1,2}-\d{1,2}\)-Ngh[iỉ]$/i.test(String(token).trim());
};

export const extractHolidayDate = (token: unknown): string => {
  if (!token) return '';
  const match = String(token).trim().match(/^\((\d{4})-(\d{1,2})-(\d{1,2})\)-Ngh[iỉ]$/i);
  if (!match) return '';
  return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
};

export const formatHolidayToken = (dateStr: string): string => {
  const clean = cleanDateStr(dateStr);
  return clean ? `(${clean})-Nghỉ` : '';
};

/**
 * Tách chuỗi lịch học / lịch dạy thành:
 * - studyDates: các ngày học/dạy thực tế (YYYY-MM-DD), đã loại bỏ các ngày nghỉ
 * - holidayDates: các ngày nghỉ được lưu dưới dạng (YYYY-MM-DD)-Nghỉ
 */
export const parseScheduleEntries = (rawSchedule: unknown): { studyDates: string[]; holidayDates: string[] } => {
  if (!rawSchedule) return { studyDates: [], holidayDates: [] };
  const tokens = String(rawSchedule).split(/\s+/).filter(Boolean);
  const holidaySet = new Set<string>();
  const studySet = new Set<string>();

  tokens.forEach(token => {
    const hol = extractHolidayDate(token);
    if (hol) {
      holidaySet.add(hol);
      return;
    }
    const clean = cleanDateStr(token);
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      studySet.add(clean);
    }
  });

  // Nếu một ngày vừa có trong ngày nghỉ vừa có trong ngày học thì ưu tiên tính là ngày nghỉ
  holidaySet.forEach(h => studySet.delete(h));

  return {
    studyDates: Array.from(studySet).sort(),
    holidayDates: Array.from(holidaySet).sort()
  };
};

/**
 * Gộp danh sách ngày học và ngày nghỉ thành chuỗi lưu Datasheet, sắp xếp theo thứ tự thời gian
 */
export const serializeScheduleEntries = (studyDates: string[], holidayDates: string[]): string => {
  const holidaySet = new Set(holidayDates.map(d => cleanDateStr(d)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)));
  const studySet = new Set(
    studyDates
      .map(d => cleanDateStr(d))
      .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !holidaySet.has(d))
  );

  const items: { date: string; token: string }[] = [];
  studySet.forEach(d => items.push({ date: d, token: d }));
  holidaySet.forEach(d => items.push({ date: d, token: `(${d})-Nghỉ` }));

  items.sort((a, b) => a.date.localeCompare(b.date));
  return items.map(i => i.token).join(' ');
};

/**
 * Định dạng ngày đầy đủ tiếng Việt: Thứ ..., ngày DD/MM/YYYY
 */
export const formatFullDateVN = (dateStr: unknown): string => {
  if (!dateStr) return '';
  const str = String(dateStr).trim();
  const parts = str.split('-');
  if (parts.length !== 3) return str;
  const [y, m, d] = parts.map(Number);
  const date = new Date(y, m - 1, d);
  const days = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  const dayName = days[date.getDay()] || '';
  return `${dayName}, ngày ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
};

export type TuitionPaymentMode = 'monthly' | 'session' | 'semester';

export const isMonthFeeTag = (tag: string): boolean => /^T\d{1,2}(\/\d{4})?$/i.test(tag.trim());
export const isSessionFeeTag = (tag: string): boolean => /^B\d+$/i.test(tag.trim());
export const isSemesterFeeTag = (tag: string): boolean => /^HK[12](\/\d{4})?$/i.test(tag.trim());

export const getSessionNumber = (tag: string): number => {
  const m = tag.trim().match(/^B(\d+)$/i);
  return m ? parseInt(m[1], 10) : 0;
};

export const normalizeSingleFeeTag = (raw: string): string => {
  const t = raw.trim();
  if (!t) return '';
  if (/^b\d+$/i.test(t)) return `B${parseInt(t.slice(1), 10)}`;
  if (/^hk[12](\/\d{4})?$/i.test(t)) return t.toUpperCase();
  if (/^t\d{1,2}(\/\d{4})?$/i.test(t)) return `T${t.slice(1)}`;
  return t;
};

export const parseFeeTags = (rawFees: unknown): string[] => {
  if (!rawFees) return [];
  const rawList = String(rawFees).split(/\s+/).map(normalizeSingleFeeTag).filter(Boolean);
  return Array.from(new Set(rawList));
};

/**
 * Sắp xếp thẻ học phí chuẩn:
 * 1. Theo tháng (T1/2026 -> T12/2026)
 * 2. Theo học kỳ (HK1, HK2)
 * 3. Theo buổi (B1, B2, ..., B10...)
 * 4. Thẻ khác (nếu có)
 */
export const sortFeeTags = (tags: string[]): string[] => {
  const unique = Array.from(new Set(tags.map(normalizeSingleFeeTag).filter(Boolean)));
  const getCategoryRank = (t: string) => {
    if (isMonthFeeTag(t)) return 0;
    if (isSemesterFeeTag(t)) return 1;
    if (isSessionFeeTag(t)) return 2;
    return 3;
  };

  return unique.sort((a, b) => {
    const rankA = getCategoryRank(a);
    const rankB = getCategoryRank(b);
    if (rankA !== rankB) return rankA - rankB;

    if (rankA === 0) {
      const partA = a.replace(/^T/i, '').split('/');
      const partB = b.replace(/^T/i, '').split('/');
      const ma = parseInt(partA[0], 10) || 0;
      const ya = parseInt(partA[1], 10) || new Date().getFullYear();
      const mb = parseInt(partB[0], 10) || 0;
      const yb = parseInt(partB[1], 10) || new Date().getFullYear();
      if (ya !== yb) return ya - yb;
      return ma - mb;
    }

    if (rankA === 1) {
      const partA = a.toUpperCase().replace(/^HK/, '').split('/');
      const partB = b.toUpperCase().replace(/^HK/, '').split('/');
      const ha = parseInt(partA[0], 10) || 0;
      const ya = parseInt(partA[1], 10) || 0;
      const hb = parseInt(partB[0], 10) || 0;
      const yb = parseInt(partB[1], 10) || 0;
      if (ya !== yb) return ya - yb;
      return ha - hb;
    }

    if (rankA === 2) {
      return getSessionNumber(a) - getSessionNumber(b);
    }

    return a.localeCompare(b, 'vi');
  });
};

export const checkFeesIncludeMonth = (fees: string[], month: number, year: number): boolean => {
  const tagWithYear = `T${month}/${year}`;
  const tagWithoutYear = `T${month}`;
  const currentYear = new Date().getFullYear();
  if (fees.includes(tagWithYear)) return true;
  if (year === currentYear && fees.includes(tagWithoutYear)) return true;
  return false;
};

export const checkFeesIncludeSemester = (fees: string[], semester: 'HK1' | 'HK2'): boolean => {
  const upper = fees.map(f => f.toUpperCase());
  return upper.some(f => f === semester || f.startsWith(`${semester}/`));
};

export const getCurrentSemesterKey = (monthNumber: number): 'HK1' | 'HK2' => {
  // HK1: Tháng 8, 9, 10, 11, 12, 1; HK2: Tháng 2, 3, 4, 5, 6, 7
  return monthNumber >= 8 || monthNumber === 1 ? 'HK1' : 'HK2';
};

/**
 * Thống kê số ngày học sinh đã học (tính theo lịch học <= hôm nay, trừ ngày nghỉ và ngày vắng mặt)
 */
export const getStudentStudyMetrics = (student: Partial<Student>, referenceToday?: Date) => {
  const today = referenceToday || new Date();
  const todayStr = cleanDateStr(today);

  const { studyDates: scheduleDates, holidayDates } = parseScheduleEntries(student['LỊCH HỌC']);
  const holidaySet = new Set(holidayDates);

  const absenceSet = new Set(
    String(student['ĐIỂM DANH HS'] || '')
      .split(/\s+/)
      .filter(Boolean)
      .map(d => cleanDateStr(d))
      .filter(d => Boolean(d) && !holidaySet.has(d))
  );

  const taughtDates = scheduleDates.filter(d => d <= todayStr);
  const studiedDates = taughtDates.filter(d => !absenceSet.has(d));
  const endDate = scheduleDates.length > 0 ? scheduleDates[scheduleDates.length - 1] : '';

  return {
    scheduleDates,
    holidayDates,
    taughtDates,
    studiedDates,
    taughtCount: taughtDates.length,
    studiedCount: studiedDates.length,
    absenceCount: absenceSet.size,
    endDate,
    isFinished: Boolean(endDate && todayStr > endDate)
  };
};

/**
 * Tính ngày đến hạn ghi nhận nợ học phí của 1 tháng cụ thể dựa trên NGÀY BẮT ĐẦU:
 * - Học sinh bắt đầu ngày 20/12/2026:
 *   + Tháng 12/2026 đến hạn ngày 20/01/2027
 *   + Tháng 01/2027 đến hạn ngày 20/02/2027
 * - Nếu ngày bắt đầu lớn hơn số ngày tối đa của tháng kế tiếp (VD: 31/01 -> 28/02), tự lấy ngày cuối tháng kế tiếp.
 * - Trả về null nếu thiếu ngày bắt đầu hoặc tháng cần xét trước tháng bắt đầu.
 */
export const getStudentMonthDueDate = (
  startDateStr: string,
  month: number,
  year: number
): Date | null => {
  if (!startDateStr) return null;
  const clean = cleanDateStr(startDateStr);
  const parts = clean.split('-');
  if (parts.length < 3) return null;

  const startYear = parseInt(parts[0], 10);
  const startMonth = parseInt(parts[1], 10);
  const startDay = parseInt(parts[2], 10);
  if (isNaN(startYear) || isNaN(startMonth) || isNaN(startDay)) return null;

  if (year < startYear || (year === startYear && month < startMonth)) {
    return null;
  }

  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const daysInNextMonth = new Date(nextYear, nextMonth, 0).getDate();
  const dueDay = Math.min(startDay, daysInNextMonth);

  return new Date(nextYear, nextMonth - 1, dueDay);
};

/**
 * Kiểm tra tháng (month/year) của học sinh đã đủ 1 tháng kể từ chu kỳ học để ghi nhận nợ phí hay chưa.
 */
export const isMonthDueForStudent = (
  startDateStr: string,
  month: number,
  year: number,
  referenceToday?: Date
): boolean => {
  const dueDate = getStudentMonthDueDate(startDateStr, month, year);
  if (!dueDate) return false;

  const today = referenceToday || new Date();
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return todayMidnight >= dueDate;
};

export const getRequiredMonthsForStudent = (
  startDateStr: string,
  endDateStr?: string,
  referenceToday?: Date
): string[] => {
  if (!startDateStr) return [];
  const clean = cleanDateStr(startDateStr);
  const parts = clean.split('-');
  if (parts.length < 3) return [];

  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  if (isNaN(year) || isNaN(month)) return [];
  const start = new Date(year, month - 1, 1);

  const today = referenceToday || new Date();
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const targetDate = new Date(todayMidnight.getFullYear(), todayMidnight.getMonth(), 1);
  let finalTarget = targetDate;

  if (endDateStr) {
    const endClean = cleanDateStr(endDateStr);
    const endParts = endClean.split('-');
    if (endParts.length === 3) {
      const endMonthDate = new Date(parseInt(endParts[0], 10), parseInt(endParts[1], 10) - 1, 1);
      if (!isNaN(endMonthDate.getTime()) && endMonthDate < targetDate) {
        finalTarget = endMonthDate;
      }
    }
  }

  const required: string[] = [];
  const curr = new Date(start.getFullYear(), start.getMonth(), 1);
  while (curr <= finalTarget) {
    const currMonth = curr.getMonth() + 1;
    const currYear = curr.getFullYear();
    const dueDate = getStudentMonthDueDate(clean, currMonth, currYear);
    // Chỉ ghi nhận nợ phí với các tháng đã đủ/quá 1 tháng (hôm nay >= ngày đến hạn)
    if (dueDate && todayMidnight >= dueDate) {
      required.push(`T${currMonth}/${currYear}`);
    }
    curr.setMonth(curr.getMonth() + 1);
  }
  return required;
};

/**
 * Rút gọn hiển thị chuỗi thẻ buổi (B1 B2 B3 B4 -> B1→B4) cho các bảng hẹp
 */
export const formatSessionTagsCompact = (sessionTags: string[]): string[] => {
  const nums = Array.from(new Set(sessionTags.map(getSessionNumber).filter(n => n > 0))).sort((a, b) => a - b);
  if (nums.length === 0) return [];
  if (nums.length <= 4) return nums.map(n => `B${n}`);

  const ranges: string[] = [];
  let start = nums[0];
  let prev = nums[0];
  for (let i = 1; i < nums.length; i++) {
    if (nums[i] === prev + 1) {
      prev = nums[i];
    } else {
      ranges.push(start === prev ? `B${start}` : `B${start}→B${prev}`);
      start = nums[i];
      prev = nums[i];
    }
  }
  ranges.push(start === prev ? `B${start}` : `B${start}→B${prev}`);
  return ranges;
};

/**
 * Phân tích toàn diện tình trạng đóng phí của học sinh theo 3 hình thức: Theo tháng, Theo buổi (B1 B2...), Theo học kỳ (HK1, HK2)
 */
export const analyzeStudentTuition = (student: Partial<Student>, referenceToday?: Date) => {
  const today = referenceToday || new Date();
  const allTags = sortFeeTags(parseFeeTags(student['ĐÓNG HỌC PHÍ']));
  const monthTags = allTags.filter(isMonthFeeTag);
  const sessionTags = allTags.filter(isSessionFeeTag);
  const semesterTags = allTags.filter(isSemesterFeeTag);

  const studyMetrics = getStudentStudyMetrics(student, today);

  // Xác định hình thức đóng phí chính của học sinh
  let primaryMode: TuitionPaymentMode = 'monthly';
  if (sessionTags.length > 0 && monthTags.length === 0 && semesterTags.length === 0) {
    primaryMode = 'session';
  } else if (semesterTags.length > 0 && monthTags.length === 0) {
    primaryMode = 'semester';
  }

  const paidSessionNums = new Set(sessionTags.map(getSessionNumber).filter(n => n > 0));
  const missingSessionTags: string[] = [];
  for (let i = 1; i <= studyMetrics.studiedCount; i++) {
    if (!paidSessionNums.has(i)) {
      missingSessionTags.push(`B${i}`);
    }
  }

  const currentSemester = getCurrentSemesterKey(today.getMonth() + 1);
  const hasHK1 = checkFeesIncludeSemester(allTags, 'HK1');
  const hasHK2 = checkFeesIncludeSemester(allTags, 'HK2');
  const hasCurrentSemester = currentSemester === 'HK1' ? hasHK1 : hasHK2;

  const requiredMonths = getRequiredMonthsForStudent(
    String(student['NGÀY BẮT ĐẦU'] || ''),
    studyMetrics.endDate,
    today
  );

  const missingMonths = requiredMonths.filter(reqTag => {
    const [mPart, yPart] = reqTag.replace(/^T/i, '').split('/');
    return !checkFeesIncludeMonth(allTags, parseInt(mPart, 10), parseInt(yPart, 10));
  });

  let unpaidItems: string[] = [];
  if (primaryMode === 'session') {
    unpaidItems = missingSessionTags;
  } else if (primaryMode === 'semester') {
    // Nếu đang ở kỳ học hiện tại mà chưa đóng kỳ đó
    if (!hasCurrentSemester) {
      unpaidItems = [currentSemester];
    }
  } else {
    unpaidItems = missingMonths;
  }

  const unpaidLabels =
    primaryMode === 'session' && unpaidItems.length > 4
      ? `${formatSessionTagsCompact(unpaidItems).join(', ')} (${unpaidItems.length} buổi)`
      : unpaidItems.join(', ');

  return {
    primaryMode,
    allTags,
    monthTags,
    sessionTags,
    semesterTags,
    studiedCount: studyMetrics.studiedCount,
    taughtCount: studyMetrics.taughtCount,
    endDate: studyMetrics.endDate,
    isFinished: studyMetrics.isFinished,
    paidSessionsCount: sessionTags.length,
    missingSessionTags,
    hasHK1,
    hasHK2,
    currentSemester,
    hasCurrentSemester,
    requiredMonths,
    missingMonths,
    unpaidItems,
    unpaidCount: unpaidItems.length,
    unpaidLabels,
    isUpToDate: unpaidItems.length === 0
  };
};
