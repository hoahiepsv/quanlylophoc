import React, { useState, useMemo } from 'react';
import { Student } from '../types';
import { apiService } from '../services/apiService';
import {
  matchStudentSearch,
  cleanDateStr,
  TuitionPaymentMode,
  parseFeeTags,
  sortFeeTags,
  checkFeesIncludeMonth,
  checkFeesIncludeSemester,
  getStudentStudyMetrics,
  getSessionNumber,
  isMonthFeeTag,
  isSessionFeeTag,
  isSemesterFeeTag,
  formatSessionTagsCompact,
  getCurrentSemesterKey,
  getStudentMonthDueDate,
  isMonthDueForStudent,
  analyzeStudentTuition
} from '../utils';
import {
  CreditCard,
  CheckCircle2,
  XCircle,
  Search,
  X,
  RotateCw,
  Download,
  CheckSquare,
  Square,
  ChevronLeft,
  ChevronRight,
  Filter,
  Users,
  AlertCircle,
  Calendar,
  Phone,
  Layers,
  BookOpen,
  Zap,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  Image as ImageIcon
} from 'lucide-react';
import TuitionJpegExportModal from './TuitionJpegExportModal';
import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';

interface TuitionManagementProps {
  students: Student[];
  onRefresh: () => Promise<void>;
}

export { sortFeeTags };

export const checkStudentPaidMonth = (student: Student, month: number, year: number): boolean => {
  const fees = parseFeeTags(student['ĐÓNG HỌC PHÍ']);
  return checkFeesIncludeMonth(fees, month, year);
};

const TuitionManagement: React.FC<TuitionManagementProps> = ({ students, onRefresh }) => {
  const today = useMemo(() => new Date(), []);

  // 3 hình thức đóng phí: theo tháng | theo buổi (B1 B2...) | theo học kỳ (HK1, HK2)
  const [paymentMode, setPaymentMode] = useState<TuitionPaymentMode>('monthly');

  // State cho chế độ Theo tháng
  const [selectedYear, setSelectedYear] = useState<number>(today.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(today.getMonth() + 1);
  const [multiMonths, setMultiMonths] = useState<number[]>([today.getMonth() + 1]);
  const [isMultiMonthMode, setIsMultiMonthMode] = useState<boolean>(false);

  // State cho chế độ Theo buổi (B1, B2, B3...)
  const [sessionApplyMode, setSessionApplyMode] = useState<'studied' | 'manual'>('studied');
  const [selectedSessionNums, setSelectedSessionNums] = useState<number[]>([1]);
  const [sessionGridLimit, setSessionGridLimit] = useState<number>(24);

  // State cho chế độ Theo học kỳ (HK1, HK2)
  const [selectedSemesters, setSelectedSemesters] = useState<('HK1' | 'HK2')[]>(() => [
    getCurrentSemesterKey(today.getMonth() + 1)
  ]);

  // Bộ lọc & sắp xếp chung
  const [filterGrade, setFilterGrade] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'unpaid' | 'debt' | 'paid'>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [includeDroppedOut, setIncludeDroppedOut] = useState<boolean>(false);
  type TuitionSortKey = 'default' | 'name' | 'group' | 'className' | 'phone' | 'status' | 'history';
  const [sortConfig, setSortConfig] = useState<{ key: TuitionSortKey; dir: 'asc' | 'desc' }>({ key: 'default', dir: 'asc' });

  const handleSort = (key: Exclude<TuitionSortKey, 'default'>) => {
    const defaultDir: 'asc' | 'desc' = key === 'history' ? 'desc' : 'asc';
    setSortConfig(prev => {
      if (prev.key !== key) return { key, dir: defaultDir };
      if (prev.dir === defaultDir) return { key, dir: defaultDir === 'asc' ? 'desc' : 'asc' };
      return { key: 'default', dir: 'asc' };
    });
  };

  // Chọn học sinh để áp dụng hàng loạt
  const [selectedRowIndexes, setSelectedRowIndexes] = useState<Set<number>>(new Set());

  // Trạng thái xử lý
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isJpegModalOpen, setIsJpegModalOpen] = useState<boolean>(false);
  const [savingProgress, setSavingProgress] = useState<{ current: number; total: number } | null>(null);
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);

  // Modal xác nhận áp dụng hàng loạt
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    action: 'mark_paid' | 'mark_unpaid';
    mode: TuitionPaymentMode;
    description: string;
    targetMonths?: { month: number; year: number }[];
    targetSessionMode?: 'studied' | 'manual';
    targetSessionNums?: number[];
    targetSemesters?: ('HK1' | 'HK2')[];
    studentCount: number;
    sampleNames: string[];
  } | null>(null);

  // Modal chỉnh sửa chi tiết cho 1 học sinh (chỉ lưu khi bấm HOÀN TẤT)
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [editingDraftFees, setEditingDraftFees] = useState<string[]>([]);
  const [editingModalTab, setEditingModalTab] = useState<TuitionPaymentMode>('monthly');
  const [modalSessionLimit, setModalSessionLimit] = useState<number>(24);
  const [isSavingEditingModal, setIsSavingEditingModal] = useState<boolean>(false);

  const showToast = (text: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  // Danh sách các khối / nhóm thực tế
  const activeGrades = useMemo(() => {
    const gradesSet = new Set<string>();
    students.forEach(s => {
      const g = String(s['KHỐI'] || '').trim();
      if (g && g !== 'undefined' && g !== 'null' && g !== 'Đã thôi học') {
        gradesSet.add(g);
      }
    });
    return Array.from(gradesSet).sort((a, b) => {
      const nA = parseInt(a);
      const nB = parseInt(b);
      if (!isNaN(nA) && !isNaN(nB)) return nA - nB;
      if (!isNaN(nA)) return -1;
      if (!isNaN(nB)) return 1;
      return a.localeCompare(b, 'vi');
    });
  }, [students]);

  const effectiveMonths = useMemo(() => {
    if (isMultiMonthMode) {
      return multiMonths.length > 0 ? multiMonths : [selectedMonth];
    }
    return [selectedMonth];
  }, [isMultiMonthMode, multiMonths, selectedMonth]);

  const primarySemester: 'HK1' | 'HK2' = selectedSemesters[0] || 'HK1';

  // Helper kiểm tra 1 học sinh đã đóng đủ và đã đến hạn ghi nhận nợ phí (đủ 1 tháng) hay chưa
  const getStudentModeStatus = (student: Student) => {
    const fees = parseFeeTags(student['ĐÓNG HỌC PHÍ']);
    const studyMetrics = getStudentStudyMetrics(student, today);
    const sessionTags = fees.filter(isSessionFeeTag);
    const paidSessionNums = new Set(sessionTags.map(getSessionNumber).filter(n => n > 0));

    if (paymentMode === 'monthly') {
      const startDateStr = String(student['NGÀY BẮT ĐẦU'] || '');
      const isPaid = effectiveMonths.every(m => checkFeesIncludeMonth(fees, m, selectedYear));
      const unpaidMonthsInSel = effectiveMonths.filter(m => !checkFeesIncludeMonth(fees, m, selectedYear));
      const overdueMonthsInSel = unpaidMonthsInSel.filter(m => isMonthDueForStudent(startDateStr, m, selectedYear, today));
      const isDue = isPaid ? true : overdueMonthsInSel.length > 0;

      let dueDateLabel = '';
      if (!isPaid && !isDue) {
        const dueDates = unpaidMonthsInSel
          .map(m => getStudentMonthDueDate(startDateStr, m, selectedYear))
          .filter((d): d is Date => d !== null)
          .sort((a, b) => a.getTime() - b.getTime());
        if (dueDates.length > 0) {
          const earliest = dueDates[0];
          const dd = String(earliest.getDate()).padStart(2, '0');
          const mm = String(earliest.getMonth() + 1).padStart(2, '0');
          const yyyy = earliest.getFullYear();
          dueDateLabel = `Hạn: ${dd}/${mm}/${yyyy}`;
        } else {
          dueDateLabel = 'Chưa bắt đầu';
        }
      }

      return { isPaid, isDue, dueDateLabel, fees, studyMetrics, sessionTags, paidSessionNums };
    }

    if (paymentMode === 'semester') {
      const isPaid = selectedSemesters.every(hk => checkFeesIncludeSemester(fees, hk));
      return { isPaid, isDue: true, dueDateLabel: '', fees, studyMetrics, sessionTags, paidSessionNums };
    }

    // paymentMode === 'session'
    if (sessionApplyMode === 'manual') {
      const targetNums = selectedSessionNums.length > 0 ? selectedSessionNums : [1];
      const isPaid = targetNums.every(n => paidSessionNums.has(n));
      return { isPaid, isDue: true, dueDateLabel: '', fees, studyMetrics, sessionTags, paidSessionNums };
    } else {
      // Theo số ngày HS đã học
      const studiedCount = studyMetrics.studiedCount;
      let missingCount = 0;
      for (let i = 1; i <= studiedCount; i++) {
        if (!paidSessionNums.has(i)) missingCount++;
      }
      const isPaid = studiedCount > 0 ? missingCount === 0 : sessionTags.length > 0;
      return { isPaid, isDue: true, dueDateLabel: '', fees, studyMetrics, sessionTags, paidSessionNums };
    }
  };

  // Danh sách học sinh trong phạm vi nhóm đang lọc (không tính filterStatus)
  const gradeFilteredBase = useMemo(() => {
    return students.filter(s => {
      const isDropped = String(s['KHỐI'] || '').trim() === 'Đã thôi học';
      if (!includeDroppedOut && isDropped) return false;
      if (filterGrade && String(s['KHỐI'] || '').trim() !== filterGrade) return false;
      return true;
    });
  }, [students, includeDroppedOut, filterGrade]);

  // Danh sách tháng/kỳ chưa đóng từ ngày bắt đầu đến hiện tại (không phụ thuộc tháng đang xem, tuân theo quy tắc đủ 1 tháng)
  const unpaidHistoryByStudent = useMemo(() => {
    const map = new Map<Student, string[]>();
    gradeFilteredBase.forEach(s => {
      const info = analyzeStudentTuition(s, today);
      const unpaid =
        info.primaryMode === 'monthly'
          ? info.missingMonths
          : info.primaryMode === 'semester'
          ? info.unpaidItems
          : [];
      map.set(s, unpaid);
    });
    return map;
  }, [gradeFilteredBase, today]);

  const debtCount = useMemo(() => {
    let count = 0;
    unpaidHistoryByStudent.forEach(items => {
      if (items.length > 0) count++;
    });
    return count;
  }, [unpaidHistoryByStudent]);

  // Lọc + sắp xếp danh sách học sinh hiển thị trong bảng
  const filteredStudents = useMemo(() => {
    const compareDefault = (a: Student, b: Student) => {
      const gradeA = String(a['KHỐI'] || '').trim();
      const gradeB = String(b['KHỐI'] || '').trim();
      const numA = parseInt(gradeA);
      const numB = parseInt(gradeB);

      if (!isNaN(numA) && !isNaN(numB)) {
        if (numA !== numB) return numA - numB;
      } else if (!isNaN(numA)) {
        return -1;
      } else if (!isNaN(numB)) {
        return 1;
      } else if (gradeA !== gradeB) {
        if (gradeA === 'Đã thôi học') return 1;
        if (gradeB === 'Đã thôi học') return -1;
        return gradeA.localeCompare(gradeB, 'vi');
      }

      const nameA = String(a['HỌ TÊN HS'] ?? '').trim();
      const nameB = String(b['HỌ TÊN HS'] ?? '').trim();
      const partsA = nameA.split(' ').filter(Boolean);
      const partsB = nameB.split(' ').filter(Boolean);
      const lastA = partsA[partsA.length - 1] || '';
      const lastB = partsB[partsB.length - 1] || '';

      const cmpLast = lastA.localeCompare(lastB, 'vi');
      if (cmpLast !== 0) return cmpLast;
      return nameA.localeCompare(nameB, 'vi');
    };

    const compareNames = (a: Student, b: Student) => {
      const nameA = String(a['HỌ TÊN HS'] ?? '').trim();
      const nameB = String(b['HỌ TÊN HS'] ?? '').trim();
      const partsA = nameA.split(' ').filter(Boolean);
      const partsB = nameB.split(' ').filter(Boolean);
      const lastA = partsA[partsA.length - 1] || '';
      const lastB = partsB[partsB.length - 1] || '';
      const cmpLast = lastA.localeCompare(lastB, 'vi');
      if (cmpLast !== 0) return cmpLast;
      return nameA.localeCompare(nameB, 'vi');
    };

    const compareNullableStr = (a: string, b: string, factor: number) => {
      if (!a && !b) return 0;
      if (!a) return 1;
      if (!b) return -1;
      return a.localeCompare(b, 'vi', { numeric: true }) * factor;
    };

    const filtered = gradeFilteredBase.filter(s => {
      if (filterStatus !== 'all') {
        if (filterStatus === 'debt') {
          if ((unpaidHistoryByStudent.get(s)?.length || 0) === 0) return false;
        } else {
          const { isPaid, isDue } = getStudentModeStatus(s);
          if (filterStatus === 'paid' && !isPaid) return false;
          if (filterStatus === 'unpaid' && (isPaid || !isDue)) return false;
        }
      }
      return matchStudentSearch(s, searchTerm);
    });

    if (sortConfig.key === 'default') {
      return [...filtered].sort(compareDefault);
    }

    const factor = sortConfig.dir === 'asc' ? 1 : -1;
    const statusCache = new Map<Student, ReturnType<typeof getStudentModeStatus>>();
    const getStatus = (s: Student) => {
      let cached = statusCache.get(s);
      if (!cached) {
        cached = getStudentModeStatus(s);
        statusCache.set(s, cached);
      }
      return cached;
    };

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (sortConfig.key) {
        case 'name':
          cmp = compareNames(a, b) * factor;
          break;
        case 'group': {
          const gradeA = String(a['KHỐI'] || '').trim();
          const gradeB = String(b['KHỐI'] || '').trim();
          const numA = parseInt(gradeA);
          const numB = parseInt(gradeB);
          if (!isNaN(numA) && !isNaN(numB)) cmp = (numA - numB) * factor;
          else if (!isNaN(numA)) cmp = -1 * factor;
          else if (!isNaN(numB)) cmp = 1 * factor;
          else if (gradeA !== gradeB) {
            if (gradeA === 'Đã thôi học') cmp = 1 * factor;
            else if (gradeB === 'Đã thôi học') cmp = -1 * factor;
            else cmp = gradeA.localeCompare(gradeB, 'vi') * factor;
          }
          break;
        }
        case 'className':
          cmp = compareNullableStr(String(a['TÊN LỚP'] || '').trim(), String(b['TÊN LỚP'] || '').trim(), factor);
          break;
        case 'phone':
          cmp = compareNullableStr(String(a['SỐ ĐIỆN THOẠI 1'] || '').trim(), String(b['SỐ ĐIỆN THOẠI 1'] || '').trim(), factor);
          break;
        case 'status': {
          const sA = getStatus(a);
          const sB = getStatus(b);
          const rank = (st: ReturnType<typeof getStudentModeStatus>) => {
            if (st.isPaid) return 2;
            if (st.isDue) return 0;
            return 1;
          };
          cmp = (rank(sA) - rank(sB)) * factor;
          if (cmp === 0 && paymentMode === 'session') {
            const missA = Math.max(0, sA.studyMetrics.studiedCount - sA.sessionTags.length);
            const missB = Math.max(0, sB.studyMetrics.studiedCount - sB.sessionTags.length);
            cmp = (missB - missA) * factor;
          }
          break;
        }
        case 'history':
          cmp = (getStatus(a).fees.length - getStatus(b).fees.length) * factor;
          break;
      }
      return cmp !== 0 ? cmp : compareNames(a, b);
    });
  }, [
    gradeFilteredBase,
    filterStatus,
    searchTerm,
    paymentMode,
    effectiveMonths,
    selectedYear,
    sessionApplyMode,
    selectedSessionNums,
    selectedSemesters,
    today,
    sortConfig,
    unpaidHistoryByStudent
  ]);

  // KPI tổng quan theo hình thức đang chọn (chỉ tính nợ phí với HS đã đến hạn >= 1 tháng)
  const modeStats = useMemo(() => {
    const total = gradeFilteredBase.length;
    let paidCount = 0;
    let unpaidCount = 0;
    let notDueCount = 0;
    gradeFilteredBase.forEach(s => {
      const { isPaid, isDue } = getStudentModeStatus(s);
      if (isPaid) paidCount++;
      else if (isDue) unpaidCount++;
      else notDueCount++;
    });
    const dueTotal = paidCount + unpaidCount;
    const percentage = dueTotal > 0 ? Math.round((paidCount / dueTotal) * 100) : 0;
    return { total, paidCount, unpaidCount, notDueCount, dueTotal, percentage };
  }, [
    gradeFilteredBase,
    paymentMode,
    effectiveMonths,
    selectedYear,
    sessionApplyMode,
    selectedSessionNums,
    selectedSemesters,
    today
  ]);

  // Thống kê nhanh từng tháng trong năm (mẫu số là số HS đã đóng + HS đã đến hạn nợ phí)
  const yearlyMonthlyStats = useMemo(() => {
    const stats: Record<number, { paid: number; total: number }> = {};
    for (let m = 1; m <= 12; m++) {
      let paid = 0;
      let unpaidDue = 0;
      gradeFilteredBase.forEach(s => {
        if (checkStudentPaidMonth(s, m, selectedYear)) {
          paid++;
        } else if (isMonthDueForStudent(String(s['NGÀY BẮT ĐẦU'] || ''), m, selectedYear, today)) {
          unpaidDue++;
        }
      });
      stats[m] = { paid, total: paid + unpaidDue };
    }
    return stats;
  }, [gradeFilteredBase, selectedYear, today]);

  // Thống kê nhanh theo học kỳ
  const semesterStats = useMemo(() => {
    const total = gradeFilteredBase.length;
    const hk1Paid = gradeFilteredBase.filter(s => checkFeesIncludeSemester(parseFeeTags(s['ĐÓNG HỌC PHÍ']), 'HK1')).length;
    const hk2Paid = gradeFilteredBase.filter(s => checkFeesIncludeSemester(parseFeeTags(s['ĐÓNG HỌC PHÍ']), 'HK2')).length;
    return {
      total,
      HK1: { paid: hk1Paid, percentage: total > 0 ? Math.round((hk1Paid / total) * 100) : 0 },
      HK2: { paid: hk2Paid, percentage: total > 0 ? Math.round((hk2Paid / total) * 100) : 0 }
    };
  }, [gradeFilteredBase]);

  // Thống kê tổng số buổi đã học & đã đóng
  const sessionSummaryStats = useMemo(() => {
    let totalStudied = 0;
    let totalPaidSessions = 0;
    let studentsUsingSession = 0;
    gradeFilteredBase.forEach(s => {
      const metrics = getStudentStudyMetrics(s, today);
      const sTags = parseFeeTags(s['ĐÓNG HỌC PHÍ']).filter(isSessionFeeTag);
      totalStudied += metrics.studiedCount;
      totalPaidSessions += sTags.length;
      if (sTags.length > 0) studentsUsingSession++;
    });
    return { totalStudied, totalPaidSessions, studentsUsingSession };
  }, [gradeFilteredBase, today]);

  // Xử lý chọn/bỏ chọn học sinh
  const toggleStudentSelection = (rowIndex: number) => {
    setSelectedRowIndexes(prev => {
      const next = new Set(prev);
      if (next.has(rowIndex)) next.delete(rowIndex);
      else next.add(rowIndex);
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    const allFilteredRowIndexes = filteredStudents
      .map(s => s.rowIndex)
      .filter((idx): idx is number => typeof idx === 'number');
    const allSelected = allFilteredRowIndexes.length > 0 && allFilteredRowIndexes.every(idx => selectedRowIndexes.has(idx));
    if (allSelected) {
      setSelectedRowIndexes(new Set());
    } else {
      setSelectedRowIndexes(new Set(allFilteredRowIndexes));
    }
  };

  const handleSelectAllUnpaid = () => {
    const unpaidRowIndexes = filteredStudents
      .filter(s => {
        const st = getStudentModeStatus(s);
        return !st.isPaid && st.isDue;
      })
      .map(s => s.rowIndex)
      .filter((idx): idx is number => typeof idx === 'number');

    if (unpaidRowIndexes.length === 0) {
      showToast('Không có học sinh nào đến hạn chưa đóng phí trong danh sách đang lọc!', 'info');
      return;
    }

    setSelectedRowIndexes(new Set(unpaidRowIndexes));
    showToast(`Đã chọn ${unpaidRowIndexes.length} học sinh đến hạn chưa đóng đủ học phí!`, 'info');
  };

  const handleClearSelection = () => {
    setSelectedRowIndexes(new Set());
  };

  // Mở modal xác nhận áp dụng hàng loạt cho cả 3 hình thức
  const triggerBatchAction = (action: 'mark_paid' | 'mark_unpaid') => {
    if (selectedRowIndexes.size === 0) {
      showToast('Vui lòng tích chọn ít nhất 1 học sinh để áp dụng!', 'error');
      return;
    }

    const selectedStudentsList = students.filter(s => s.rowIndex && selectedRowIndexes.has(s.rowIndex));
    const sampleNames = selectedStudentsList.slice(0, 5).map(s => s['HỌ TÊN HS']);

    if (paymentMode === 'monthly') {
      const targetMonths = effectiveMonths.map(m => ({ month: m, year: selectedYear }));
      setConfirmModal({
        isOpen: true,
        action,
        mode: 'monthly',
        description: targetMonths.map(m => `Tháng ${m.month}/${m.year}`).join(', '),
        targetMonths,
        studentCount: selectedStudentsList.length,
        sampleNames
      });
      return;
    }

    if (paymentMode === 'semester') {
      const targetSemesters = selectedSemesters.length > 0 ? selectedSemesters : (['HK1'] as ('HK1' | 'HK2')[]);
      setConfirmModal({
        isOpen: true,
        action,
        mode: 'semester',
        description: targetSemesters.map(hk => (hk === 'HK1' ? 'Học kỳ 1 (HK1)' : 'Học kỳ 2 (HK2)')).join(', '),
        targetSemesters,
        studentCount: selectedStudentsList.length,
        sampleNames
      });
      return;
    }

    // paymentMode === 'session'
    if (sessionApplyMode === 'studied') {
      setConfirmModal({
        isOpen: true,
        action,
        mode: 'session',
        targetSessionMode: 'studied',
        description:
          action === 'mark_paid'
            ? 'Đóng đủ số buổi đã học (B1 → B[số buổi đã học] riêng của từng học sinh)'
            : 'Xóa toàn bộ các thẻ buổi (B1, B2...) của các học sinh đã chọn',
        studentCount: selectedStudentsList.length,
        sampleNames
      });
    } else {
      const targetNums = [...selectedSessionNums].sort((a, b) => a - b);
      if (targetNums.length === 0) {
        showToast('Vui lòng chọn ít nhất 1 buổi (B1, B2...) để áp dụng!', 'error');
        return;
      }
      setConfirmModal({
        isOpen: true,
        action,
        mode: 'session',
        targetSessionMode: 'manual',
        targetSessionNums: targetNums,
        description: formatSessionTagsCompact(targetNums.map(n => `B${n}`)).join(', '),
        studentCount: selectedStudentsList.length,
        sampleNames
      });
    }
  };

  // Thực thi áp dụng đóng học phí hàng loạt
  const executeBatchUpdate = async () => {
    if (!confirmModal) return;
    const modalSnapshot = confirmModal;
    setConfirmModal(null);

    const targetStudents = students.filter(s => s.rowIndex && selectedRowIndexes.has(s.rowIndex));
    if (targetStudents.length === 0) return;

    setIsSaving(true);
    setSavingProgress({ current: 0, total: targetStudents.length });

    try {
      let updatedCount = 0;

      for (let i = 0; i < targetStudents.length; i++) {
        const student = targetStudents[i];
        const currentFees = parseFeeTags(student['ĐÓNG HỌC PHÍ']);
        const newFeesSet = new Set(currentFees);

        if (modalSnapshot.mode === 'monthly' && modalSnapshot.targetMonths) {
          modalSnapshot.targetMonths.forEach(({ month, year }) => {
            const tagWithYear = `T${month}/${year}`;
            const tagWithoutYear = `T${month}`;
            if (modalSnapshot.action === 'mark_paid') {
              newFeesSet.add(tagWithYear);
            } else {
              newFeesSet.delete(tagWithYear);
              newFeesSet.delete(tagWithoutYear);
            }
          });
        } else if (modalSnapshot.mode === 'semester' && modalSnapshot.targetSemesters) {
          modalSnapshot.targetSemesters.forEach(hk => {
            if (modalSnapshot.action === 'mark_paid') {
              newFeesSet.add(hk);
            } else {
              Array.from(newFeesSet).forEach(tag => {
                if (tag.toUpperCase() === hk || tag.toUpperCase().startsWith(`${hk}/`)) {
                  newFeesSet.delete(tag);
                }
              });
            }
          });
        } else if (modalSnapshot.mode === 'session') {
          if (modalSnapshot.targetSessionMode === 'studied') {
            if (modalSnapshot.action === 'mark_paid') {
              const { studiedCount } = getStudentStudyMetrics(student, today);
              for (let n = 1; n <= studiedCount; n++) {
                newFeesSet.add(`B${n}`);
              }
            } else {
              Array.from(newFeesSet).forEach(tag => {
                if (isSessionFeeTag(tag)) newFeesSet.delete(tag);
              });
            }
          } else if (modalSnapshot.targetSessionNums) {
            modalSnapshot.targetSessionNums.forEach(n => {
              const tag = `B${n}`;
              if (modalSnapshot.action === 'mark_paid') {
                newFeesSet.add(tag);
              } else {
                newFeesSet.delete(tag);
              }
            });
          }
        }

        const oldFeeString = sortFeeTags(currentFees).join(' ');
        const newFeeString = sortFeeTags(Array.from(newFeesSet)).join(' ');

        if (newFeeString !== oldFeeString) {
          const updatedStudentData: Partial<Student> = {
            ...student,
            'NGÀY BẮT ĐẦU': cleanDateStr(student['NGÀY BẮT ĐẦU']),
            'ĐÓNG HỌC PHÍ': newFeeString
          };

          await apiService.saveStudent('updateData', updatedStudentData, student.rowIndex);
          updatedCount++;

          if (i < targetStudents.length - 1) {
            await new Promise(r => setTimeout(r, 150));
          }
        }

        setSavingProgress({ current: i + 1, total: targetStudents.length });
      }

      await onRefresh();
      setSelectedRowIndexes(new Set());
      showToast(
        modalSnapshot.action === 'mark_paid'
          ? `✓ Đã cập nhật ĐÃ ĐÓNG học phí cho ${updatedCount} học sinh!`
          : `✓ Đã HỦY đánh dấu học phí cho ${updatedCount} học sinh!`,
        'success'
      );
    } catch (error: any) {
      console.error('Lỗi khi cập nhật học phí:', error);
      showToast('Lỗi khi lưu: ' + (error.message || 'Không thể kết nối máy chủ'), 'error');
    } finally {
      setIsSaving(false);
      setSavingProgress(null);
    }
  };

  // Thao tác nhanh 1 học sinh theo tháng
  const toggleSingleStudentMonth = async (student: Student, month: number, year: number) => {
    if (!student.rowIndex) return;
    const isCurrentlyPaid = checkStudentPaidMonth(student, month, year);
    const currentFees = parseFeeTags(student['ĐÓNG HỌC PHÍ']);
    const tagWithYear = `T${month}/${year}`;
    const tagWithoutYear = `T${month}`;

    const newFees = isCurrentlyPaid
      ? currentFees.filter(t => t !== tagWithYear && t !== tagWithoutYear)
      : [...currentFees, tagWithYear];

    await saveSingleStudentFeeString(
      student,
      sortFeeTags(newFees).join(' '),
      !isCurrentlyPaid
        ? `✓ Đã ghi nhận đóng phí Tháng ${month}/${year} cho em ${student['HỌ TÊN HS']}`
        : `✓ Đã hủy đóng phí Tháng ${month}/${year} của em ${student['HỌ TÊN HS']}`
    );
  };

  // Thao tác nhanh 1 học sinh theo Học kỳ (HK1 / HK2)
  const toggleSingleStudentSemester = async (student: Student, hk: 'HK1' | 'HK2') => {
    if (!student.rowIndex) return;
    const currentFees = parseFeeTags(student['ĐÓNG HỌC PHÍ']);
    const isCurrentlyPaid = checkFeesIncludeSemester(currentFees, hk);

    const newFees = isCurrentlyPaid
      ? currentFees.filter(t => t.toUpperCase() !== hk && !t.toUpperCase().startsWith(`${hk}/`))
      : [...currentFees, hk];

    await saveSingleStudentFeeString(
      student,
      sortFeeTags(newFees).join(' '),
      !isCurrentlyPaid
        ? `✓ Đã ghi nhận đóng phí ${hk} cho em ${student['HỌ TÊN HS']}`
        : `✓ Đã hủy đóng phí ${hk} của em ${student['HỌ TÊN HS']}`
    );
  };

  // Thao tác nhanh 1 học sinh theo buổi (Đóng đủ đến số buổi đã học hoặc đóng tiếp buổi kế tiếp)
  const quickPaySessionsForStudent = async (student: Student, targetCount: number) => {
    if (!student.rowIndex || targetCount <= 0) return;
    const currentFees = parseFeeTags(student['ĐÓNG HỌC PHÍ']);
    const feeSet = new Set(currentFees);
    for (let n = 1; n <= targetCount; n++) {
      feeSet.add(`B${n}`);
    }
    await saveSingleStudentFeeString(
      student,
      sortFeeTags(Array.from(feeSet)).join(' '),
      `✓ Đã cập nhật đóng đủ B1 → B${targetCount} cho em ${student['HỌ TÊN HS']}`
    );
  };

  const toggleSingleSessionTagForStudent = async (student: Student, sessionNum: number) => {
    if (!student.rowIndex || sessionNum <= 0) return;
    const currentFees = parseFeeTags(student['ĐÓNG HỌC PHÍ']);
    const tag = `B${sessionNum}`;
    const hasTag = currentFees.includes(tag);
    const newFees = hasTag ? currentFees.filter(t => t !== tag) : [...currentFees, tag];
    await saveSingleStudentFeeString(
      student,
      sortFeeTags(newFees).join(' '),
      !hasTag
        ? `✓ Đã ghi nhận đóng ${tag} cho em ${student['HỌ TÊN HS']}`
        : `✓ Đã hủy ${tag} của em ${student['HỌ TÊN HS']}`
    );
  };

  const saveSingleStudentFeeString = async (student: Student, newFeeString: string, successMsg: string) => {
    if (!student.rowIndex) return;
    setIsSaving(true);
    try {
      const updatedData: Partial<Student> = {
        ...student,
        'NGÀY BẮT ĐẦU': cleanDateStr(student['NGÀY BẮT ĐẦU']),
        'ĐÓNG HỌC PHÍ': newFeeString
      };
      await apiService.saveStudent('updateData', updatedData, student.rowIndex);
      await onRefresh();
      showToast(successMsg, 'success');
    } catch (error: any) {
      showToast('Lỗi cập nhật: ' + (error?.message || 'Không thể kết nối máy chủ'), 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // Mở modal xem & sửa chi tiết của 1 học sinh (khởi tạo bản nháp cục bộ)
  const openEditStudentModal = (student: Student) => {
    const fees = parseFeeTags(student['ĐÓNG HỌC PHÍ']);
    const { studiedCount } = getStudentStudyMetrics(student, today);
    const maxPaidSession = fees.filter(isSessionFeeTag).reduce((max, t) => Math.max(max, getSessionNumber(t)), 0);

    setEditingStudent(student);
    setEditingDraftFees(fees);
    setModalSessionLimit(Math.max(24, studiedCount + 4, maxPaidSession + 4));

    // Mở tab tương ứng với chế độ đang chọn (hoặc nhận diện dữ liệu hiện có của HS)
    if (paymentMode !== 'monthly') {
      setEditingModalTab(paymentMode);
    } else if (fees.some(isSessionFeeTag) && !fees.some(isMonthFeeTag)) {
      setEditingModalTab('session');
    } else if (fees.some(isSemesterFeeTag) && !fees.some(isMonthFeeTag)) {
      setEditingModalTab('semester');
    } else {
      setEditingModalTab('monthly');
    }
  };

  const closeEditStudentModal = () => {
    if (isSavingEditingModal) return;
    setEditingStudent(null);
    setEditingDraftFees([]);
  };

  const toggleDraftStudentMonth = (month: number, year: number) => {
    if (isSavingEditingModal) return;
    setEditingDraftFees(prev => {
      const isCurrentlyDraftPaid = checkFeesIncludeMonth(prev, month, year);
      const tagWithYear = `T${month}/${year}`;
      const tagWithoutYear = `T${month}`;
      if (isCurrentlyDraftPaid) {
        return prev.filter(t => t !== tagWithYear && t !== tagWithoutYear);
      }
      return sortFeeTags([...prev, tagWithYear]);
    });
  };

  const toggleDraftStudentSession = (sessionNum: number) => {
    if (isSavingEditingModal) return;
    const tag = `B${sessionNum}`;
    setEditingDraftFees(prev => {
      if (prev.includes(tag)) {
        return prev.filter(t => t !== tag);
      }
      return sortFeeTags([...prev, tag]);
    });
  };

  const setDraftSessionsUpTo = (count: number) => {
    if (isSavingEditingModal || count <= 0) return;
    setEditingDraftFees(prev => {
      const set = new Set<string>(prev);
      for (let i = 1; i <= count; i++) {
        set.add(`B${i}`);
      }
      return sortFeeTags(Array.from<string>(set));
    });
  };

  const clearDraftSessions = () => {
    if (isSavingEditingModal) return;
    setEditingDraftFees(prev => prev.filter(t => !isSessionFeeTag(t)));
  };

  const toggleDraftStudentSemester = (hk: 'HK1' | 'HK2') => {
    if (isSavingEditingModal) return;
    setEditingDraftFees(prev => {
      const hasHk = checkFeesIncludeSemester(prev, hk);
      if (hasHk) {
        return prev.filter(t => t.toUpperCase() !== hk && !t.toUpperCase().startsWith(`${hk}/`));
      }
      return sortFeeTags([...prev, hk]);
    });
  };

  // Lưu thay đổi của modal khi giáo viên bấm HOÀN TẤT
  const handleSaveEditingStudentModal = async () => {
    if (!editingStudent || isSavingEditingModal) return;

    const originalFees = sortFeeTags(parseFeeTags(editingStudent['ĐÓNG HỌC PHÍ'])).join(' ');
    const newFeeString = sortFeeTags(editingDraftFees).join(' ');

    if (newFeeString === originalFees) {
      setEditingStudent(null);
      setEditingDraftFees([]);
      return;
    }

    if (!editingStudent.rowIndex) {
      showToast('Không tìm thấy vị trí dòng dữ liệu của học sinh!', 'error');
      return;
    }

    setIsSavingEditingModal(true);
    try {
      const updatedData: Partial<Student> = {
        ...editingStudent,
        'NGÀY BẮT ĐẦU': cleanDateStr(editingStudent['NGÀY BẮT ĐẦU']),
        'ĐÓNG HỌC PHÍ': newFeeString
      };

      await apiService.saveStudent('updateData', updatedData, editingStudent.rowIndex);
      await onRefresh();
      showToast(`✓ Đã lưu cập nhật học phí cho em ${editingStudent['HỌ TÊN HS']}!`, 'success');
      setEditingStudent(null);
      setEditingDraftFees([]);
    } catch (error: any) {
      showToast('Lỗi khi lưu học phí: ' + (error?.message || 'Không thể kết nối máy chủ'), 'error');
    } finally {
      setIsSavingEditingModal(false);
    }
  };

  // Xuất danh sách học phí ra file Excel
  const exportToExcel = () => {
    const statusHeader =
      paymentMode === 'monthly'
        ? `Trạng thái T${selectedMonth}/${selectedYear}`
        : paymentMode === 'semester'
        ? `Trạng thái ${selectedSemesters.join(' & ')}`
        : 'Trạng thái đóng theo buổi';

    const rows = filteredStudents.map((s, idx) => {
      const { isPaid, isDue, dueDateLabel, studyMetrics, sessionTags } = getStudentModeStatus(s);
      const baseRow: Record<string, any> = {
        'STT': idx + 1,
        'Họ và tên': s['HỌ TÊN HS'],
        'Nhóm / Khối': s['KHỐI'] || '',
        'Lớp': s['TÊN LỚP'] || '',
        'Số điện thoại 1': s['SỐ ĐIỆN THOẠI 1'] || '',
        'Số điện thoại 2': s['SỐ ĐIỆN THOẠI 2'] || '',
        'Ngày bắt đầu': cleanDateStr(s['NGÀY BẮT ĐẦU']),
        'Số buổi đã học': studyMetrics.studiedCount,
        'Số buổi đã đóng': sessionTags.length,
        [statusHeader]: isPaid
          ? 'Đã đóng đủ'
          : isDue
          ? 'Chưa đóng đủ'
          : dueDateLabel
          ? `Chưa đến hạn (${dueDateLabel})`
          : 'Chưa đến hạn',
        'Tất cả học phí đã đóng': sortFeeTags(parseFeeTags(s['ĐÓNG HỌC PHÍ'])).join(' ')
      };
      return baseRow;
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    const sheetTitle =
      paymentMode === 'monthly'
        ? `HocPhi_T${selectedMonth}_${selectedYear}`
        : paymentMode === 'semester'
        ? `HocPhi_${selectedSemesters.join('_')}`
        : 'HocPhi_TheoBuoi';
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetTitle.slice(0, 31));

    const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
    const dataBlob = new Blob([excelBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8'
    });
    saveAs(dataBlob, `DanhSach_${sheetTitle}.xlsx`);
    showToast('Đã xuất file Excel học phí thành công!', 'success');
  };

  const getGradeBadge = (gradeStr: string) => {
    const g = String(gradeStr || '').trim();
    if (g === 'Đã thôi học') return 'bg-gray-100 text-gray-600 border-gray-200';
    if (g === 'Kèm riêng' || g === 'Nhóm kèm riêng') return 'bg-amber-100 text-amber-800 border-amber-200';
    return 'bg-blue-100 text-blue-800 border-blue-200';
  };

  const getFeeTagBadgeStyle = (tag: string, isHighlighted: boolean) => {
    if (isHighlighted) return 'bg-emerald-600 text-white border-emerald-700 shadow-xs';
    if (isSemesterFeeTag(tag)) return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    if (isSessionFeeTag(tag)) return 'bg-amber-50 text-amber-800 border-amber-200';
    return 'bg-slate-100 text-slate-700 border-slate-200';
  };

  return (
    <div className={`space-y-4 sm:space-y-5 ${selectedRowIndexes.size > 0 ? 'pb-24 lg:pb-6' : 'pb-6'}`}>
      {/* Toast thông báo nổi */}
      {toastMessage && (
        <div
          className={`fixed top-3 left-3 right-3 sm:left-auto sm:right-5 sm:top-5 sm:max-w-sm z-[150] px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 transition-all animate-slideDown border ${
            toastMessage.type === 'success'
              ? 'bg-emerald-600 text-white border-emerald-500'
              : toastMessage.type === 'error'
              ? 'bg-rose-600 text-white border-rose-500'
              : 'bg-blue-700 text-white border-blue-600'
          }`}
        >
          {toastMessage.type === 'success' && <CheckCircle2 className="w-5 h-5 flex-shrink-0" />}
          {toastMessage.type === 'error' && <AlertCircle className="w-5 h-5 flex-shrink-0" />}
          {toastMessage.type === 'info' && <Calendar className="w-5 h-5 flex-shrink-0" />}
          <span className="font-bold text-xs flex-1">{toastMessage.text}</span>
          <button
            onClick={() => setToastMessage(null)}
            className="p-1 text-white/80 hover:text-white cursor-pointer flex-shrink-0"
            aria-label="Đóng thông báo"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Loading overlay khi lưu hàng loạt */}
      {isSaving && (
        <div className="fixed inset-0 bg-white/70 backdrop-blur-xs z-[140] flex items-center justify-center p-4">
          <div className="bg-white p-6 sm:p-8 rounded-3xl shadow-2xl border border-blue-100 flex flex-col items-center max-w-sm w-full text-center">
            <div className="relative mb-4">
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full border-4 border-blue-200 border-t-blue-700 animate-spin"></div>
              <CreditCard className="w-5 h-5 sm:w-6 sm:h-6 text-blue-700 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
            </div>
            <h4 className="text-sm sm:text-base font-black text-blue-900 mb-1 uppercase tracking-tight">
              Đang cập nhật học phí...
            </h4>
            {savingProgress ? (
              <div className="w-full mt-2">
                <div className="w-full bg-gray-100 rounded-full h-2.5 overflow-hidden mb-2">
                  <div
                    className="bg-emerald-600 h-2.5 rounded-full transition-all duration-300"
                    style={{ width: `${Math.round((savingProgress.current / savingProgress.total) * 100)}%` }}
                  ></div>
                </div>
                <p className="text-xs text-blue-700 font-bold">
                  Đã hoàn thành: {savingProgress.current} / {savingProgress.total} học sinh (
                  {Math.round((savingProgress.current / savingProgress.total) * 100)}%)
                </p>
              </div>
            ) : (
              <p className="text-xs text-gray-500 font-medium">Vui lòng chờ trong giây lát</p>
            )}
          </div>
        </div>
      )}

      {/* Header chính & bộ điều khiển kỳ đóng phí */}
      <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 md:p-6 shadow-xl border border-blue-50">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3 sm:gap-4 pb-4 sm:pb-5 border-b border-gray-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 sm:w-11 sm:h-11 bg-emerald-100 text-emerald-700 rounded-2xl flex items-center justify-center shadow-xs shrink-0">
              <CreditCard className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div>
              <h2 className="text-lg sm:text-2xl font-black text-blue-950 uppercase tracking-tight leading-tight">
                Quản lý Học phí
              </h2>
              <p className="hidden sm:block text-xs font-semibold text-gray-500 mt-0.5">
                Hỗ trợ đóng theo tháng (T1..T12), theo buổi (B1, B2...) và theo học kỳ (HK1, HK2)
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto">
            <button
              onClick={() => onRefresh()}
              disabled={isSaving}
              className="flex items-center justify-center gap-1.5 px-2.5 sm:px-4 min-h-[42px] bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-xl text-[11px] sm:text-xs font-black transition-all border border-blue-100 shadow-xs active:scale-95 cursor-pointer disabled:opacity-60"
            >
              <RotateCw className="w-4 h-4 shrink-0" />
              <span className="sm:hidden">ĐỒNG BỘ</span>
              <span className="hidden sm:inline">ĐỒNG BỘ DỮ LIỆU</span>
            </button>
            <button
              type="button"
              onClick={() => setIsJpegModalOpen(true)}
              className="flex items-center justify-center gap-1.5 px-2.5 sm:px-4 min-h-[42px] bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-[11px] sm:text-xs font-black transition-all shadow-md active:scale-95 cursor-pointer"
            >
              <ImageIcon className="w-4 h-4 shrink-0" />
              <span className="truncate">
                XUẤT JPEG{selectedRowIndexes.size > 0 ? ` (${selectedRowIndexes.size})` : ''}
              </span>
            </button>
            <button
              onClick={exportToExcel}
              className="flex items-center justify-center gap-1.5 px-2.5 sm:px-4 min-h-[42px] bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-[11px] sm:text-xs font-black transition-all shadow-md active:scale-95 cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {paymentMode === 'monthly'
                  ? `EXCEL T${selectedMonth}`
                  : paymentMode === 'semester'
                  ? `EXCEL ${selectedSemesters.join('&')}`
                  : 'EXCEL'}
              </span>
              <span className="hidden sm:inline">
                {paymentMode === 'monthly'
                  ? ` (Tháng ${selectedMonth})`
                  : paymentMode === 'semester'
                  ? ''
                  : ' THEO BUỔI'}
              </span>
            </button>
          </div>
        </div>

        {/* Bộ chọn 3 cách thức đóng phí - gọn 1 hàng trên cả mobile */}
        <div className="mt-4">
          <div className="grid grid-cols-3 gap-1.5 bg-slate-100/90 p-1.5 rounded-2xl border border-slate-200/80">
            <button
              type="button"
              onClick={() => {
                setPaymentMode('monthly');
                setFilterStatus('all');
              }}
              className={`flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-2 min-h-[54px] sm:min-h-[44px] px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-black transition-all cursor-pointer ${
                paymentMode === 'monthly'
                  ? 'bg-emerald-600 text-white shadow-md'
                  : 'bg-white/70 hover:bg-white text-gray-700'
              }`}
            >
              <div className="flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="sm:hidden">Tháng</span>
                <span className="hidden sm:inline">Theo Tháng</span>
              </div>
              <span
                className={`text-[9px] sm:text-[10px] px-1.5 py-0.5 rounded-md font-bold leading-none ${
                  paymentMode === 'monthly' ? 'bg-emerald-800/70 text-white' : 'bg-slate-200 text-slate-600'
                }`}
              >
                T1..T12
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPaymentMode('session');
                setFilterStatus('all');
              }}
              className={`flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-2 min-h-[54px] sm:min-h-[44px] px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-black transition-all cursor-pointer ${
                paymentMode === 'session'
                  ? 'bg-amber-600 text-white shadow-md'
                  : 'bg-white/70 hover:bg-white text-gray-700'
              }`}
            >
              <div className="flex items-center gap-1">
                <Layers className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="sm:hidden">Buổi</span>
                <span className="hidden sm:inline">Theo Buổi</span>
              </div>
              <span
                className={`text-[9px] sm:text-[10px] px-1.5 py-0.5 rounded-md font-bold leading-none ${
                  paymentMode === 'session' ? 'bg-amber-800/70 text-white' : 'bg-slate-200 text-slate-600'
                }`}
              >
                B1, B2..
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPaymentMode('semester');
                setFilterStatus('all');
              }}
              className={`flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-2 min-h-[54px] sm:min-h-[44px] px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-black transition-all cursor-pointer ${
                paymentMode === 'semester'
                  ? 'bg-indigo-600 text-white shadow-md'
                  : 'bg-white/70 hover:bg-white text-gray-700'
              }`}
            >
              <div className="flex items-center gap-1">
                <BookOpen className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="sm:hidden">Học kỳ</span>
                <span className="hidden sm:inline">Theo Học kỳ</span>
              </div>
              <span
                className={`text-[9px] sm:text-[10px] px-1.5 py-0.5 rounded-md font-bold leading-none ${
                  paymentMode === 'semester' ? 'bg-indigo-800/70 text-white' : 'bg-slate-200 text-slate-600'
                }`}
              >
                HK1, 2
              </span>
            </button>
          </div>
        </div>

        {/* ============================================================ */}
        {/* KHU VỰC ĐIỀU KHIỂN THEO TỪNG CÁCH THỨC ĐÓNG PHÍ */}
        {/* ============================================================ */}
        {paymentMode === 'monthly' && (
          <div className="mt-4 space-y-3">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
              <div className="flex items-center justify-between sm:justify-start gap-2 bg-slate-100 p-1 rounded-2xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setSelectedYear(prev => prev - 1)}
                  className="w-10 h-9 flex items-center justify-center hover:bg-white rounded-xl text-slate-700 transition-all shadow-xs cursor-pointer"
                  title="Năm trước"
                  aria-label="Năm trước"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <span className="text-sm sm:text-base font-black text-blue-950 px-2 uppercase tracking-wider">
                  Năm {selectedYear}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedYear(prev => prev + 1)}
                  className="w-10 h-9 flex items-center justify-center hover:bg-white rounded-xl text-slate-700 transition-all shadow-xs cursor-pointer"
                  title="Năm sau"
                  aria-label="Năm sau"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-2 sm:flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedYear(today.getFullYear());
                    setSelectedMonth(today.getMonth() + 1);
                    setMultiMonths([today.getMonth() + 1]);
                  }}
                  className="min-h-[40px] text-[11px] font-black text-blue-700 bg-blue-50 hover:bg-blue-100 px-3 rounded-xl transition-all border border-blue-200 cursor-pointer flex items-center justify-center gap-1"
                >
                  <Calendar className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">Về T{today.getMonth() + 1}/{today.getFullYear()}</span>
                  <span className="hidden sm:inline">Tháng hiện tại (T{today.getMonth() + 1}/{today.getFullYear()})</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsMultiMonthMode(!isMultiMonthMode);
                    if (!isMultiMonthMode) {
                      setMultiMonths([selectedMonth]);
                    }
                  }}
                  className={`min-h-[40px] text-[11px] font-black px-3 rounded-xl transition-all border cursor-pointer flex items-center justify-center ${
                    isMultiMonthMode
                      ? 'bg-purple-600 text-white border-purple-700 shadow-md'
                      : 'bg-white text-purple-700 border-purple-200 hover:bg-purple-50'
                  }`}
                >
                  {isMultiMonthMode ? '✓ Đang chọn nhiều' : '✚ Chọn nhiều tháng'}
                </button>
              </div>
            </div>

            {/* Lưới 12 nút tháng */}
            <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-12 gap-1.5 sm:gap-2">
              {[...Array(12)].map((_, i) => {
                const month = i + 1;
                const isSelected = isMultiMonthMode ? multiMonths.includes(month) : selectedMonth === month;
                const isCurrentCalendarMonth = today.getMonth() + 1 === month && today.getFullYear() === selectedYear;
                const stat = yearlyMonthlyStats[month] || { paid: 0, total: 0 };
                const paidPercent = stat.total > 0 ? Math.round((stat.paid / stat.total) * 100) : 0;

                return (
                  <button
                    key={month}
                    type="button"
                    onClick={() => {
                      if (isMultiMonthMode) {
                        setMultiMonths(prev =>
                          prev.includes(month)
                            ? prev.length > 1
                              ? prev.filter(m => m !== month)
                              : prev
                            : [...prev, month].sort((a, b) => a - b)
                        );
                        setSelectedMonth(month);
                      } else {
                        setSelectedMonth(month);
                      }
                    }}
                    className={`relative p-2 sm:p-2.5 rounded-xl sm:rounded-2xl border-2 transition-all flex flex-col items-center justify-between min-h-[60px] sm:min-h-[68px] active:scale-95 cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-600 border-emerald-700 text-white shadow-md ring-2 ring-emerald-300'
                        : 'bg-white hover:bg-slate-50 border-gray-100 text-gray-700 hover:border-emerald-200'
                    }`}
                  >
                    {isCurrentCalendarMonth && (
                      <span
                        className={`absolute -top-1.5 -right-1 px-1.5 py-0.5 rounded-full text-[8px] font-black uppercase leading-none ${
                          isSelected ? 'bg-amber-400 text-blue-950' : 'bg-emerald-600 text-white'
                        }`}
                      >
                        Nay
                      </span>
                    )}
                    <div className="font-black text-xs sm:text-sm leading-tight">
                      <span className="sm:hidden">T{month}</span>
                      <span className="hidden sm:inline">Tháng {month}</span>
                    </div>
                    <div className={`text-[10px] font-bold mt-1 leading-none ${isSelected ? 'text-emerald-100' : 'text-gray-400'}`}>
                      {stat.paid}/{stat.total}
                      <span className="hidden xl:inline"> ({paidPercent}%)</span>
                    </div>
                    <div className="w-full bg-black/10 rounded-full h-1 mt-1.5 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${isSelected ? 'bg-white' : 'bg-emerald-500'}`}
                        style={{ width: `${paidPercent}%` }}
                      ></div>
                    </div>
                  </button>
                );
              })}
            </div>

            {isMultiMonthMode && (
              <div className="bg-purple-50 border border-purple-200 rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                <span className="font-bold text-purple-900">
                  Đang chọn: <strong>{multiMonths.map(m => `T${m}`).join(', ')}</strong> ({selectedYear})
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setMultiMonths([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])}
                    className="flex-1 sm:flex-none min-h-[36px] text-[11px] font-black text-purple-700 bg-white px-3 rounded-xl border border-purple-200 hover:bg-purple-100 cursor-pointer"
                  >
                    Cả 12 tháng
                  </button>
                  <button
                    type="button"
                    onClick={() => setMultiMonths([selectedMonth])}
                    className="flex-1 sm:flex-none min-h-[36px] text-[11px] font-black text-purple-700 bg-white px-3 rounded-xl border border-purple-200 hover:bg-purple-100 cursor-pointer"
                  >
                    Chỉ giữ T{selectedMonth}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {paymentMode === 'session' && (
          <div className="mt-4 space-y-3">
            <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-3 sm:p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-black text-amber-950 uppercase flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-amber-600 shrink-0" />
                  Đóng theo buổi (B1, B2, B3...)
                </h3>
                <p className="hidden sm:block text-[11px] font-semibold text-amber-800/90 mt-0.5">
                  Tự đối chiếu số ngày đã học (trừ ngày vắng) để tính số buổi cần đóng.
                </p>
              </div>

              <div className="grid grid-cols-2 md:flex items-center gap-1 bg-white p-1 rounded-xl border border-amber-200 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => setSessionApplyMode('studied')}
                  className={`min-h-[38px] px-3 rounded-lg text-[11px] font-black transition-all cursor-pointer flex items-center justify-center gap-1 ${
                    sessionApplyMode === 'studied'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-amber-800 hover:bg-amber-50'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">Buổi đã học</span>
                  <span className="hidden sm:inline">Theo số buổi đã học</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSessionApplyMode('manual')}
                  className={`min-h-[38px] px-3 rounded-lg text-[11px] font-black transition-all cursor-pointer flex items-center justify-center ${
                    sessionApplyMode === 'manual'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-amber-800 hover:bg-amber-50'
                  }`}
                >
                  <span className="sm:hidden">Chọn mốc B..</span>
                  <span className="hidden sm:inline">Chọn mốc B1, B2... cụ thể</span>
                </button>
              </div>
            </div>

            {sessionApplyMode === 'manual' && (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 sm:p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-700">
                    Đã chọn {selectedSessionNums.length} buổi:{' '}
                    <span className="text-amber-700">
                      {formatSessionTagsCompact(selectedSessionNums.map(n => `B${n}`)).join(', ') || 'Chưa chọn'}
                    </span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[5, 10, 12, 20].map(preset => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setSelectedSessionNums(Array.from({ length: preset }, (_, i) => i + 1))}
                        className="min-h-[34px] text-[10px] font-black px-2.5 rounded-lg bg-white border border-slate-200 hover:border-amber-300 text-slate-700 cursor-pointer"
                      >
                        B1→B{preset}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setSessionGridLimit(prev => prev + 12)}
                      className="min-h-[34px] text-[10px] font-black px-2.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 cursor-pointer"
                    >
                      + Thêm 12 buổi
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-5 sm:grid-cols-8 md:grid-cols-12 gap-1.5">
                  {Array.from({ length: sessionGridLimit }, (_, idx) => {
                    const num = idx + 1;
                    const active = selectedSessionNums.includes(num);
                    return (
                      <button
                        key={num}
                        type="button"
                        onClick={() =>
                          setSelectedSessionNums(prev =>
                            prev.includes(num)
                              ? prev.length > 1
                                ? prev.filter(x => x !== num)
                                : prev
                              : [...prev, num].sort((a, b) => a - b)
                          )
                        }
                        className={`min-h-[40px] rounded-xl text-xs font-black border-2 transition-all cursor-pointer active:scale-95 ${
                          active
                            ? 'bg-amber-600 border-amber-700 text-white shadow-xs'
                            : 'bg-white border-gray-100 text-gray-600 hover:border-amber-300'
                        }`}
                      >
                        B{num}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {paymentMode === 'semester' && (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-2 gap-2.5 sm:gap-4">
              {(['HK1', 'HK2'] as const).map(hk => {
                const isSelected = selectedSemesters.includes(hk);
                const stat = semesterStats[hk];
                const labelFull = hk === 'HK1' ? 'Học kỳ 1 (HK1)' : 'Học kỳ 2 (HK2)';
                const sub = hk === 'HK1' ? 'T8 – T1' : 'T2 – T7';
                const isCurrentSem = getCurrentSemesterKey(today.getMonth() + 1) === hk;

                return (
                  <button
                    key={hk}
                    type="button"
                    onClick={() => setSelectedSemesters([hk])}
                    className={`relative p-3.5 sm:p-5 rounded-2xl border-2 transition-all text-left cursor-pointer active:scale-[0.98] ${
                      isSelected
                        ? 'bg-indigo-600 border-indigo-700 text-white shadow-lg ring-2 ring-indigo-300'
                        : 'bg-white hover:bg-indigo-50/40 border-gray-200 text-gray-800 hover:border-indigo-300'
                    }`}
                  >
                    {isCurrentSem && (
                      <span
                        className={`absolute top-2.5 right-2.5 px-1.5 sm:px-2 py-0.5 rounded-full text-[8px] sm:text-[9px] font-black uppercase ${
                          isSelected ? 'bg-amber-400 text-indigo-950' : 'bg-indigo-100 text-indigo-700'
                        }`}
                      >
                        Hiện tại
                      </span>
                    )}
                    <div className="text-base sm:text-lg font-black">
                      <span className="sm:hidden">{hk}</span>
                      <span className="hidden sm:inline">{labelFull}</span>
                    </div>
                    <div className={`text-[10px] sm:text-xs font-semibold mt-0.5 ${isSelected ? 'text-indigo-100' : 'text-gray-400'}`}>
                      {sub}
                      <span className="hidden sm:inline"> • Mã lưu: {hk}</span>
                    </div>
                    <div className="mt-2.5 text-[11px] sm:text-xs font-bold">
                      <span className={isSelected ? 'text-indigo-100' : 'text-gray-500'}>
                        {stat.paid}/{semesterStats.total} em ({stat.percentage}%)
                      </span>
                    </div>
                    <div className="w-full bg-black/10 rounded-full h-1.5 mt-1.5 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${isSelected ? 'bg-white' : 'bg-indigo-600'}`}
                        style={{ width: `${stat.percentage}%` }}
                      ></div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() =>
                  setSelectedSemesters(prev => (prev.length === 2 ? [getCurrentSemesterKey(today.getMonth() + 1)] : ['HK1', 'HK2']))
                }
                className={`min-h-[38px] text-[11px] font-black px-3.5 rounded-xl border transition-all cursor-pointer ${
                  selectedSemesters.length === 2
                    ? 'bg-indigo-600 text-white border-indigo-700'
                    : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'
                }`}
              >
                {selectedSemesters.length === 2 ? '✓ Đang chọn cả HK1 & HK2' : '✚ Chọn cả HK1 & HK2'}
              </button>
            </div>
          </div>
        )}

        {/* 3 Thẻ KPI tổng quan - giữ 3 cột gọn ngay cả trên mobile */}
        <div className="grid grid-cols-3 gap-2 sm:gap-3 mt-4 sm:mt-5">
          <button
            type="button"
            onClick={() => setFilterStatus('all')}
            className={`text-left cursor-pointer p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border-2 transition-all active:scale-[0.98] ${
              filterStatus === 'all'
                ? 'bg-blue-50/80 border-blue-400 shadow-sm ring-1 ring-blue-200'
                : 'bg-slate-50 border-gray-100 hover:border-blue-200'
            }`}
          >
            <div className="flex justify-between items-center gap-1 mb-1">
              <span className="text-[10px] sm:text-xs font-black uppercase tracking-tight sm:tracking-wider text-blue-900 truncate">
                Tổng HS
              </span>
              <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-blue-600 shrink-0 hidden sm:block" />
            </div>
            <div className="text-xl sm:text-2xl lg:text-3xl font-black text-blue-950 leading-none">
              {modeStats.total}
              <span className="text-[10px] sm:text-xs font-bold text-gray-500 ml-1">em</span>
            </div>
            <p className="hidden sm:block text-[11px] text-blue-700 font-semibold mt-1.5 truncate">
              {paymentMode === 'session'
                ? `Đã học: ${sessionSummaryStats.totalStudied} • Đã đóng: ${sessionSummaryStats.totalPaidSessions} buổi`
                : 'Bấm để xem tất cả'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('paid')}
            className={`text-left cursor-pointer p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border-2 transition-all active:scale-[0.98] ${
              filterStatus === 'paid'
                ? 'bg-emerald-50/90 border-emerald-500 shadow-sm ring-1 ring-emerald-200'
                : 'bg-emerald-50/30 border-emerald-100 hover:border-emerald-300'
            }`}
          >
            <div className="flex justify-between items-center gap-1 mb-1">
              <span className="text-[10px] sm:text-xs font-black uppercase tracking-tight sm:tracking-wider text-emerald-900 truncate">
                <span className="sm:hidden">Đã đóng</span>
                <span className="hidden sm:inline">
                  {paymentMode === 'monthly'
                    ? `Đã đóng T${selectedMonth}`
                    : paymentMode === 'semester'
                    ? `Đã đóng ${selectedSemesters.join('&')}`
                    : 'Đủ buổi'}
                </span>
              </span>
              <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-600 shrink-0 hidden sm:block" />
            </div>
            <div className="flex items-baseline gap-1 sm:gap-1.5 leading-none">
              <span className="text-xl sm:text-2xl lg:text-3xl font-black text-emerald-800">{modeStats.paidCount}</span>
              <span className="text-[10px] sm:text-xs font-black text-emerald-600">{modeStats.percentage}%</span>
            </div>
            <div className="w-full bg-emerald-200/80 rounded-full h-1.5 mt-2 overflow-hidden">
              <div className="bg-emerald-600 h-1.5 rounded-full" style={{ width: `${modeStats.percentage}%` }}></div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('unpaid')}
            className={`text-left cursor-pointer p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border-2 transition-all active:scale-[0.98] ${
              filterStatus === 'unpaid'
                ? 'bg-rose-50/90 border-rose-500 shadow-sm ring-1 ring-rose-200'
                : 'bg-rose-50/30 border-rose-100 hover:border-rose-300'
            }`}
          >
            <div className="flex justify-between items-center gap-1 mb-1">
              <span className="text-[10px] sm:text-xs font-black uppercase tracking-tight sm:tracking-wider text-rose-900 truncate">
                <span className="sm:hidden">Chưa đóng</span>
                <span className="hidden sm:inline">
                  {paymentMode === 'monthly'
                    ? `Chưa đóng T${selectedMonth}`
                    : paymentMode === 'semester'
                    ? `Chưa đóng ${selectedSemesters.join('&')}`
                    : 'Còn thiếu buổi'}
                </span>
              </span>
              <XCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-rose-600 shrink-0 hidden sm:block" />
            </div>
            <div className="flex items-baseline gap-1 leading-none">
              <span className="text-xl sm:text-2xl lg:text-3xl font-black text-rose-700">{modeStats.unpaidCount}</span>
              <span className="text-[10px] sm:text-xs font-black text-rose-500">
                /{paymentMode === 'monthly' ? modeStats.dueTotal : modeStats.total}
              </span>
            </div>
            <p className="hidden sm:block text-[11px] text-rose-600 font-bold mt-1.5 truncate">
              {paymentMode === 'monthly' && modeStats.notDueCount > 0
                ? `${modeStats.notDueCount} em chưa đến hạn (chưa đủ 1 tháng)`
                : filterStatus === 'unpaid'
                ? '● Đang lọc chưa đóng'
                : 'Bấm để lọc nhanh'}
            </p>
          </button>
        </div>
      </div>

      {/* Thanh công cụ lọc và tác vụ hàng loạt */}
      <div className="bg-white rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 shadow-xl border border-blue-50 space-y-3">
        {/* Hàng tìm kiếm + lọc */}
        <div className="flex flex-col lg:flex-row gap-2.5 sm:gap-3 items-stretch lg:items-center justify-between">
          <div className="relative flex-1 lg:max-w-sm">
            <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Tìm tên, SĐT, lớp (không dấu)..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full min-h-[42px] pl-10 pr-9 bg-slate-50 border border-gray-200 rounded-xl sm:rounded-2xl text-xs font-semibold text-gray-800 placeholder-gray-400 focus:ring-2 focus:ring-blue-500 outline-none transition-all"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 cursor-pointer"
                aria-label="Xóa tìm kiếm"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5">
            <div className="flex items-center gap-2 bg-slate-50 px-3 min-h-[42px] rounded-xl sm:rounded-2xl border border-gray-200">
              <Filter className="w-4 h-4 text-blue-700 shrink-0" />
              <select
                value={filterGrade}
                onChange={e => setFilterGrade(e.target.value)}
                className="flex-1 bg-transparent text-xs font-black text-blue-900 uppercase tracking-wide outline-none cursor-pointer"
              >
                <option value="">Tất cả nhóm ({modeStats.total})</option>
                {activeGrades.map(g => (
                  <option key={g} value={g}>
                    {String(g).startsWith('Nhóm') ? g : `Nhóm ${g}`}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 bg-slate-100 p-1 rounded-xl sm:rounded-2xl border border-slate-200">
              <button
                type="button"
                onClick={() => setFilterStatus('all')}
                className={`min-h-[34px] px-2.5 sm:px-3 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                  filterStatus === 'all' ? 'bg-white text-blue-900 shadow-xs' : 'text-gray-500 hover:text-gray-900'
                }`}
              >
                Tất cả ({modeStats.total})
              </button>
              <button
                type="button"
                onClick={() => setFilterStatus('unpaid')}
                className={`min-h-[34px] px-2.5 sm:px-3 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                  filterStatus === 'unpaid' ? 'bg-rose-600 text-white shadow-xs' : 'text-rose-700 hover:bg-rose-50'
                }`}
              >
                Chưa đóng
              </button>
              <button
                type="button"
                onClick={() => setFilterStatus('debt')}
                className={`min-h-[34px] px-2.5 sm:px-3 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                  filterStatus === 'debt' ? 'bg-orange-500 text-white shadow-xs' : 'text-orange-700 hover:bg-orange-50'
                }`}
                title="Lọc học sinh còn nợ các tháng/kỳ trước (từ ngày bắt đầu đến hiện tại)"
              >
                Nợ phí ({debtCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterStatus('paid')}
                className={`min-h-[34px] px-2.5 sm:px-3 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                  filterStatus === 'paid' ? 'bg-emerald-600 text-white shadow-xs' : 'text-emerald-700 hover:bg-emerald-50'
                }`}
              >
                Đã đóng
              </button>
            </div>

            <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-gray-600 px-1 select-none min-h-[32px]">
              <input
                type="checkbox"
                checked={includeDroppedOut}
                onChange={e => setIncludeDroppedOut(e.target.checked)}
                className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500"
              />
              <span className="whitespace-nowrap">Gồm HS thôi học</span>
            </label>
          </div>
        </div>

        {/* Thanh tác vụ hàng loạt */}
        <div className="bg-slate-50/80 border border-slate-200/70 p-3 sm:p-3.5 rounded-2xl flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSelectAllFiltered}
              className="flex items-center gap-1.5 px-3 min-h-[38px] bg-white hover:bg-gray-100 text-gray-700 border border-gray-200 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
            >
              {filteredStudents.length > 0 && filteredStudents.every(s => s.rowIndex && selectedRowIndexes.has(s.rowIndex)) ? (
                <>
                  <CheckSquare className="w-4 h-4 text-blue-600" />
                  <span>Bỏ chọn tất cả</span>
                </>
              ) : (
                <>
                  <Square className="w-4 h-4 text-gray-400" />
                  <span>Chọn tất cả ({filteredStudents.length})</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleSelectAllUnpaid}
              className="px-3 min-h-[38px] bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-xl text-xs font-black transition-all shadow-xs flex items-center gap-1 cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5 shrink-0" />
              <span>Chọn HS chưa đóng</span>
            </button>

            {selectedRowIndexes.size > 0 && (
              <button
                type="button"
                onClick={handleClearSelection}
                className="min-h-[38px] px-2 text-xs font-bold text-gray-500 hover:text-gray-800 underline cursor-pointer"
              >
                Bỏ chọn
              </button>
            )}

            <div className="text-xs font-black text-blue-900 bg-blue-100/70 px-3 py-1.5 rounded-xl ml-auto lg:ml-0">
              Chọn: <span className="text-blue-700">{selectedRowIndexes.size}</span>/{filteredStudents.length}
            </div>
          </div>

          <div className="flex items-center gap-2 w-full lg:w-auto">
            <button
              type="button"
              disabled={selectedRowIndexes.size === 0 || isSaving}
              onClick={() => triggerBatchAction('mark_paid')}
              className={`flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-4 min-h-[42px] rounded-xl text-xs font-black transition-all shadow-sm active:scale-95 ${
                selectedRowIndexes.size > 0 && !isSaving
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                  : 'bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {paymentMode === 'monthly'
                  ? `ĐÃ ĐÓNG ${effectiveMonths.map(m => `T${m}`).join(',')} (${selectedRowIndexes.size})`
                  : paymentMode === 'semester'
                  ? `ĐÃ ĐÓNG ${selectedSemesters.join(',')} (${selectedRowIndexes.size})`
                  : sessionApplyMode === 'studied'
                  ? `Đóng đủ đã học (${selectedRowIndexes.size})`
                  : `ĐÃ ĐÓNG ${formatSessionTagsCompact(selectedSessionNums.map(n => `B${n}`)).join(',')} (${selectedRowIndexes.size})`}
              </span>
            </button>

            <button
              type="button"
              disabled={selectedRowIndexes.size === 0 || isSaving}
              onClick={() => triggerBatchAction('mark_unpaid')}
              className={`shrink-0 flex items-center justify-center gap-1.5 px-3.5 min-h-[42px] rounded-xl text-xs font-black transition-all border shadow-xs active:scale-95 ${
                selectedRowIndexes.size > 0 && !isSaving
                  ? 'bg-white hover:bg-rose-50 text-rose-700 border-rose-300 cursor-pointer'
                  : 'bg-gray-50 text-gray-400 border-gray-200 cursor-not-allowed'
              }`}
              title="Hủy đánh dấu đã đóng cho các em được chọn"
            >
              <XCircle className="w-4 h-4 shrink-0" />
              <span>Hủy đóng</span>
            </button>
          </div>
        </div>
      </div>

      {/* Danh sách học sinh - Thẻ (Mobile & Tablet) + Bảng gọn (Desktop) */}
      <div className="bg-white rounded-2xl sm:rounded-3xl shadow-xl border border-blue-50 overflow-hidden">
        {/* MOBILE & TABLET SORT BAR */}
        <div className="lg:hidden px-3 pt-3 pb-0.5 bg-slate-50/60 flex items-center gap-2">
          <div className="flex-1 flex items-center gap-2 bg-white border border-gray-200 rounded-xl px-3 min-h-[38px]">
            <ArrowUpDown className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <select
              value={sortConfig.key}
              onChange={(e) => {
                const val = e.target.value as TuitionSortKey;
                if (val === 'default') setSortConfig({ key: 'default', dir: 'asc' });
                else setSortConfig({ key: val, dir: val === 'history' ? 'desc' : 'asc' });
              }}
              className="flex-1 bg-transparent text-xs font-bold text-gray-700 outline-none cursor-pointer"
            >
              <option value="default">Sắp xếp: Mặc định (Nhóm, Tên)</option>
              <option value="name">Họ tên học sinh (theo Tên)</option>
              <option value="group">Nhóm / Khối</option>
              <option value="className">Lớp</option>
              <option value="phone">Số điện thoại</option>
              <option value="status">Trạng thái đóng phí</option>
              <option value="history">Số kỳ đã đóng</option>
            </select>
          </div>
          {sortConfig.key !== 'default' && (
            <button
              type="button"
              onClick={() => setSortConfig(prev => ({ ...prev, dir: prev.dir === 'asc' ? 'desc' : 'asc' }))}
              className="min-h-[38px] px-3 bg-blue-50 text-blue-700 border border-blue-200 rounded-xl text-xs font-black flex items-center gap-1 cursor-pointer shrink-0"
            >
              {sortConfig.dir === 'asc' ? <ArrowUp className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />}
              <span>{sortConfig.dir === 'asc' ? 'Tăng' : 'Giảm'}</span>
            </button>
          )}
        </div>

        {/* MOBILE & TABLET CARD VIEW */}
        <div className="lg:hidden p-3 sm:p-4 bg-slate-50/60">
          {filteredStudents.length === 0 ? (
            <div className="py-12 text-center text-gray-400">
              <CreditCard className="w-10 h-10 mx-auto mb-2 text-gray-300" />
              <p className="font-black text-sm text-gray-600 uppercase">Không tìm thấy học sinh nào</p>
              <p className="text-xs text-gray-400 mt-1">Thử đổi bộ lọc hoặc từ khoá tìm kiếm</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
              {filteredStudents.map((student, idx) => {
                const isSelected = student.rowIndex ? selectedRowIndexes.has(student.rowIndex) : false;
                const { isPaid, isDue, dueDateLabel, fees, studyMetrics, sessionTags, paidSessionNums } = getStudentModeStatus(student);
                const sortedFees = sortFeeTags(fees);
                const nonSessionFees = sortedFees.filter(t => !isSessionFeeTag(t));
                const compactSessionBadges = formatSessionTagsCompact(sessionTags);
                const unpaidHistoryTags = unpaidHistoryByStudent.get(student) || [];
                const isDropped = String(student['KHỐI'] || '').trim() === 'Đã thôi học';

                const studiedCount = studyMetrics.studiedCount;
                const missingSessionsForStudied: number[] = [];
                for (let n = 1; n <= studiedCount; n++) {
                  if (!paidSessionNums.has(n)) missingSessionsForStudied.push(n);
                }
                const nextSessionNum = (() => {
                  const maxPaid = sessionTags.reduce((m, t) => Math.max(m, getSessionNumber(t)), 0);
                  return missingSessionsForStudied.length > 0 ? missingSessionsForStudied[0] : maxPaid + 1;
                })();

                return (
                  <div
                    key={student.rowIndex || idx}
                    className={`bg-white rounded-2xl border p-3.5 flex flex-col gap-2.5 transition-all shadow-xs ${
                      isSelected ? 'border-blue-400 ring-2 ring-blue-200 bg-blue-50/30' : 'border-gray-200/80'
                    }`}
                  >
                    {/* Đầu thẻ: Checkbox + Tên + Trạng thái */}
                    <div className="flex items-start gap-2.5">
                      <label className="flex items-center justify-center w-8 h-8 -ml-1 -mt-0.5 rounded-lg hover:bg-slate-100 cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => student.rowIndex && toggleStudentSelection(student.rowIndex)}
                          className="w-5 h-5 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
                        />
                      </label>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-black text-gray-900 text-[15px] leading-snug truncate">
                              {idx + 1}. {student['HỌ TÊN HS']}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                              <span
                                className={`px-2 py-0.5 rounded-lg text-[10px] font-black border uppercase leading-none ${getGradeBadge(
                                  student['KHỐI']
                                )}`}
                              >
                                {String(student['KHỐI']).startsWith('Nhóm') ? student['KHỐI'] : `Nhóm ${student['KHỐI']}`}
                              </span>
                              {student['TÊN LỚP'] && (
                                <span className="text-[11px] font-bold text-gray-600">Lớp {student['TÊN LỚP']}</span>
                              )}
                              {isDropped && (
                                <span className="text-[9px] bg-gray-200 text-gray-600 px-1.5 py-0.5 rounded font-bold uppercase">
                                  Thôi học
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Trạng thái */}
                          {paymentMode === 'session' ? (
                            <span
                              className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border font-black text-[11px] ${
                                isPaid
                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                  : 'bg-rose-100 text-rose-800 border-rose-200'
                              }`}
                            >
                              {isPaid ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                              {sessionTags.length}/{studiedCount}b
                            </span>
                          ) : isPaid ? (
                            <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border font-black text-[11px] bg-emerald-100 text-emerald-800 border-emerald-200">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              ĐÃ ĐÓNG
                            </span>
                          ) : isDue ? (
                            <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border font-black text-[11px] bg-rose-100 text-rose-800 border-rose-200">
                              <XCircle className="w-3.5 h-3.5" />
                              CHƯA ĐÓNG
                            </span>
                          ) : (
                            <div className="shrink-0 flex flex-col items-end gap-0.5">
                              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-xl border font-black text-[10px] bg-slate-100 text-slate-600 border-slate-200 whitespace-nowrap">
                                <Calendar className="w-3 h-3" />
                                CHƯA ĐẾN HẠN
                              </span>
                              {dueDateLabel && (
                                <span className="text-[9px] font-bold text-slate-400">{dueDateLabel}</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Thông tin phụ: Bắt đầu + SĐT + Thiếu buổi */}
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-gray-500 pl-0.5">
                      <span>Bắt đầu: {cleanDateStr(student['NGÀY BẮT ĐẦU']) || 'Chưa có'}</span>
                      {student['SỐ ĐIỆN THOẠI 1'] && (
                        <a
                          href={`tel:${student['SỐ ĐIỆN THOẠI 1']}`}
                          className="font-mono font-bold text-blue-700 flex items-center gap-1"
                        >
                          <Phone className="w-3 h-3" />
                          {student['SỐ ĐIỆN THOẠI 1']}
                        </a>
                      )}
                    </div>

                    {paymentMode === 'session' && missingSessionsForStudied.length > 0 && (
                      <div className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-100 rounded-xl px-2.5 py-1.5">
                        Thiếu {missingSessionsForStudied.length} buổi:{' '}
                        {formatSessionTagsCompact(missingSessionsForStudied.map(n => `B${n}`)).join(', ')}
                      </div>
                    )}

                    {/* Lịch sử đóng / nợ (từ ngày bắt đầu đến hiện tại) */}
                    <div className="flex flex-wrap gap-1 min-h-[20px]">
                      {sortedFees.length > 0 || unpaidHistoryTags.length > 0 ? (
                        <>
                          {nonSessionFees.map(tag => {
                            const isCurrentSelected =
                              (paymentMode === 'monthly' &&
                                (tag === `T${selectedMonth}/${selectedYear}` ||
                                  (selectedYear === today.getFullYear() && tag === `T${selectedMonth}`))) ||
                              (paymentMode === 'semester' && selectedSemesters.some(hk => tag.toUpperCase() === hk));
                            return (
                              <span
                                key={tag}
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border ${getFeeTagBadgeStyle(
                                  tag,
                                  isCurrentSelected
                                )}`}
                              >
                                {tag}
                              </span>
                            );
                          })}
                          {compactSessionBadges.map((rangeLabel, rIdx) => (
                            <span
                              key={`sess-m-${rIdx}`}
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border ${
                                paymentMode === 'session'
                                  ? 'bg-amber-500 text-white border-amber-600'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {rangeLabel}
                            </span>
                          ))}
                          {unpaidHistoryTags.map(m => (
                            <span
                              key={`debt-m-${m}`}
                              title="Chưa đóng (tính từ ngày bắt đầu đến hiện tại)"
                              className="text-[10px] font-black px-2 py-0.5 rounded-lg border bg-rose-50 text-rose-700 border-rose-200"
                            >
                              Nợ {m}
                            </span>
                          ))}
                        </>
                      ) : (
                        <span className="text-gray-300 italic text-[11px]">Chưa có dữ liệu</span>
                      )}
                    </div>

                    {/* Nút thao tác nhanh - to rõ dễ bấm */}
                    <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-gray-100 mt-auto">
                      {paymentMode === 'monthly' && (
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => toggleSingleStudentMonth(student, selectedMonth, selectedYear)}
                          className={`min-h-[42px] px-3 rounded-xl text-xs font-black transition-all border shadow-xs active:scale-95 cursor-pointer flex items-center justify-center gap-1 ${
                            isPaid
                              ? 'bg-white hover:bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                          }`}
                        >
                          {isPaid ? `Hủy T${selectedMonth}` : `+ Đóng T${selectedMonth}`}
                        </button>
                      )}

                      {paymentMode === 'semester' && (
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => toggleSingleStudentSemester(student, primarySemester)}
                          className={`min-h-[42px] px-3 rounded-xl text-xs font-black transition-all border shadow-xs active:scale-95 cursor-pointer flex items-center justify-center gap-1 ${
                            checkFeesIncludeSemester(fees, primarySemester)
                              ? 'bg-white hover:bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600'
                          }`}
                        >
                          {checkFeesIncludeSemester(fees, primarySemester)
                            ? `Hủy ${primarySemester}`
                            : `+ Đóng ${primarySemester}`}
                        </button>
                      )}

                      {paymentMode === 'session' && (
                        missingSessionsForStudied.length > 0 ? (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => quickPaySessionsForStudent(student, studiedCount)}
                            className="min-h-[42px] px-3 rounded-xl text-xs font-black transition-all border shadow-xs active:scale-95 cursor-pointer bg-amber-600 hover:bg-amber-700 text-white border-amber-600 flex items-center justify-center gap-1"
                          >
                            <Zap className="w-3.5 h-3.5 shrink-0" />
                            <span>Đủ {studiedCount} buổi</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => toggleSingleSessionTagForStudent(student, nextSessionNum)}
                            className="min-h-[42px] px-3 rounded-xl text-xs font-black transition-all border shadow-xs active:scale-95 cursor-pointer bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 flex items-center justify-center gap-1"
                          >
                            + Đóng B{nextSessionNum}
                          </button>
                        )
                      )}

                      <button
                        type="button"
                        onClick={() => openEditStudentModal(student)}
                        className="min-h-[42px] px-3 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                      >
                        <Calendar className="w-4 h-4 shrink-0" />
                        <span>Chi tiết</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* DESKTOP TABLE VIEW */}
        <div className="hidden lg:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100/80 text-blue-900 text-[11px] font-black uppercase tracking-wider border-b border-gray-200 select-none">
                <th className="py-3.5 px-3 text-center w-11">
                  <input
                    type="checkbox"
                    checked={filteredStudents.length > 0 && filteredStudents.every(s => s.rowIndex && selectedRowIndexes.has(s.rowIndex))}
                    onChange={handleSelectAllFiltered}
                    className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
                  />
                </th>
                <th className="py-3.5 px-2.5 text-center w-11">STT</th>
                {([
                  { key: 'name', label: 'Họ tên học sinh', align: 'left', cls: 'py-3.5 px-3.5' },
                  { key: 'group', label: 'Nhóm / Khối', align: 'left', cls: 'py-3.5 px-3' },
                  { key: 'className', label: 'Lớp', align: 'left', cls: 'py-3.5 px-2.5' },
                  { key: 'phone', label: 'Số điện thoại', align: 'left', cls: 'py-3.5 px-3' },
                  {
                    key: 'status',
                    label:
                      paymentMode === 'monthly'
                        ? `Trạng thái ${effectiveMonths.map(m => `T${m}`).join(', ')}/${selectedYear}`
                        : paymentMode === 'semester'
                        ? `Trạng thái ${selectedSemesters.join(' & ')}`
                        : 'Đã học / Đóng buổi',
                    align: 'center',
                    cls: 'py-3.5 px-3'
                  },
                  { key: 'history', label: 'Lịch sử đóng / nợ', align: 'left', cls: 'py-3.5 px-3.5' }
                ] as const).map(col => {
                  const isActive = sortConfig.key === col.key;
                  const justify = col.align === 'center' ? 'justify-center' : 'justify-start';
                  return (
                    <th
                      key={col.key}
                      onClick={() => handleSort(col.key)}
                      title={`Bấm để sắp xếp theo ${col.label}`}
                      className={`${col.cls} cursor-pointer group/th transition-colors whitespace-nowrap hover:bg-blue-100/70 hover:text-blue-700 ${
                        isActive ? 'bg-blue-100/80 text-blue-700' : ''
                      }`}
                    >
                      <div className={`flex items-center gap-1 ${justify}`}>
                        <span>{col.label}</span>
                        {isActive ? (
                          sortConfig.dir === 'asc' ? (
                            <ArrowUp className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          ) : (
                            <ArrowDown className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          )
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-35 group-hover/th:opacity-80 shrink-0" />
                        )}
                      </div>
                    </th>
                  );
                })}
                <th className="py-3.5 px-3.5 text-center whitespace-nowrap">Thao tác nhanh</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 text-xs">
              {filteredStudents.map((student, idx) => {
                const isSelected = student.rowIndex ? selectedRowIndexes.has(student.rowIndex) : false;
                const { isPaid, isDue, dueDateLabel, fees, studyMetrics, sessionTags, paidSessionNums } = getStudentModeStatus(student);
                const sortedFees = sortFeeTags(fees);
                const nonSessionFees = sortedFees.filter(t => !isSessionFeeTag(t));
                const compactSessionBadges = formatSessionTagsCompact(sessionTags);
                const unpaidHistoryTags = unpaidHistoryByStudent.get(student) || [];
                const isDropped = String(student['KHỐI'] || '').trim() === 'Đã thôi học';

                const studiedCount = studyMetrics.studiedCount;
                const missingSessionsForStudied: number[] = [];
                for (let n = 1; n <= studiedCount; n++) {
                  if (!paidSessionNums.has(n)) missingSessionsForStudied.push(n);
                }
                const nextSessionNum = (() => {
                  const maxPaid = sessionTags.reduce((m, t) => Math.max(m, getSessionNumber(t)), 0);
                  return missingSessionsForStudied.length > 0 ? missingSessionsForStudied[0] : maxPaid + 1;
                })();

                return (
                  <tr
                    key={student.rowIndex || idx}
                    className={`transition-colors hover:bg-blue-50/40 ${
                      isSelected ? 'bg-blue-50/70' : idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/30'
                    }`}
                  >
                    <td className="py-3 px-3 text-center">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => student.rowIndex && toggleStudentSelection(student.rowIndex)}
                        className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
                      />
                    </td>
                    <td className="py-3 px-2.5 text-center font-bold text-gray-400">{idx + 1}</td>
                    <td className="py-3 px-3.5">
                      <div className="font-black text-gray-900 text-sm flex items-center gap-2">
                        {student['HỌ TÊN HS']}
                        {isDropped && (
                          <span className="text-[9px] bg-gray-200 text-gray-600 px-1.5 py-0.5 rounded font-bold uppercase">
                            Đã thôi học
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-gray-400 font-medium mt-0.5">
                        Bắt đầu: {cleanDateStr(student['NGÀY BẮT ĐẦU']) || 'Chưa có'}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`px-2.5 py-1 rounded-xl text-[11px] font-black border uppercase tracking-wider inline-block whitespace-nowrap ${getGradeBadge(
                          student['KHỐI']
                        )}`}
                      >
                        {String(student['KHỐI']).startsWith('Nhóm') ? student['KHỐI'] : `Nhóm ${student['KHỐI']}`}
                      </span>
                    </td>
                    <td className="py-3 px-2.5 font-bold text-gray-700 whitespace-nowrap">{student['TÊN LỚP'] || '-'}</td>
                    <td className="py-3 px-3 font-mono font-medium text-gray-600 whitespace-nowrap">
                      {student['SỐ ĐIỆN THOẠI 1'] ? (
                        <a href={`tel:${student['SỐ ĐIỆN THOẠI 1']}`} className="hover:text-blue-600 flex items-center gap-1">
                          <Phone className="w-3 h-3 text-gray-400" />
                          {student['SỐ ĐIỆN THOẠI 1']}
                        </a>
                      ) : (
                        <span className="text-gray-300">-</span>
                      )}
                    </td>

                    <td className="py-3 px-3 text-center">
                      {paymentMode === 'session' ? (
                        <div className="flex flex-col items-center gap-1">
                          <span
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border font-black text-xs shadow-xs whitespace-nowrap ${
                              isPaid
                                ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                : 'bg-rose-100 text-rose-800 border-rose-200'
                            }`}
                          >
                            {isPaid ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                            <span>
                              {sessionTags.length}/{studiedCount} buổi
                            </span>
                          </span>
                          {missingSessionsForStudied.length > 0 && (
                            <span className="text-[10px] font-bold text-rose-600">
                              Thiếu {missingSessionsForStudied.length} buổi (
                              {formatSessionTagsCompact(missingSessionsForStudied.map(n => `B${n}`)).join(', ')})
                            </span>
                          )}
                        </div>
                      ) : isPaid ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-100 text-emerald-800 border border-emerald-200 font-black text-xs shadow-xs whitespace-nowrap">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          ĐÃ ĐÓNG
                        </span>
                      ) : isDue ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-rose-100 text-rose-800 border border-rose-200 font-black text-xs shadow-xs whitespace-nowrap">
                          <XCircle className="w-3.5 h-3.5" />
                          CHƯA ĐÓNG
                        </span>
                      ) : (
                        <div className="flex flex-col items-center gap-0.5">
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 font-black text-[11px] whitespace-nowrap">
                            <Calendar className="w-3.5 h-3.5" />
                            CHƯA ĐẾN HẠN
                          </span>
                          {dueDateLabel && (
                            <span className="text-[10px] font-bold text-slate-400">{dueDateLabel}</span>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3.5 max-w-xs">
                      {sortedFees.length > 0 || unpaidHistoryTags.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {nonSessionFees.map(tag => {
                            const isCurrentSelected =
                              (paymentMode === 'monthly' &&
                                (tag === `T${selectedMonth}/${selectedYear}` ||
                                  (selectedYear === today.getFullYear() && tag === `T${selectedMonth}`))) ||
                              (paymentMode === 'semester' && selectedSemesters.some(hk => tag.toUpperCase() === hk));
                            return (
                              <span
                                key={tag}
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border ${getFeeTagBadgeStyle(
                                  tag,
                                  isCurrentSelected
                                )}`}
                              >
                                {tag}
                              </span>
                            );
                          })}
                          {compactSessionBadges.map((rangeLabel, rIdx) => (
                            <span
                              key={`sess-${rIdx}`}
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border ${
                                paymentMode === 'session'
                                  ? 'bg-amber-500 text-white border-amber-600 shadow-xs'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                              title={sessionTags.join(' ')}
                            >
                              {rangeLabel}
                            </span>
                          ))}
                          {unpaidHistoryTags.map(m => (
                            <span
                              key={`debt-${m}`}
                              title="Chưa đóng (tính từ ngày bắt đầu đến hiện tại)"
                              className="text-[10px] font-black px-2 py-0.5 rounded-lg border bg-rose-50 text-rose-700 border-rose-200"
                            >
                              Nợ {m}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-gray-300 italic text-[11px]">Chưa có dữ liệu</span>
                      )}
                    </td>

                    <td className="py-3 px-3.5 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        {paymentMode === 'monthly' && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => toggleSingleStudentMonth(student, selectedMonth, selectedYear)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all border shadow-xs active:scale-95 cursor-pointer whitespace-nowrap ${
                              isPaid
                                ? 'bg-white hover:bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                            }`}
                            title={`Click để chuyển trạng thái đóng phí Tháng ${selectedMonth}/${selectedYear}`}
                          >
                            {isPaid ? 'Hủy T' + selectedMonth : '+ Đóng T' + selectedMonth}
                          </button>
                        )}

                        {paymentMode === 'semester' && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => toggleSingleStudentSemester(student, primarySemester)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all border shadow-xs active:scale-95 cursor-pointer whitespace-nowrap ${
                              checkFeesIncludeSemester(fees, primarySemester)
                                ? 'bg-white hover:bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600'
                            }`}
                            title={`Click để chuyển trạng thái đóng phí ${primarySemester}`}
                          >
                            {checkFeesIncludeSemester(fees, primarySemester)
                              ? `Hủy ${primarySemester}`
                              : `+ Đóng ${primarySemester}`}
                          </button>
                        )}

                        {paymentMode === 'session' && (
                          <>
                            {missingSessionsForStudied.length > 0 ? (
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => quickPaySessionsForStudent(student, studiedCount)}
                                className="px-3 py-1.5 rounded-xl text-xs font-black transition-all border shadow-xs active:scale-95 cursor-pointer bg-amber-600 hover:bg-amber-700 text-white border-amber-600 flex items-center gap-1 whitespace-nowrap"
                                title={`Đánh dấu đóng đủ từ B1 đến B${studiedCount} (theo số ngày HS đã học)`}
                              >
                                <Zap className="w-3 h-3" />
                                <span>Đủ {studiedCount} buổi</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => toggleSingleSessionTagForStudent(student, nextSessionNum)}
                                className="px-3 py-1.5 rounded-xl text-xs font-black transition-all border shadow-xs active:scale-95 cursor-pointer bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 whitespace-nowrap"
                                title={`Đóng thêm buổi B${nextSessionNum}`}
                              >
                                + B{nextSessionNum}
                              </button>
                            )}
                          </>
                        )}

                        <button
                          type="button"
                          onClick={() => openEditStudentModal(student)}
                          className="p-2 hover:bg-blue-50 text-blue-700 rounded-xl border border-transparent hover:border-blue-100 transition-all cursor-pointer"
                          title="Xem & sửa chi tiết đóng phí của học sinh này"
                        >
                          <Calendar className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredStudents.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-16 text-center text-gray-400">
                    <CreditCard className="w-10 h-10 mx-auto mb-2 text-gray-300" />
                    <p className="font-black text-sm text-gray-600 uppercase">Không tìm thấy học sinh nào</p>
                    <p className="text-xs text-gray-400 mt-1">Vui lòng thử điều chỉnh bộ lọc hoặc từ khoá tìm kiếm</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Thanh hành động nổi phía dưới trên mobile khi đã chọn ít nhất 1 học sinh */}
      {selectedRowIndexes.size > 0 && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-blue-100 shadow-[0_-8px_24px_rgba(15,23,42,0.12)] px-3 py-2.5 flex items-center gap-2">
          <div className="text-[11px] font-black text-blue-900 bg-blue-50 border border-blue-100 px-2.5 py-2 rounded-xl shrink-0">
            {selectedRowIndexes.size} HS
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => triggerBatchAction('mark_paid')}
            className="flex-1 min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 shadow-md active:scale-95 cursor-pointer disabled:opacity-60"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span className="truncate">
              {paymentMode === 'monthly'
                ? `Đã đóng ${effectiveMonths.map(m => `T${m}`).join(',')}`
                : paymentMode === 'semester'
                ? `Đã đóng ${selectedSemesters.join('&')}`
                : sessionApplyMode === 'studied'
                ? 'Đóng đủ đã học'
                : `Đã đóng ${formatSessionTagsCompact(selectedSessionNums.map(n => `B${n}`)).join(',')}`}
            </span>
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => triggerBatchAction('mark_unpaid')}
            className="min-h-[44px] px-3.5 bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 rounded-xl text-xs font-black flex items-center justify-center gap-1 active:scale-95 cursor-pointer shrink-0"
          >
            <XCircle className="w-4 h-4 shrink-0" />
            <span>Hủy</span>
          </button>
        </div>
      )}

      {/* Modal xác nhận áp dụng hàng loạt */}
      {confirmModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-[150] flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-7 max-w-lg w-full shadow-2xl border border-gray-100 animate-slideUp">
            <div className="flex items-center gap-3 mb-4">
              <div
                className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                  confirmModal.action === 'mark_paid' ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                }`}
              >
                {confirmModal.action === 'mark_paid' ? (
                  <CheckCircle2 className="w-6 h-6" />
                ) : (
                  <XCircle className="w-6 h-6" />
                )}
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-black text-gray-900 uppercase leading-tight">
                  {confirmModal.action === 'mark_paid' ? 'Xác nhận ĐÃ ĐÓNG học phí' : 'Xác nhận HỦY đóng học phí'}
                </h3>
                <p className="text-xs text-gray-500 font-semibold">Thao tác sẽ cập nhật trực tiếp lên Google Sheets</p>
              </div>
            </div>

            <div className="bg-slate-50 p-3.5 sm:p-4 rounded-2xl border border-slate-200 space-y-2 mb-5 text-xs text-gray-700">
              <div className="flex justify-between gap-4">
                <span className="font-bold text-gray-500 whitespace-nowrap">Nội dung:</span>
                <span className="font-black text-blue-900 text-right">{confirmModal.description}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-bold text-gray-500">Số lượng:</span>
                <span className="font-black text-emerald-700 text-sm">{confirmModal.studentCount} học sinh</span>
              </div>
              <div className="pt-2 border-t border-slate-200">
                <span className="font-bold text-gray-500 block mb-1">Danh sách đại diện:</span>
                <div className="flex flex-wrap gap-1.5">
                  {confirmModal.sampleNames.map((name, i) => (
                    <span key={i} className="bg-white px-2 py-0.5 rounded-lg border border-gray-200 font-medium">
                      {name}
                    </span>
                  ))}
                  {confirmModal.studentCount > confirmModal.sampleNames.length && (
                    <span className="text-gray-400 font-bold self-center">
                      và {confirmModal.studentCount - confirmModal.sampleNames.length} em khác...
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="flex-1 min-h-[44px] px-4 rounded-xl border border-gray-200 text-gray-600 font-black text-xs hover:bg-gray-100 transition-all cursor-pointer"
              >
                HỦY BỎ
              </button>
              <button
                type="button"
                onClick={executeBatchUpdate}
                className={`flex-1 min-h-[44px] px-4 rounded-xl text-white font-black text-xs transition-all shadow-lg active:scale-95 cursor-pointer ${
                  confirmModal.action === 'mark_paid'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                XÁC NHẬN CẬP NHẬT
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal xem & sửa chi tiết đóng phí cho 1 học sinh */}
      {editingStudent && (() => {
        const originalFeesList = parseFeeTags(editingStudent['ĐÓNG HỌC PHÍ']);
        const originalFeeStr = sortFeeTags(originalFeesList).join(' ');
        const draftFeeStr = sortFeeTags(editingDraftFees).join(' ');
        const hasPendingChanges = draftFeeStr !== originalFeeStr;
        const studyMetrics = getStudentStudyMetrics(editingStudent, today);

        return (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-[150] flex items-center justify-center p-3 sm:p-4">
            <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 max-w-lg w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-gray-100 animate-slideUp">
              <div className="flex justify-between items-start gap-2 mb-4">
                <div>
                  <h3 className="text-base font-black text-blue-950 uppercase leading-tight">
                    Học phí: {editingStudent['HỌ TÊN HS']}
                  </h3>
                  <p className="text-xs font-bold text-gray-500 mt-0.5">
                    {String(editingStudent['KHỐI']).startsWith('Nhóm')
                      ? editingStudent['KHỐI']
                      : `Nhóm ${editingStudent['KHỐI']}`}{' '}
                    - Lớp {editingStudent['TÊN LỚP']}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isSavingEditingModal}
                  onClick={closeEditStudentModal}
                  className="w-9 h-9 flex items-center justify-center text-gray-400 hover:text-gray-600 hover:bg-slate-100 rounded-full cursor-pointer disabled:opacity-50 shrink-0"
                  title="Đóng mà không lưu"
                  aria-label="Đóng"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* 3 tab cách thức đóng phí */}
              <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-2xl mb-4">
                <button
                  type="button"
                  onClick={() => setEditingModalTab('monthly')}
                  className={`min-h-[42px] px-2 rounded-xl text-[11px] font-black transition-all cursor-pointer ${
                    editingModalTab === 'monthly'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-gray-600 hover:bg-white/70'
                  }`}
                >
                  Theo tháng
                </button>
                <button
                  type="button"
                  onClick={() => setEditingModalTab('session')}
                  className={`min-h-[42px] px-2 rounded-xl text-[11px] font-black transition-all cursor-pointer ${
                    editingModalTab === 'session'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-gray-600 hover:bg-white/70'
                  }`}
                >
                  Theo buổi
                </button>
                <button
                  type="button"
                  onClick={() => setEditingModalTab('semester')}
                  className={`min-h-[42px] px-2 rounded-xl text-[11px] font-black transition-all cursor-pointer ${
                    editingModalTab === 'semester'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-gray-600 hover:bg-white/70'
                  }`}
                >
                  Học kỳ
                </button>
              </div>

              {/* TAB 1: THEO THÁNG */}
              {editingModalTab === 'monthly' && (
                <div className="mb-4">
                  <div className="flex items-center justify-between mb-2.5">
                    <label className="text-xs font-black text-gray-700 uppercase tracking-wider">
                      Năm {selectedYear}
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setSelectedYear(y => y - 1)}
                        className="w-9 h-9 flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                        aria-label="Năm trước"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="text-xs font-black text-blue-900 px-2">{selectedYear}</span>
                      <button
                        type="button"
                        onClick={() => setSelectedYear(y => y + 1)}
                        className="w-9 h-9 flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                        aria-label="Năm sau"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {[...Array(12)].map((_, i) => {
                      const m = i + 1;
                      const wasOriginallyPaid = checkFeesIncludeMonth(originalFeesList, m, selectedYear);
                      const isDraftPaid = checkFeesIncludeMonth(editingDraftFees, m, selectedYear);

                      const isNewlySelected = !wasOriginallyPaid && isDraftPaid;
                      const isPendingUncheck = wasOriginallyPaid && !isDraftPaid;
                      const isSavedPaid = wasOriginallyPaid && isDraftPaid;

                      let buttonStyle = 'bg-slate-50 text-gray-500 border-slate-200 hover:border-emerald-300';
                      if (isSavedPaid) {
                        buttonStyle = 'bg-emerald-600 text-white border-emerald-700 shadow-xs hover:bg-emerald-700';
                      } else if (isNewlySelected) {
                        buttonStyle = 'bg-emerald-100 text-emerald-800 border-emerald-300 hover:bg-emerald-200/80';
                      } else if (isPendingUncheck) {
                        buttonStyle = 'bg-rose-50 text-rose-600 border-rose-200 line-through hover:bg-rose-100/80';
                      }

                      return (
                        <button
                          key={m}
                          type="button"
                          disabled={isSavingEditingModal}
                          onClick={() => toggleDraftStudentMonth(m, selectedYear)}
                          className={`min-h-[42px] px-1 rounded-xl text-xs font-black transition-all border-2 cursor-pointer disabled:opacity-60 active:scale-95 ${buttonStyle}`}
                        >
                          Tháng {m} {isDraftPaid ? '✓' : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* TAB 2: THEO BUỔI */}
              {editingModalTab === 'session' && (
                <div className="mb-4 space-y-3">
                  <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-amber-950 font-bold">
                      <span>
                        Đã học: <strong className="text-amber-700 text-sm">{studyMetrics.studiedCount} buổi</strong>
                      </span>
                      <span className="text-[11px] text-amber-800/80">
                        (Dạy: {studyMetrics.taughtCount} • Vắng: {studyMetrics.absenceCount})
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {studyMetrics.studiedCount > 0 && (
                        <button
                          type="button"
                          disabled={isSavingEditingModal}
                          onClick={() => setDraftSessionsUpTo(studyMetrics.studiedCount)}
                          className="min-h-[38px] px-3 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-[11px] font-black transition-all cursor-pointer flex items-center gap-1"
                        >
                          <Zap className="w-3.5 h-3.5" />
                          Chọn đủ {studyMetrics.studiedCount} buổi (B1→B{studyMetrics.studiedCount})
                        </button>
                      )}
                      {editingDraftFees.some(isSessionFeeTag) && (
                        <button
                          type="button"
                          disabled={isSavingEditingModal}
                          onClick={clearDraftSessions}
                          className="min-h-[38px] px-3 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 rounded-xl text-[11px] font-black transition-all cursor-pointer"
                        >
                          Bỏ chọn tất cả buổi
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 max-h-60 overflow-y-auto pr-1">
                    {Array.from({ length: modalSessionLimit }, (_, i) => {
                      const num = i + 1;
                      const tag = `B${num}`;
                      const wasOriginallyPaid = originalFeesList.includes(tag);
                      const isDraftPaid = editingDraftFees.includes(tag);

                      const isNewlySelected = !wasOriginallyPaid && isDraftPaid;
                      const isPendingUncheck = wasOriginallyPaid && !isDraftPaid;
                      const isSavedPaid = wasOriginallyPaid && isDraftPaid;

                      const correspondingDate = studyMetrics.studiedDates[i];
                      const shortDate = correspondingDate
                        ? `${correspondingDate.slice(8, 10)}/${correspondingDate.slice(5, 7)}`
                        : '';

                      let buttonStyle = 'bg-slate-50 text-gray-500 border-slate-200 hover:border-amber-300';
                      if (isSavedPaid) {
                        buttonStyle = 'bg-amber-600 text-white border-amber-700 shadow-xs hover:bg-amber-700';
                      } else if (isNewlySelected) {
                        buttonStyle = 'bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200/80';
                      } else if (isPendingUncheck) {
                        buttonStyle = 'bg-rose-50 text-rose-600 border-rose-200 line-through hover:bg-rose-100/80';
                      }

                      return (
                        <button
                          key={tag}
                          type="button"
                          disabled={isSavingEditingModal}
                          onClick={() => toggleDraftStudentSession(num)}
                          className={`min-h-[44px] py-1.5 px-1 rounded-xl border-2 transition-all cursor-pointer disabled:opacity-60 flex flex-col items-center justify-center active:scale-95 ${buttonStyle}`}
                          title={correspondingDate ? `Buổi thứ ${num} - Ngày học ${shortDate}` : `Buổi thứ ${num}`}
                        >
                          <span className="text-xs font-black leading-tight">
                            {tag} {isDraftPaid ? '✓' : ''}
                          </span>
                          {shortDate && (
                            <span
                              className={`text-[9px] font-semibold mt-0.5 ${
                                isSavedPaid ? 'text-amber-100' : 'text-gray-400'
                              }`}
                            >
                              {shortDate}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => setModalSessionLimit(prev => prev + 12)}
                    className="w-full min-h-[40px] text-[11px] font-black text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-xl border border-amber-200 cursor-pointer"
                  >
                    + Hiển thị thêm 12 buổi (đến B{modalSessionLimit + 12})
                  </button>
                </div>
              )}

              {/* TAB 3: THEO HỌC KỲ */}
              {editingModalTab === 'semester' && (
                <div className="mb-4 space-y-3">
                  <label className="text-xs font-black text-gray-700 uppercase tracking-wider block">
                    Chọn học kỳ đã đóng
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    {(['HK1', 'HK2'] as const).map(hk => {
                      const wasOriginallyPaid = checkFeesIncludeSemester(originalFeesList, hk);
                      const isDraftPaid = checkFeesIncludeSemester(editingDraftFees, hk);

                      const isNewlySelected = !wasOriginallyPaid && isDraftPaid;
                      const isPendingUncheck = wasOriginallyPaid && !isDraftPaid;
                      const isSavedPaid = wasOriginallyPaid && isDraftPaid;

                      let buttonStyle = 'bg-slate-50 text-gray-600 border-slate-200 hover:border-indigo-300';
                      if (isSavedPaid) {
                        buttonStyle = 'bg-indigo-600 text-white border-indigo-700 shadow-md hover:bg-indigo-700';
                      } else if (isNewlySelected) {
                        buttonStyle = 'bg-indigo-100 text-indigo-900 border-indigo-300 hover:bg-indigo-200/80';
                      } else if (isPendingUncheck) {
                        buttonStyle = 'bg-rose-50 text-rose-600 border-rose-200 line-through hover:bg-rose-100/80';
                      }

                      return (
                        <button
                          key={hk}
                          type="button"
                          disabled={isSavingEditingModal}
                          onClick={() => toggleDraftStudentSemester(hk)}
                          className={`p-4 rounded-2xl border-2 transition-all cursor-pointer disabled:opacity-60 text-left active:scale-95 ${buttonStyle}`}
                        >
                          <div className="text-base font-black">
                            {hk === 'HK1' ? 'Học kỳ 1' : 'Học kỳ 2'} {isDraftPaid ? '✓' : ''}
                          </div>
                          <div
                            className={`text-[11px] font-bold mt-1 ${
                              isSavedPaid ? 'text-indigo-100' : 'text-gray-400'
                            }`}
                          >
                            Mã lưu: {hk}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Tóm tắt dữ liệu sẽ lưu */}
              <div className="mb-3 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600">
                <span className="font-bold text-slate-500">Chuỗi lưu: </span>
                <span className="font-mono font-bold text-slate-800 break-all">
                  {draftFeeStr || '(Trống)'}
                </span>
              </div>

              {hasPendingChanges && (
                <div className="mb-3 px-3 py-2 bg-amber-50 border border-amber-200 rounded-xl flex items-center gap-2 text-[11px] font-bold text-amber-800">
                  <span className="inline-block w-2.5 h-2.5 rounded-sm bg-emerald-200 border border-emerald-400 shrink-0"></span>
                  <span>
                    Chưa lưu thay đổi — bấm <strong>HOÀN TẤT</strong> để lưu
                  </span>
                </div>
              )}

              <div className="pt-3 border-t border-gray-100 flex items-center gap-2.5">
                {hasPendingChanges && (
                  <button
                    type="button"
                    disabled={isSavingEditingModal}
                    onClick={closeEditStudentModal}
                    className="min-h-[44px] px-4 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-black transition-all cursor-pointer disabled:opacity-50"
                  >
                    HỦY
                  </button>
                )}
                <button
                  type="button"
                  disabled={isSavingEditingModal}
                  onClick={handleSaveEditingStudentModal}
                  className={`flex-1 min-h-[44px] rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 cursor-pointer ${
                    isSavingEditingModal
                      ? 'bg-blue-400 text-white cursor-not-allowed'
                      : 'bg-blue-700 hover:bg-blue-800 text-white active:scale-[0.99]'
                  }`}
                >
                  {isSavingEditingModal ? (
                    <>
                      <RotateCw className="w-4 h-4 animate-spin" />
                      <span>ĐANG LƯU...</span>
                    </>
                  ) : (
                    <span>HOÀN TẤT</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      <TuitionJpegExportModal
        isOpen={isJpegModalOpen}
        onClose={() => setIsJpegModalOpen(false)}
        students={students}
        initialSelectedRowIndexes={Array.from(selectedRowIndexes)}
        initialFilterGrade={filterGrade}
        onExportComplete={count => {
          showToast(`✓ Đã xuất thành công ${count} file báo cáo JPEG học phí!`, 'success');
        }}
      />
    </div>
  );
};

export default TuitionManagement;
