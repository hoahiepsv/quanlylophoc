import React, { useState, useEffect, useMemo } from 'react';
import { apiService } from '../services/apiService';
import { TeacherSchedule, Student } from '../types';
import {
  matchStudentSearch,
  normalizeSearchText,
  cleanDateStr,
  parseScheduleEntries,
  serializeScheduleEntries,
  formatHolidayToken
} from '../utils';

interface TeacherScheduleProps {
  onRefresh?: () => Promise<void> | void;
  students?: Student[];
}

const CUSTOM_HOLIDAYS_STORAGE_KEY = 'QL_TEACHER_HOLIDAYS_V1';
const LOCAL_GROUP_SCHEDULES_STORAGE_KEY = 'QL_LOCAL_TEACHER_SCHEDULES_V2';

interface EffectiveSchedule extends TeacherSchedule {
  _id: string;
  _displayName: string;
  _source: 'sheet' | 'local';
  _studentCount: number;
  _studyDates: string[];
  _holidayDates: string[];
  _realRowIndex?: number;
}

const formatGroupDisplayName = (rawName: string): string => {
  const trimmed = String(rawName || '').trim();
  if (!trimmed) return '';
  if (/^\d+$/.test(trimmed)) return `Nhóm ${trimmed}`;
  return trimmed;
};

const normalizeGroupKey = (name: unknown): string => {
  const norm = normalizeSearchText(name);
  return norm.replace(/^nhom\s+/i, '').trim();
};

const formatDateVN = (dateStr: string): string => {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return dateStr;
};

// Thứ tự thứ trong tuần theo chuẩn Việt Nam: T2 -> T7 -> CN
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const WEEKDAY_SHORT_LABELS: Record<number, string> = {
  0: 'CN',
  1: 'T2',
  2: 'T3',
  3: 'T4',
  4: 'T5',
  5: 'T6',
  6: 'T7',
};

const getWeekdayFromDateStr = (val: string): number | null => {
  if (!val) return null;
  const trimmed = String(val).trim();
  let y: number, m: number, d: number;
  const ymdMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (ymdMatch) {
    y = Number(ymdMatch[1]);
    m = Number(ymdMatch[2]);
    d = Number(ymdMatch[3]);
  } else {
    const cleaned = cleanDateStr(trimmed);
    const parts = cleaned.split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return null;
    [y, m, d] = parts;
  }
  const dateObj = new Date(y, m - 1, d);
  if (isNaN(dateObj.getTime())) return null;
  return dateObj.getDay();
};

const extractWeekdaysFromDates = (dates: string[]): number[] => {
  const set = new Set<number>();
  dates.forEach(d => {
    const wd = getWeekdayFromDateStr(d);
    if (wd !== null) set.add(wd);
  });
  return WEEKDAY_ORDER.filter(wd => set.has(wd));
};

type WeekdayFilterMode = 'all' | 'any' | 'all_match';

interface StudentScheduleMeta {
  weekdays: number[];
  matchedWeekdays: number[];
  hasAnyMatch: boolean;
  hasAllMatch: boolean;
  isExactMatch: boolean;
  totalDates: number;
  lastDate: string;
  startDate: string;
  applicableDatesCount: number;
}

const TeacherScheduleComponent: React.FC<TeacherScheduleProps> = ({ onRefresh, students }) => {
  const [schedules, setSchedules] = useState<TeacherSchedule[]>(() => apiService.getCachedData().teacherSchedules || []);
  const [loading, setLoading] = useState(false);
  const [activeMode, setActiveMode] = useState<'list' | 'create'>('list');

  // Chế độ chỉnh sửa / xem lịch hiện có
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>('');
  const [editName, setEditName] = useState<string>('');
  const [currentDates, setCurrentDates] = useState<string[]>([]);
  const [currentHolidayDates, setCurrentHolidayDates] = useState<string[]>([]);
  const [viewDate, setViewDate] = useState(new Date());
  const [pendingClearAction, setPendingClearAction] = useState<'all_study' | 'from_today' | 'up_to_today' | 'all_holidays' | null>(null);
  const [scheduleNotice, setScheduleNotice] = useState<{ text: string; type: 'success' | 'info' } | null>(null);

  // Chế độ tạo lịch dạy mới
  const [newScheduleName, setNewScheduleName] = useState<string>('');
  const [newDates, setNewDates] = useState<string[]>([]);
  const [newViewDate, setNewViewDate] = useState(new Date());

  // Chế độ quản lý Các ngày nghỉ (đánh dấu màu xám & lưu (YYYY-MM-DD)-Nghỉ)
  const [holidayViewDate, setHolidayViewDate] = useState(new Date());
  const [savedCustomHolidays, setSavedCustomHolidays] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(CUSTOM_HOLIDAYS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(cleanDateStr).filter(Boolean) : [];
    } catch {
      return [];
    }
  });
  const [localGroupSchedules, setLocalGroupSchedules] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(LOCAL_GROUP_SCHEDULES_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  });
  const [draftHolidays, setDraftHolidays] = useState<Set<string>>(new Set());
  const [hasUnsavedHolidayEdits, setHasUnsavedHolidayEdits] = useState(false);
  const [holidayNotice, setHolidayNotice] = useState<{ text: string; type: 'success' | 'info' | 'error' } | null>(null);
  const [showHolidayApplyModal, setShowHolidayApplyModal] = useState(false);
  const [holidayModalTab, setHolidayModalTab] = useState<'group' | 'student'>('group');
  const [holidayTargetDates, setHolidayTargetDates] = useState<Set<string>>(new Set());
  const [selectedHolidayGroupIds, setSelectedHolidayGroupIds] = useState<Set<string>>(new Set());
  const [applyHolidayToGroupStudents, setApplyHolidayToGroupStudents] = useState(true);
  const [selectedHolidayStudentRows, setSelectedHolidayStudentRows] = useState<Set<number>>(new Set());
  const [holidayModalSearch, setHolidayModalSearch] = useState('');
  const [holidayModalGradeFilter, setHolidayModalGradeFilter] = useState('');

  // Danh sách học sinh & Chức năng áp dụng lịch dạy cho học sinh
  const [studentList, setStudentList] = useState<Student[]>(students || []);
  const [showApplyModal, setShowApplyModal] = useState(false);
  const [showConfirmModeDialog, setShowConfirmModeDialog] = useState(false);
  const [selectedStudentRowIndices, setSelectedStudentRowIndices] = useState<Set<number>>(new Set());
  const [studentSearchTerm, setStudentSearchTerm] = useState('');
  const [studentFilterGrade, setStudentFilterGrade] = useState('');
  const [studentWeekdayFilter, setStudentWeekdayFilter] = useState<WeekdayFilterMode>('all');
  const [pendingGlobalHolidaySave, setPendingGlobalHolidaySave] = useState<{
    datesToMark: string[];
    datesToRestore: string[];
    newlyMarkedDates: string[];
    allMarked: string[];
    groupNames: string[];
    studentCount: number;
    studentCountByGroup: [string, number][];
  } | null>(null);
  const [applyingProgress, setApplyingProgress] = useState<{ 
    current: number; 
    total: number; 
    isApplying: boolean; 
    mode?: 'replace' | 'merge' | 'holiday' | 'restore';
    label?: string;
    detail?: string;
  } | null>(null);

  const showHolidayToast = (text: string, type: 'success' | 'info' | 'error' = 'success') => {
    setHolidayNotice({ text, type });
    setTimeout(() => {
      setHolidayNotice(prev => (prev?.text === text ? null : prev));
    }, 6500);
  };

  useEffect(() => {
    if (Array.isArray(students) && students.length > 0) {
      setStudentList(students);
    } else {
      apiService.getStudents().then(res => {
        if (Array.isArray(res)) setStudentList(res);
      }).catch(console.error);
    }
  }, [students]);

  const loadSchedules = async () => {
    if (schedules.length === 0) setLoading(true);
    try {
      const data = await apiService.getTeacherSchedules();
      const list = Array.isArray(data) ? data : [];
      setSchedules(list);
      apiService.setCachedData(undefined, list);
    } catch (error) {
      console.warn("Lỗi tải lịch dạy:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSchedules();
  }, []);

  const persistLocalGroupSchedules = (nextMap: Record<string, string>) => {
    setLocalGroupSchedules(nextMap);
    try {
      localStorage.setItem(LOCAL_GROUP_SCHEDULES_STORAGE_KEY, JSON.stringify(nextMap));
    } catch (e) {
      console.warn('Không thể lưu lịch dạy nhóm cục bộ:', e);
    }
  };

  // Danh sách các nhóm học sinh duy nhất
  const studentGradesForFilter = useMemo(() => {
    const grades = new Set<string>();
    studentList.forEach(s => {
      const k = String(s['KHỐI'] || '').trim();
      if (k && k !== 'undefined' && k !== 'null') grades.add(k);
    });
    return Array.from(grades).sort((a, b) => {
      const nA = parseInt(a);
      const nB = parseInt(b);
      if (!isNaN(nA) && !isNaN(nB)) return nA - nB;
      if (!isNaN(nA)) return -1;
      if (!isNaN(nB)) return 1;
      if (a === 'Đã thôi học') return 1;
      if (b === 'Đã thôi học') return -1;
      return a.localeCompare(b, 'vi');
    });
  }, [studentList]);

  // Kiểm tra sheet lịch dạy giáo viên có đang trả về dòng trống (mất tiêu đề cột) hay không
  const validSheetSchedules = useMemo(() => {
    return schedules.filter(s => {
      const name = String(s['TÊN NHÓM'] || s['KHỐI'] || '').trim();
      const rawDates = String(s['NGÀY DẠY TRONG THÁNG'] || '').trim();
      return Boolean(name || rawDates);
    });
  }, [schedules]);

  const hasEmptyTeacherSheetRows = useMemo(() => {
    return schedules.length > 0 && validSheetSchedules.length === 0;
  }, [schedules, validSheetSchedules]);

  // Chỉ hiển thị các nhóm có trong Lịch dạy giáo viên (và lịch mới tạo chưa kịp đồng bộ), không gộp nhóm từ danh sách học sinh
  const effectiveSchedules = useMemo<EffectiveSchedule[]>(() => {
    const list: EffectiveSchedule[] = [];
    const seenNormalized = new Set<string>();

    // Đếm nhanh số HS theo nhóm trong 1 lần duyệt
    const studentCounts = new Map<string, number>();
    studentList.forEach(st => {
      const k = normalizeGroupKey(st['KHỐI']);
      if (k) studentCounts.set(k, (studentCounts.get(k) || 0) + 1);
    });

    validSheetSchedules.forEach((s, idx) => {
      const rawName = String(s['TÊN NHÓM'] || s['KHỐI'] || `Lịch ${idx + 1}`).trim();
      const normKey = normalizeGroupKey(rawName);
      if (normKey) seenNormalized.add(normKey);

      const rawSheetDates = String(s['NGÀY DẠY TRONG THÁNG'] || '').trim();
      const localOverride = localGroupSchedules[rawName];
      const useLocal = !rawSheetDates && typeof localOverride === 'string';
      const finalRawDates = useLocal ? localOverride : rawSheetDates;
      const parsed = parseScheduleEntries(finalRawDates);

      list.push({
        ...s,
        'TÊN NHÓM': rawName,
        'KHỐI': rawName,
        'NGÀY DẠY TRONG THÁNG': finalRawDates,
        _id: String(s.rowIndex || rawName),
        _displayName: rawName,
        _source: useLocal ? 'local' : 'sheet',
        _studentCount: normKey ? (studentCounts.get(normKey) || 0) : 0,
        _studyDates: parsed.studyDates,
        _holidayDates: parsed.holidayDates,
        _realRowIndex: s.rowIndex,
      });
    });

    // Bổ sung các lịch mới tạo trong tab lịch dạy nhưng chưa kịp đồng bộ về sheet
    Object.keys(localGroupSchedules).forEach(groupName => {
      const normKey = normalizeGroupKey(groupName);
      if (!normKey || seenNormalized.has(normKey)) return;
      seenNormalized.add(normKey);
      const rawDates = localGroupSchedules[groupName] || '';
      const parsed = parseScheduleEntries(rawDates);
      list.push({
        STT: '',
        'TÊN NHÓM': groupName,
        'KHỐI': groupName,
        'NGÀY DẠY TRONG THÁNG': rawDates,
        _id: `local:${groupName}`,
        _displayName: groupName,
        _source: 'local',
        _studentCount: studentCounts.get(normKey) || 0,
        _studyDates: parsed.studyDates,
        _holidayDates: parsed.holidayDates,
      });
    });

    return list;
  }, [validSheetSchedules, studentList, localGroupSchedules]);

  // Tự động chọn nhóm đầu tiên hợp lệ nếu chưa có lựa chọn hoặc lựa chọn cũ là dòng trống
  useEffect(() => {
    if (effectiveSchedules.length === 0) return;
    const exists = effectiveSchedules.some(
      s => s._id === selectedScheduleId || s._displayName === selectedScheduleId
    );
    if (!selectedScheduleId || !exists) {
      setSelectedScheduleId(effectiveSchedules[0]._id);
    }
  }, [effectiveSchedules, selectedScheduleId]);

  const currentSelectedSchedule = useMemo(() => {
    return effectiveSchedules.find(
      s => s._id === selectedScheduleId || s._displayName === selectedScheduleId
    );
  }, [effectiveSchedules, selectedScheduleId]);

  // Khi đổi nhóm đang chọn (hoặc dữ liệu lịch của nhóm đó cập nhật)
  useEffect(() => {
    if (currentSelectedSchedule) {
      setEditName(currentSelectedSchedule._displayName);
      const parsed = parseScheduleEntries(currentSelectedSchedule['NGÀY DẠY TRONG THÁNG']);
      setCurrentDates(parsed.studyDates);
      setCurrentHolidayDates(parsed.holidayDates);
    } else {
      setEditName('');
      setCurrentDates([]);
      setCurrentHolidayDates([]);
    }
  }, [selectedScheduleId, currentSelectedSchedule?.['NGÀY DẠY TRONG THÁNG'], currentSelectedSchedule?._displayName]);

  const daysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();
  const firstDayOfMonth = (year: number, month: number) => new Date(year, month, 1).getDay();

  // Thao tác với ngày dạy ở chế độ Sửa (ngày nghỉ chỉnh ở quyển Lịch nghỉ phía dưới)
  const toggleEditDate = (dateStr: string) => {
    setCurrentDates(prev => {
      if (prev.includes(dateStr)) {
        return prev.filter(d => d !== dateStr).sort();
      }
      return [...prev, dateStr].sort();
    });
  };

  // Thao tác với ngày ở chế độ Tạo mới
  const toggleNewDate = (dateStr: string) => {
    setNewDates(prev => {
      if (prev.includes(dateStr)) {
        return prev.filter(d => d !== dateStr).sort();
      }
      return [...prev, dateStr].sort();
    });
  };

  // Chọn nhanh các ngày theo thứ trong tuần
  const addDaysByWeekdays = (
    targetDate: Date, 
    weekdays: number[], 
    setDatesFn: React.Dispatch<React.SetStateAction<string[]>>
  ) => {
    const year = targetDate.getFullYear();
    const month = targetDate.getMonth();
    const totalDays = daysInMonth(year, month);
    const addedDates: string[] = [];

    for (let day = 1; day <= totalDays; day++) {
      const d = new Date(year, month, day);
      if (weekdays.includes(d.getDay())) {
        const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        addedDates.push(dateStr);
      }
    }

    setDatesFn(prev => Array.from(new Set([...prev, ...addedDates])).sort());
  };

  // Xoá nhanh các ngày trong tháng đang xem
  const clearCurrentMonthDates = (
    targetDate: Date,
    setDatesFn: React.Dispatch<React.SetStateAction<string[]>>
  ) => {
    const year = targetDate.getFullYear();
    const month = targetDate.getMonth();
    const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`;

    setDatesFn(prev => prev.filter(d => !d.startsWith(monthPrefix)));
  };

  // Lưu lịch mới
  const handleCreateNewSchedule = async () => {
    const nameTrimmed = newScheduleName.trim();
    if (!nameTrimmed) {
      alert("Vui lòng nhập Tên lịch dạy / Tên nhóm!");
      return;
    }

    if (newDates.length === 0) {
      console.info("Tạo lịch dạy với danh sách ngày trống ban đầu");
    }

    const serializedNew = newDates.slice().sort().join(' ');
    setLoading(true);
    try {
      const payload = {
        'TÊN NHÓM': nameTrimmed,
        'KHỐI': nameTrimmed,
        'NGÀY DẠY TRONG THÁNG': serializedNew
      };

      // Lưu bản sao cục bộ ngay để luôn hiển thị và chỉnh sửa được kể cả khi Sheet GV thiếu tiêu đề cột
      persistLocalGroupSchedules({
        ...localGroupSchedules,
        [nameTrimmed]: serializedNew,
      });

      await apiService.saveTeacherSchedule(payload);
      alert(`Đã tạo lịch dạy "${nameTrimmed}" thành công!`);

      // Cập nhật lạc quan vào danh sách lịch dạy cục bộ
      setSchedules(prev => {
        const maxRow = prev.length > 0 ? Math.max(...prev.map(s => Number(s.rowIndex) || 0)) : 1;
        const newSched = {
          ...payload,
          rowIndex: maxRow + 1,
          STT: maxRow
        };
        const updated = [...prev, newSched];
        apiService.setCachedData(undefined, updated);
        return updated;
      });

      // Reset form
      setNewScheduleName('');
      setNewDates([]);
      
      // Chuyển sang màn hình danh sách với nhóm vừa tạo
      setSelectedScheduleId(`local:${nameTrimmed}`);
      setActiveMode('list');

      // Reload danh sách ngầm từ máy chủ
      loadSchedules();
      if (onRefresh) onRefresh();
    } catch (error: any) {
      console.error("Lỗi khi tạo lịch dạy mới:", error);
      alert("Lỗi khi lưu dữ liệu mới: " + error.message);
    } finally {
      setLoading(false);
    }
  };

  // Hàm dùng chung để lưu lịch dạy & ngày nghỉ của nhóm đang chọn
  const saveScheduleDatesDirectly = async (
    nextStudyDates: string[],
    nextHolidayDates: string[],
    successMsg?: string
  ) => {
    const selected = currentSelectedSchedule;
    if (!selected) {
      alert("Vui lòng chọn một nhóm / lịch dạy cần cập nhật!");
      return;
    }

    const finalName = editName.trim() || selected._displayName || '';
    if (!finalName) {
      alert("Vui lòng nhập tên lịch dạy / nhóm!");
      return;
    }

    const serializedDates = serializeScheduleEntries(nextStudyDates, nextHolidayDates);

    setLoading(true);
    try {
      const data = {
        'TÊN NHÓM': finalName,
        'KHỐI': finalName,
        'NGÀY DẠY TRONG THÁNG': serializedDates
      };

      // Lưu bản sao cục bộ để không mất lịch khi Sheet GV bị trống tiêu đề cột
      const nextLocal = { ...localGroupSchedules };
      if (selected._displayName && selected._displayName !== finalName) {
        delete nextLocal[selected._displayName];
      }
      nextLocal[finalName] = serializedDates;
      persistLocalGroupSchedules(nextLocal);

      if (selected._realRowIndex) {
        await apiService.saveTeacherSchedule(data, selected._realRowIndex);
        setSchedules(prev => {
          const updated = prev.map(s => s.rowIndex === selected._realRowIndex ? { ...s, ...data } : s);
          apiService.setCachedData(undefined, updated);
          return updated;
        });
      } else if (!hasEmptyTeacherSheetRows) {
        await apiService.saveTeacherSchedule(data);
      }

      const msg =
        successMsg ||
        (hasEmptyTeacherSheetRows && !selected._realRowIndex
          ? `Đã lưu lịch dạy "${formatGroupDisplayName(finalName)}" trên thiết bị! Bạn có thể bấm "Áp dụng cho học sinh" để cập nhật ngay xuống học sinh.`
          : "Đã cập nhật lịch dạy thành công!");
      setScheduleNotice({ text: msg, type: 'success' });
      setTimeout(() => {
        setScheduleNotice(prev => (prev?.text === msg ? null : prev));
      }, 6000);

      loadSchedules();
      if (onRefresh) onRefresh();
    } catch (error: any) {
      console.error("Lỗi khi cập nhật lịch dạy:", error);
      alert("Lỗi khi lưu dữ liệu cập nhật: " + error.message);
    } finally {
      setLoading(false);
    }
  };

  // Cập nhật lịch dạy hiện có
  const handleUpdateSchedule = async () => {
    await saveScheduleDatesDirectly(currentDates, currentHolidayDates);
  };

  // Thống kê nhanh số lượng ngày bị ảnh hưởng bởi 4 nút xóa
  const todayStrForClear = cleanDateStr(new Date());
  const clearCounts = useMemo(() => {
    const fromToday = currentDates.filter(d => d >= todayStrForClear).length;
    const upToToday = currentDates.filter(d => d <= todayStrForClear).length;
    return {
      allStudy: currentDates.length,
      fromToday,
      upToToday,
      allHolidays: currentHolidayDates.length,
    };
  }, [currentDates, currentHolidayDates, todayStrForClear]);

  const executeClearAction = async (
    action: 'all_study' | 'from_today' | 'up_to_today' | 'all_holidays',
    saveImmediately: boolean
  ) => {
    const todayStr = cleanDateStr(new Date());
    let nextStudy = currentDates;
    let nextHolidays = currentHolidayDates;
    let label = '';
    let removedCount = 0;

    if (action === 'all_study') {
      removedCount = currentDates.length;
      nextStudy = [];
      label = `Đã xóa hết ${removedCount} buổi dạy`;
    } else if (action === 'from_today') {
      nextStudy = currentDates.filter(d => d < todayStr);
      removedCount = currentDates.length - nextStudy.length;
      label = `Đã xóa ${removedCount} buổi dạy từ hôm nay (${formatDateVN(todayStr)}) trở đi`;
    } else if (action === 'up_to_today') {
      nextStudy = currentDates.filter(d => d > todayStr);
      removedCount = currentDates.length - nextStudy.length;
      label = `Đã xóa ${removedCount} buổi dạy từ trước đến hết hôm nay (${formatDateVN(todayStr)})`;
    } else {
      removedCount = currentHolidayDates.length;
      nextHolidays = [];
      label = `Đã xóa hết ${removedCount} ngày nghỉ của nhóm`;
    }

    setPendingClearAction(null);
    setCurrentDates(nextStudy);
    setCurrentHolidayDates(nextHolidays);

    if (saveImmediately) {
      await saveScheduleDatesDirectly(nextStudy, nextHolidays, `${label} và đã lưu vào Google Sheet!`);
    } else {
      const msg = `${label}. Bấm "CẬP NHẬT LỊCH DẠY" để lưu thay đổi.`;
      setScheduleNotice({ text: msg, type: 'info' });
      setTimeout(() => {
        setScheduleNotice(prev => (prev?.text === msg ? null : prev));
      }, 6500);
    }
  };

  // Trích xuất các thứ trong tuần của lịch dạy muốn áp dụng
  const scheduleWeekdays = useMemo(() => {
    return extractWeekdaysFromDates(currentDates);
  }, [currentDates]);

  const scheduleWeekdaySet = useMemo(() => new Set(scheduleWeekdays), [scheduleWeekdays]);

  const scheduleWeekdaysLabel = useMemo(() => {
    return scheduleWeekdays.map(wd => WEEKDAY_SHORT_LABELS[wd]).join(', ');
  }, [scheduleWeekdays]);

  // Tính thông tin thứ học & mức độ trùng thứ với lịch muốn áp dụng cho từng học sinh
  const studentScheduleMetaMap = useMemo(() => {
    const map = new Map<Student, StudentScheduleMeta>();
    const normalizedCurrentDates = currentDates
      .map(d => cleanDateStr(d))
      .filter(Boolean);

    studentList.forEach(student => {
      const { studyDates: rawDates } = parseScheduleEntries(student['LỊCH HỌC']);
      const weekdays = extractWeekdaysFromDates(rawDates);
      const matchedWeekdays = weekdays.filter(wd => scheduleWeekdaySet.has(wd));
      const hasAnyMatch = matchedWeekdays.length > 0;
      const hasAllMatch =
        scheduleWeekdays.length > 0 &&
        scheduleWeekdays.every(wd => weekdays.includes(wd));
      const isExactMatch =
        hasAllMatch && weekdays.length === scheduleWeekdays.length;

      const startDate = cleanDateStr(student['NGÀY BẮT ĐẦU']);
      const applicableDatesCount = startDate
        ? normalizedCurrentDates.filter(d => d >= startDate).length
        : normalizedCurrentDates.length;

      map.set(student, {
        weekdays,
        matchedWeekdays,
        hasAnyMatch,
        hasAllMatch,
        isExactMatch,
        totalDates: rawDates.length,
        lastDate: rawDates.length > 0 ? rawDates[rawDates.length - 1] : '',
        startDate,
        applicableDatesCount,
      });
    });
    return map;
  }, [studentList, currentDates, scheduleWeekdays, scheduleWeekdaySet]);

  // Lọc học sinh theo từ khóa và nhóm (chưa áp dụng lọc thứ)
  const baseFilteredStudents = useMemo(() => {
    return studentList.filter(s => {
      const matchSearch = matchStudentSearch(s, studentSearchTerm);
      const matchGrade = !studentFilterGrade || 
        String(s['KHỐI'] || '').trim() === studentFilterGrade;
      return matchSearch && matchGrade;
    });
  }, [studentList, studentSearchTerm, studentFilterGrade]);

  // Thống kê số lượng học sinh trùng thứ trong danh sách đang lọc theo tìm kiếm/nhóm
  const weekdayFilterCounts = useMemo(() => {
    let anyCount = 0;
    let allMatchCount = 0;
    baseFilteredStudents.forEach(s => {
      const meta = studentScheduleMetaMap.get(s);
      if (meta?.hasAnyMatch) anyCount++;
      if (meta?.hasAllMatch) allMatchCount++;
    });

    let allGroupsAnyCount = 0;
    studentList.forEach(s => {
      if (studentScheduleMetaMap.get(s)?.hasAnyMatch) allGroupsAnyCount++;
    });

    return { anyCount, allMatchCount, allGroupsAnyCount };
  }, [baseFilteredStudents, studentList, studentScheduleMetaMap]);

  // Lọc học sinh theo từ khóa, nhóm và thứ học trùng lịch
  const filteredStudents = useMemo(() => {
    if (studentWeekdayFilter === 'all' || scheduleWeekdays.length === 0) {
      return baseFilteredStudents;
    }

    const matched = baseFilteredStudents.filter(s => {
      const meta = studentScheduleMetaMap.get(s);
      if (!meta) return false;
      if (studentWeekdayFilter === 'all_match') return meta.hasAllMatch;
      return meta.hasAnyMatch;
    });

    // Ưu tiên đưa học sinh trùng khớp hoàn toàn / trùng nhiều thứ hơn lên đầu
    return [...matched].sort((a, b) => {
      const mA = studentScheduleMetaMap.get(a);
      const mB = studentScheduleMetaMap.get(b);
      if (!mA || !mB) return 0;
      if (mA.isExactMatch !== mB.isExactMatch) return mA.isExactMatch ? -1 : 1;
      if (mA.hasAllMatch !== mB.hasAllMatch) return mA.hasAllMatch ? -1 : 1;
      if (mB.matchedWeekdays.length !== mA.matchedWeekdays.length) {
        return mB.matchedWeekdays.length - mA.matchedWeekdays.length;
      }
      return 0;
    });
  }, [baseFilteredStudents, studentWeekdayFilter, scheduleWeekdays.length, studentScheduleMetaMap]);

  // Tìm nhóm học sinh có tên trùng hoặc tương ứng với lịch dạy hiện tại
  const matchingGroupName = useMemo(() => {
    const raw = (editName || '').trim();
    if (!raw) return '';
    const rawNorm = normalizeSearchText(raw);
    const withoutPrefixNorm = normalizeSearchText(raw.replace(/^Nhóm\s*/i, ''));
    const found = studentGradesForFilter.find(g => {
      const gNorm = normalizeSearchText(g);
      return (
        gNorm === rawNorm || 
        gNorm === withoutPrefixNorm || 
        rawNorm.includes(gNorm) || 
        gNorm.includes(withoutPrefixNorm)
      );
    });
    return found || '';
  }, [editName, studentGradesForFilter]);

  const matchingGroupCount = useMemo(() => {
    if (!matchingGroupName) return 0;
    return studentList.filter(s => String(s['KHỐI'] || '').trim() === matchingGroupName).length;
  }, [matchingGroupName, studentList]);

  // Mở modal chọn học sinh
  const handleOpenApplyModal = () => {
    if (currentDates.length === 0) {
      alert("Lịch dạy hiện tại chưa có ngày nào được chọn. Vui lòng chọn các ngày dạy trên lịch trước khi áp dụng cho học sinh!");
      return;
    }
    setShowApplyModal(true);
    setShowConfirmModeDialog(false);
    setStudentSearchTerm('');
    setStudentWeekdayFilter('all');
    // Nếu có nhóm trùng với lịch dạy thì gợi ý lọc nhóm đó trước
    if (matchingGroupName) {
      setStudentFilterGrade(matchingGroupName);
    } else {
      setStudentFilterGrade('');
    }
  };

  // Chọn / bỏ chọn học sinh
  const toggleSelectStudent = (rowIndex?: number) => {
    if (!rowIndex) return;
    setSelectedStudentRowIndices(prev => {
      const next = new Set(prev);
      if (next.has(rowIndex)) {
        next.delete(rowIndex);
      } else {
        next.add(rowIndex);
      }
      return next;
    });
  };

  // Chọn tất cả học sinh đang hiển thị trong bộ lọc
  const handleSelectAllFiltered = () => {
    setSelectedStudentRowIndices(prev => {
      const next = new Set(prev);
      filteredStudents.forEach(s => {
        if (s.rowIndex) next.add(s.rowIndex);
      });
      return next;
    });
  };

  // Bỏ chọn tất cả
  const handleDeselectAll = () => {
    setSelectedStudentRowIndices(new Set());
  };

  // Chọn nhanh học sinh thuộc nhóm tương ứng với lịch
  const handleQuickSelectMatchingGroup = () => {
    if (!matchingGroupName) return;
    setSelectedStudentRowIndices(prev => {
      const next = new Set(prev);
      studentList.forEach(s => {
        if (String(s['KHỐI'] || '').trim() === matchingGroupName && s.rowIndex) {
          next.add(s.rowIndex);
        }
      });
      return next;
    });
  };

  // Sau khi chọn xong học sinh -> Chuyển sang bước hỏi phương thức: "Xóa hết lịch cũ" hay "Thêm vào lịch có sẵn"
  const handleProceedToConfirm = () => {
    if (selectedStudentRowIndices.size === 0) {
      alert("Vui lòng chọn ít nhất một học sinh trong danh sách để áp dụng lịch dạy!");
      return;
    }
    setShowConfirmModeDialog(true);
  };

  // Thực hiện áp dụng lịch dạy:
  // - mode = 'replace': Xóa hết lịch cũ và thay bằng các ngày trong lịch dạy
  // - mode = 'merge': Thêm vào lịch có sẵn, giữ ngày cũ và bổ sung ngày mới (không trùng)
  const executeApplySchedule = async (mode: 'replace' | 'merge') => {
    const selectedStudents = studentList.filter(s => s.rowIndex && selectedStudentRowIndices.has(s.rowIndex));
    if (selectedStudents.length === 0) {
      alert("Chưa chọn học sinh nào!");
      return;
    }

    setApplyingProgress({ 
      current: 0, 
      total: selectedStudents.length, 
      isApplying: true, 
      mode 
    });

    try {
      const sortedScheduleDates = Array.from<string>(
        new Set<string>(currentDates.map(d => cleanDateStr(d)).filter(Boolean))
      ).sort();
      const sortedHolidayDates = Array.from<string>(
        new Set<string>(currentHolidayDates.map(d => cleanDateStr(d)).filter(Boolean))
      ).sort();
      const batchSize = 2;
      let updatedStudentCount = 0;
      let skippedDateStudentsCount = 0;
      let noValidDatesStudentsCount = 0;
      
      for (let i = 0; i < selectedStudents.length; i += batchSize) {
        if (i > 0) {
          await new Promise(r => setTimeout(r, 150));
        }
        const batch = selectedStudents.slice(i, i + batchSize);
        
        await Promise.all(batch.map(async student => {
          const studentStartDate = cleanDateStr(student['NGÀY BẮT ĐẦU']);
          // Không chèn ngày trước ngày học sinh bắt đầu học
          const validScheduleDates = studentStartDate
            ? sortedScheduleDates.filter(d => d >= studentStartDate)
            : sortedScheduleDates;
          const validHolidayDates = studentStartDate
            ? sortedHolidayDates.filter(d => d >= studentStartDate)
            : sortedHolidayDates;

          if (validScheduleDates.length < sortedScheduleDates.length) {
            skippedDateStudentsCount++;
          }

          const { studyDates: currentStudentStudy, holidayDates: currentStudentHolidays } = parseScheduleEntries(student['LỊCH HỌC']);

          let newScheduleStr = '';
          if (mode === 'replace') {
            // Xóa hết lịch cũ: Chỉ thay thế bằng các ngày từ ngày bắt đầu học trở đi
            newScheduleStr = serializeScheduleEntries(validScheduleDates, validHolidayDates);
          } else {
            // Thêm vào lịch có sẵn: Giữ ngày cũ và chỉ gộp thêm ngày từ ngày bắt đầu học trở đi
            if (validScheduleDates.length === 0 && validHolidayDates.length === 0) {
              noValidDatesStudentsCount++;
              return;
            }
            newScheduleStr = serializeScheduleEntries(
              [...currentStudentStudy, ...validScheduleDates],
              [...currentStudentHolidays, ...validHolidayDates]
            );
          }

          if (mode === 'replace' && validScheduleDates.length === 0) {
            noValidDatesStudentsCount++;
          }

          const updatedData: Student = {
            ...student,
            'LỊCH HỌC': newScheduleStr,
            'NGÀY BẮT ĐẦU': studentStartDate
          };

          await apiService.saveStudent('updateData', updatedData, student.rowIndex);
          updatedStudentCount++;
        }));

        setApplyingProgress({
          current: Math.min(i + batchSize, selectedStudents.length),
          total: selectedStudents.length,
          isApplying: true,
          mode
        });
      }

      const modeName = mode === 'replace' ? 'Xóa hết lịch cũ' : 'Thêm vào lịch có sẵn';
      const skipNote = skippedDateStudentsCount > 0
        ? `\n(Đã tự động không chèn các ngày trước ngày bắt đầu học cho ${skippedDateStudentsCount} học sinh${noValidDatesStudentsCount > 0 && mode === 'merge' ? `, trong đó ${noValidDatesStudentsCount} học sinh không có buổi mới nào kể từ ngày bắt đầu` : ''}.)`
        : '';
      alert(`Đã áp dụng thành công lịch dạy "${editName || 'Lịch dạy'}" cho ${updatedStudentCount} học sinh theo phương thức "${modeName}"!${skipNote}`);
      
      setShowConfirmModeDialog(false);
      setShowApplyModal(false);
      setSelectedStudentRowIndices(new Set());
      
      if (onRefresh) {
        await onRefresh();
      }
      
      // Đồng bộ lại danh sách học sinh
      try {
        const refreshed = await apiService.getStudents();
        if (Array.isArray(refreshed)) {
          setStudentList(refreshed);
        }
      } catch (err) {
        console.error("Lỗi làm mới học sinh:", err);
      }
    } catch (error: any) {
      alert("Lỗi khi áp dụng lịch dạy: " + error.message);
    } finally {
      setApplyingProgress(null);
    }
  };

  // =========================================================================
  // TÍNH NĂNG CÁC NGÀY NGHỈ (ĐÁNH DẤU MÀU XÁM & LƯU (YYYY-MM-DD)-Nghỉ)
  // =========================================================================

  // Thống kê theo từng ngày trên toàn hệ thống: nhóm nào & HS nào có lịch dạy/học hoặc đang nghỉ
  const scheduleCoverageByDate = useMemo(() => {
    const map = new Map<
      string,
      {
        activeGroups: TeacherSchedule[];
        holidayGroups: TeacherSchedule[];
        activeStudents: Student[];
        holidayStudents: Student[];
      }
    >();

    const ensureEntry = (dateStr: string) => {
      let entry = map.get(dateStr);
      if (!entry) {
        entry = {
          activeGroups: [],
          holidayGroups: [],
          activeStudents: [],
          holidayStudents: [],
        };
        map.set(dateStr, entry);
      }
      return entry;
    };

    effectiveSchedules.forEach(sched => {
      sched._studyDates.forEach(d => ensureEntry(d).activeGroups.push(sched));
      sched._holidayDates.forEach(d => ensureEntry(d).holidayGroups.push(sched));
    });

    studentList.forEach(st => {
      const { studyDates, holidayDates } = parseScheduleEntries(st['LỊCH HỌC']);
      studyDates.forEach(d => ensureEntry(d).activeStudents.push(st));
      holidayDates.forEach(d => ensureEntry(d).holidayStudents.push(st));
    });

    return map;
  }, [effectiveSchedules, studentList]);

  // Danh sách các ngày nghỉ đang được lưu thực tế trong Datasheet + bộ nhớ đệm
  const savedHolidayDatesFromData = useMemo(() => {
    const set = new Set<string>();
    scheduleCoverageByDate.forEach((info, dateStr) => {
      if (info.holidayGroups.length > 0 || info.holidayStudents.length > 0) {
        set.add(dateStr);
      }
    });
    return Array.from(set).sort();
  }, [scheduleCoverageByDate]);

  const savedGlobalHolidayDates = useMemo(() => {
    return Array.from(new Set([...savedHolidayDatesFromData, ...savedCustomHolidays])).sort();
  }, [savedHolidayDatesFromData, savedCustomHolidays]);

  const savedGlobalHolidaySet = useMemo(() => new Set(savedGlobalHolidayDates), [savedGlobalHolidayDates]);

  useEffect(() => {
    if (!hasUnsavedHolidayEdits) {
      setDraftHolidays(new Set(savedGlobalHolidayDates));
    }
  }, [savedGlobalHolidayDates, hasUnsavedHolidayEdits]);

  const persistCustomHolidays = (dates: string[]) => {
    const cleaned = Array.from(new Set(dates.map(cleanDateStr).filter(Boolean))).sort();
    setSavedCustomHolidays(cleaned);
    try {
      localStorage.setItem(CUSTOM_HOLIDAYS_STORAGE_KEY, JSON.stringify(cleaned));
    } catch (e) {
      console.warn('Không thể lưu danh sách ngày nghỉ cục bộ:', e);
    }
  };

  const toggleDraftHolidayDate = (dateStr: string) => {
    setHasUnsavedHolidayEdits(true);
    setDraftHolidays(prev => {
      const next = new Set(prev);
      if (next.has(dateStr)) next.delete(dateStr);
      else next.add(dateStr);
      return next;
    });
  };

  const sortedDraftHolidays = useMemo(() => Array.from(draftHolidays).sort(), [draftHolidays]);

  // Các ngày từng được lưu là ngày nghỉ nhưng hiện đang được bỏ chọn trên lịch -> sẽ khôi phục thành ngày học
  const pendingRestoreDates = useMemo(
    () => savedGlobalHolidayDates.filter(d => !draftHolidays.has(d)),
    [savedGlobalHolidayDates, draftHolidays]
  );

  // Thực thi lưu/khôi phục ngày nghỉ cho tập hợp nhóm & học sinh xác định
  const applyHolidayMutations = async (options: {
    datesToMarkHoliday: string[];
    datesToRestoreStudy: string[];
    targetSchedules: EffectiveSchedule[];
    targetStudents: Student[];
    addMissingDateAsHoliday: boolean;
    addMissingDateAsStudy: boolean;
    actionLabel: string;
    customHolidaysNext: string[];
  }) => {
    const markSet = new Set(options.datesToMarkHoliday.map(cleanDateStr).filter(Boolean));
    const restoreSet = new Set(options.datesToRestoreStudy.map(cleanDateStr).filter(Boolean));

    const scheduleUpdates: { sched: EffectiveSchedule; newVal: string }[] = [];
    options.targetSchedules.forEach(sched => {
      const parsed = parseScheduleEntries(sched['NGÀY DẠY TRONG THÁNG']);
      const studySet = new Set(parsed.studyDates);
      const holSet = new Set(parsed.holidayDates);
      let changed = false;

      markSet.forEach(d => {
        if (studySet.has(d)) {
          studySet.delete(d);
          holSet.add(d);
          changed = true;
        } else if (options.addMissingDateAsHoliday && !holSet.has(d)) {
          holSet.add(d);
          changed = true;
        }
      });

      restoreSet.forEach(d => {
        if (holSet.has(d)) {
          holSet.delete(d);
          studySet.add(d);
          changed = true;
        } else if (options.addMissingDateAsStudy && !studySet.has(d)) {
          studySet.add(d);
          changed = true;
        }
      });

      if (changed) {
        const serialized = serializeScheduleEntries(Array.from(studySet), Array.from(holSet));
        scheduleUpdates.push({ sched, newVal: serialized });
      }
    });

    const studentUpdates: { student: Student; newVal: string; cleanStart: string }[] = [];
    options.targetStudents.forEach(student => {
      const parsed = parseScheduleEntries(student['LỊCH HỌC']);
      const studySet = new Set(parsed.studyDates);
      const holSet = new Set(parsed.holidayDates);
      const cleanStart = cleanDateStr(student['NGÀY BẮT ĐẦU']);
      let changed = false;

      markSet.forEach(d => {
        if (studySet.has(d)) {
          studySet.delete(d);
          holSet.add(d);
          changed = true;
        } else if (options.addMissingDateAsHoliday && !holSet.has(d) && (!cleanStart || d >= cleanStart)) {
          holSet.add(d);
          changed = true;
        }
      });

      restoreSet.forEach(d => {
        if (holSet.has(d)) {
          holSet.delete(d);
          studySet.add(d);
          changed = true;
        } else if (options.addMissingDateAsStudy && !studySet.has(d) && (!cleanStart || d >= cleanStart)) {
          studySet.add(d);
          changed = true;
        }
      });

      if (changed) {
        const serialized = serializeScheduleEntries(Array.from(studySet), Array.from(holSet));
        studentUpdates.push({ student, newVal: serialized, cleanStart });
      }
    });

    const totalOps = scheduleUpdates.length + studentUpdates.length;
    persistCustomHolidays(options.customHolidaysNext);

    if (totalOps === 0) {
      setHasUnsavedHolidayEdits(false);
      showHolidayToast(
        `Đã lưu lựa chọn ngày nghỉ trên lịch. (Không có nhóm hoặc học sinh nào cần thay đổi lịch trong phạm vi đã chọn.)`,
        'info'
      );
      return;
    }

    const progressDetail = `${scheduleUpdates.length} nhóm + ${studentUpdates.length} học sinh`;
    setApplyingProgress({
      current: 0,
      total: totalOps,
      isApplying: true,
      mode: restoreSet.size > 0 && markSet.size === 0 ? 'restore' : 'holiday',
      label: options.actionLabel,
      detail: progressDetail,
    });

    try {
      let processed = 0;

      const nextLocalSchedules = { ...localGroupSchedules };
      let localChanged = false;
      for (const item of scheduleUpdates) {
        const displayName = item.sched._displayName || item.sched['TÊN NHÓM'] || item.sched['KHỐI'] || '';
        if (displayName) {
          nextLocalSchedules[displayName] = item.newVal;
          localChanged = true;
        }
        const payload = {
          'TÊN NHÓM': displayName,
          'KHỐI': displayName,
          'NGÀY DẠY TRONG THÁNG': item.newVal,
        };
        if (item.sched._realRowIndex) {
          await apiService.saveTeacherSchedule(payload, item.sched._realRowIndex);
        }
        processed++;
        setApplyingProgress({
          current: processed,
          total: totalOps,
          isApplying: true,
          mode: restoreSet.size > 0 && markSet.size === 0 ? 'restore' : 'holiday',
          label: options.actionLabel,
          detail: progressDetail,
        });
      }
      if (localChanged) {
        persistLocalGroupSchedules(nextLocalSchedules);
      }

      const batchSize = 2;
      for (let i = 0; i < studentUpdates.length; i += batchSize) {
        if (i > 0) {
          await new Promise(r => setTimeout(r, 150));
        }
        const batch = studentUpdates.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async item => {
            const updatedStudent: Student = {
              ...item.student,
              'LỊCH HỌC': item.newVal,
              'NGÀY BẮT ĐẦU': item.cleanStart || item.student['NGÀY BẮT ĐẦU'],
            };
            await apiService.saveStudent('updateData', updatedStudent, item.student.rowIndex);
          })
        );
        processed += batch.length;
        setApplyingProgress({
          current: Math.min(processed, totalOps),
          total: totalOps,
          isApplying: true,
          mode: restoreSet.size > 0 && markSet.size === 0 ? 'restore' : 'holiday',
          label: options.actionLabel,
          detail: progressDetail,
        });
      }

      // Cập nhật lạc quan dữ liệu cục bộ
      const schedUpdateMap = new Map<number | string, string>();
      scheduleUpdates.forEach(u => {
        schedUpdateMap.set(u.sched.rowIndex || String(u.sched['TÊN NHÓM'] || u.sched['KHỐI']), u.newVal);
      });
      setSchedules(prev => {
        const next = prev.map(s => {
          const key = s.rowIndex || String(s['TÊN NHÓM'] || s['KHỐI']);
          return schedUpdateMap.has(key)
            ? { ...s, 'NGÀY DẠY TRONG THÁNG': schedUpdateMap.get(key)! }
            : s;
        });
        apiService.setCachedData(undefined, next);
        return next;
      });

      const stuUpdateMap = new Map<number, string>();
      studentUpdates.forEach(u => {
        if (u.student.rowIndex) stuUpdateMap.set(u.student.rowIndex, u.newVal);
      });
      setStudentList(prev => {
        const next = prev.map(st =>
          st.rowIndex && stuUpdateMap.has(st.rowIndex)
            ? { ...st, 'LỊCH HỌC': stuUpdateMap.get(st.rowIndex)! }
            : st
        );
        apiService.setCachedData(next, undefined);
        return next;
      });

      setHasUnsavedHolidayEdits(false);
      showHolidayToast(
        `✓ ${options.actionLabel} thành công: Đã cập nhật ${scheduleUpdates.length} nhóm và ${studentUpdates.length} học sinh.`,
        'success'
      );

      loadSchedules();
      if (onRefresh) {
        await onRefresh();
      }
    } catch (error: any) {
      showHolidayToast('Lỗi khi cập nhật ngày nghỉ: ' + (error?.message || 'Không xác định'), 'error');
    } finally {
      setApplyingProgress(null);
    }
  };

  // Mở xem trước & xác nhận trước khi lưu ngày nghỉ (tránh cập nhật nhầm nhiều ngày/nhóm ngoài ý muốn)
  const handleSaveGlobalHolidays = async () => {
    const marked = Array.from<string>(draftHolidays).sort();
    const restored = savedGlobalHolidayDates.filter(d => !draftHolidays.has(d));

    if (marked.length === 0 && restored.length === 0) {
      showHolidayToast('Vui lòng chọn ít nhất một ngày nghỉ màu xám trên lịch trước khi lưu!', 'info');
      return;
    }

    const markSet = new Set(marked.map(cleanDateStr).filter(Boolean));
    const restoreSet = new Set(restored.map(cleanDateStr).filter(Boolean));
    const newlyMarkedDates = marked.filter(d => !savedGlobalHolidaySet.has(d));

    const groupNames: string[] = [];
    effectiveSchedules.forEach(sched => {
      const hasStudyToMark = sched._studyDates.some(d => markSet.has(d));
      const hasHolToRestore = sched._holidayDates.some(d => restoreSet.has(d));
      if (hasStudyToMark || hasHolToRestore) {
        groupNames.push(formatGroupDisplayName(sched._displayName));
      }
    });

    const byGroup = new Map<string, number>();
    let studentCount = 0;
    studentList.forEach(st => {
      const parsed = parseScheduleEntries(st['LỊCH HỌC']);
      const hasStudyToMark = parsed.studyDates.some(d => markSet.has(d));
      const hasHolToRestore = parsed.holidayDates.some(d => restoreSet.has(d));
      if (hasStudyToMark || hasHolToRestore) {
        studentCount++;
        const gLabel = formatGroupDisplayName(String(st['KHỐI'] || 'Khác'));
        byGroup.set(gLabel, (byGroup.get(gLabel) || 0) + 1);
      }
    });

    if (groupNames.length === 0 && studentCount === 0) {
      persistCustomHolidays(marked);
      setHasUnsavedHolidayEdits(false);
      showHolidayToast(
        'Đã lưu lựa chọn ngày nghỉ trên lịch. (Không có nhóm hoặc học sinh nào cần thay đổi lịch.)',
        'info'
      );
      return;
    }

    setPendingGlobalHolidaySave({
      datesToMark: marked,
      datesToRestore: restored,
      newlyMarkedDates,
      allMarked: marked,
      groupNames,
      studentCount,
      studentCountByGroup: Array.from(byGroup.entries()).sort((a, b) => b[1] - a[1]),
    });
  };

  const confirmSaveGlobalHolidays = async () => {
    if (!pendingGlobalHolidaySave) return;
    const payload = pendingGlobalHolidaySave;
    setPendingGlobalHolidaySave(null);

    await applyHolidayMutations({
      datesToMarkHoliday: payload.datesToMark,
      datesToRestoreStudy: payload.datesToRestore,
      targetSchedules: effectiveSchedules,
      targetStudents: studentList,
      addMissingDateAsHoliday: false,
      addMissingDateAsStudy: false,
      actionLabel:
        payload.datesToRestore.length > 0 && payload.newlyMarkedDates.length === 0
          ? 'Khôi phục ngày học'
          : 'Lưu ngày nghỉ',
      customHolidaysNext: payload.allMarked,
    });
  };

  // Khôi phục nhanh 1 ngày nghỉ đã lưu thành ngày học lại trên toàn bộ nhóm & HS bị ảnh hưởng
  const handleQuickRestoreSingleHoliday = async (dateStr: string) => {
    const nextDraft = new Set(draftHolidays);
    nextDraft.delete(dateStr);
    setDraftHolidays(nextDraft);

    await applyHolidayMutations({
      datesToMarkHoliday: [],
      datesToRestoreStudy: [dateStr],
      targetSchedules: effectiveSchedules,
      targetStudents: studentList,
      addMissingDateAsHoliday: false,
      addMissingDateAsStudy: false,
      actionLabel: `Chuyển ${formatDateVN(dateStr)} thành ngày học`,
      customHolidaysNext: savedCustomHolidays.filter(d => d !== dateStr),
    });
  };

  // Mở modal áp dụng ngày nghỉ / chỉnh thành ngày học cho từng nhóm hoặc từng HS cụ thể
  const handleOpenHolidayApplyModal = (presetDates?: string[]) => {
    const candidateDates =
      presetDates && presetDates.length > 0
        ? presetDates
        : sortedDraftHolidays.length > 0
        ? sortedDraftHolidays
        : savedGlobalHolidayDates;

    if (candidateDates.length === 0) {
      showHolidayToast('Hãy bấm chọn ít nhất một ngày trên lịch ngày nghỉ để áp dụng cho nhóm hoặc học sinh!', 'info');
      return;
    }

    setHolidayTargetDates(new Set(candidateDates));
    setSelectedHolidayGroupIds(new Set());
    setSelectedHolidayStudentRows(new Set());
    setHolidayModalSearch('');
    setHolidayModalGradeFilter('');
    setHolidayModalTab('group');
    setShowHolidayApplyModal(true);
  };

  // Helper khớp tên nhóm lịch dạy với tên nhóm của học sinh
  const doesStudentBelongToSchedule = (student: Student, sched: TeacherSchedule): boolean => {
    const stGroup = normalizeSearchText(student['KHỐI']);
    if (!stGroup) return false;
    const sName = String(sched['TÊN NHÓM'] || sched['KHỐI'] || '').trim();
    const sNameNorm = normalizeSearchText(sName);
    const sNoPrefix = normalizeSearchText(sName.replace(/^Nhóm\s*/i, ''));
    const stNoPrefix = normalizeSearchText(String(student['KHỐI'] || '').replace(/^Nhóm\s*/i, ''));
    return (
      stGroup === sNameNorm ||
      stGroup === sNoPrefix ||
      stNoPrefix === sNameNorm ||
      stNoPrefix === sNoPrefix
    );
  };

  const holidayModalFilteredStudents = useMemo(() => {
    return studentList.filter(s => {
      const matchSearch = matchStudentSearch(s, holidayModalSearch);
      const matchGrade = !holidayModalGradeFilter || String(s['KHỐI'] || '').trim() === holidayModalGradeFilter;
      return matchSearch && matchGrade;
    });
  }, [studentList, holidayModalSearch, holidayModalGradeFilter]);

  const executeTargetedHolidayAction = async (action: 'mark_holiday' | 'restore_study') => {
    const chosenDates = Array.from<string>(holidayTargetDates).sort();
    if (chosenDates.length === 0) {
      showHolidayToast('Vui lòng chọn ít nhất 1 ngày để thực hiện!', 'info');
      return;
    }

    const chosenGroups = effectiveSchedules.filter(s => selectedHolidayGroupIds.has(s._id));

    const targetedStudentSet = new Set<Student>();
    studentList.forEach(s => {
      if (s.rowIndex && selectedHolidayStudentRows.has(s.rowIndex)) {
        targetedStudentSet.add(s);
      }
      if (applyHolidayToGroupStudents && chosenGroups.some(g => doesStudentBelongToSchedule(s, g))) {
        targetedStudentSet.add(s);
      }
    });

    const targetedStudents = Array.from(targetedStudentSet);
    if (chosenGroups.length === 0 && targetedStudents.length === 0) {
      showHolidayToast('Vui lòng chọn ít nhất 1 nhóm hoặc 1 học sinh cụ thể!', 'info');
      return;
    }

    setShowHolidayApplyModal(false);

    if (action === 'mark_holiday') {
      const nextDraft = new Set(draftHolidays);
      chosenDates.forEach(d => nextDraft.add(d));
      setDraftHolidays(nextDraft);

      await applyHolidayMutations({
        datesToMarkHoliday: chosenDates,
        datesToRestoreStudy: [],
        targetSchedules: chosenGroups,
        targetStudents: targetedStudents,
        addMissingDateAsHoliday: true,
        addMissingDateAsStudy: false,
        actionLabel: `Áp dụng ngày nghỉ (${chosenDates.map(formatHolidayToken).slice(0, 2).join(', ')}${chosenDates.length > 2 ? '...' : ''})`,
        customHolidaysNext: Array.from<string>(new Set<string>([...savedCustomHolidays, ...chosenDates])).sort(),
      });
    } else {
      await applyHolidayMutations({
        datesToMarkHoliday: [],
        datesToRestoreStudy: chosenDates,
        targetSchedules: chosenGroups,
        targetStudents: targetedStudents,
        addMissingDateAsHoliday: false,
        addMissingDateAsStudy: true,
        actionLabel: `Chỉnh lại thành Ngày học (${chosenDates.map(formatDateVN).slice(0, 2).join(', ')}${chosenDates.length > 2 ? '...' : ''})`,
        customHolidaysNext: savedCustomHolidays,
      });
    }
  };

  // Render lịch tương tác
  const renderCalendar = (
    currentViewDate: Date, 
    selectedDatesList: string[], 
    onToggle: (d: string) => void,
    holidayDatesList: string[] = [],
    restorePreviewList: string[] = []
  ) => {
    const year = currentViewDate.getFullYear();
    const month = currentViewDate.getMonth();
    const days = daysInMonth(year, month);
    const startDay = firstDayOfMonth(year, month);
    const todayStr = cleanDateStr(new Date());

    const cells = [];
    for (let i = 0; i < startDay; i++) {
      cells.push(<div key={`pad-${i}`} className="h-11 sm:h-12 border-transparent"></div>);
    }

    for (let day = 1; day <= days; day++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const isHoliday = holidayDatesList.includes(dateStr);
      const isRestorePreview = !isHoliday && restorePreviewList.includes(dateStr);
      const isSelected = !isHoliday && selectedDatesList.includes(dateStr);
      const isToday = dateStr === todayStr;

      cells.push(
        <button
          key={day}
          type="button"
          onClick={() => onToggle(dateStr)}
          title={
            isHoliday
              ? `Ngày nghỉ: (${dateStr})-Nghỉ`
              : isRestorePreview
              ? `Sẽ khôi phục ${formatDateVN(dateStr)} thành ngày học`
              : undefined
          }
          className={`h-11 sm:h-12 border rounded-xl flex flex-col items-center justify-center text-xs transition-all transform active:scale-95 relative touch-manipulation cursor-pointer ${
            isHoliday
              ? 'bg-gray-500 border-gray-600 text-white shadow-md font-black ring-2 ring-gray-200'
              : isRestorePreview
              ? 'bg-emerald-50 border-2 border-dashed border-emerald-500 text-emerald-800 font-black'
              : isSelected 
              ? 'bg-blue-600 border-blue-700 text-white shadow-md font-black ring-2 ring-blue-200' 
              : 'bg-white border-gray-200/80 hover:border-blue-300 hover:bg-blue-50/50 text-gray-700 font-semibold'
          } ${isToday && !isSelected && !isHoliday && !isRestorePreview ? 'border-amber-400 border-2 text-amber-900 bg-amber-50/30' : ''}`}
        >
          <span className="text-[13px] sm:text-sm leading-none">{day}</span>
          {isHoliday && (
            <span className="text-[7px] sm:text-[8px] uppercase tracking-wider font-bold text-gray-100 mt-0.5 leading-none">Nghỉ</span>
          )}
          {isRestorePreview && (
            <span className="text-[7px] uppercase tracking-tight font-black text-emerald-700 mt-0.5 leading-none">Học lại</span>
          )}
          {isSelected && (
            <span className="text-[7px] sm:text-[8px] uppercase tracking-wider font-bold text-blue-100 mt-0.5 leading-none">Dạy</span>
          )}
          {isToday && !isSelected && !isHoliday && !isRestorePreview && (
            <span className="text-[6.5px] sm:text-[7px] text-amber-600 font-bold uppercase mt-0.5 leading-none">Nay</span>
          )}
        </button>
      );
    }
    return cells;
  };

  return (
    <div className="space-y-4 sm:space-y-6 animate-fadeIn pb-10 sm:pb-12">
      {/* Thẻ chính */}
      <div className="bg-white p-4 sm:p-6 md:p-7 rounded-2xl shadow-lg sm:shadow-xl border border-blue-100/80">
        
        {/* Tiêu đề & Nút chuyển đổi chế độ */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4 pb-4 sm:pb-5 border-b border-gray-100 mb-4 sm:mb-6">
          <h2 className="text-lg sm:text-xl font-black text-blue-900 uppercase flex items-center gap-2.5">
            <span className="w-2 h-7 sm:w-2.5 sm:h-8 bg-blue-600 rounded-full shrink-0"></span>
            <span className="leading-tight">Lịch dạy của giáo viên</span>
          </h2>

          <div className="grid grid-cols-3 sm:inline-flex items-stretch gap-1 bg-slate-100 p-1 rounded-xl border border-gray-200 w-full md:w-auto">
            <button
              type="button"
              id="btn-tab-list-schedule"
              onClick={() => setActiveMode('list')}
              className={`min-h-[40px] px-2 sm:px-3.5 py-2 rounded-lg text-[10px] sm:text-xs font-black uppercase transition-all flex items-center justify-center gap-1 sm:gap-1.5 cursor-pointer whitespace-nowrap touch-manipulation ${
                activeMode === 'list'
                  ? 'bg-white text-blue-900 shadow-sm'
                  : 'text-gray-500 hover:text-blue-800'
              }`}
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M4 6h16M4 10h16M4 14h16M4 18h16" />
              </svg>
              <span>Lịch dạy ({effectiveSchedules.length})</span>
            </button>
            <button
              type="button"
              id="btn-tab-create-schedule"
              onClick={() => setActiveMode('create')}
              className={`min-h-[40px] px-2 sm:px-3.5 py-2 rounded-lg text-[10px] sm:text-xs font-black uppercase transition-all flex items-center justify-center gap-1 sm:gap-1.5 cursor-pointer whitespace-nowrap touch-manipulation ${
                activeMode === 'create'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-blue-700 hover:bg-blue-50'
              }`}
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
              </svg>
              <span className="sm:hidden">Tạo mới</span>
              <span className="hidden sm:inline">Tạo lịch mới</span>
            </button>
            <button
              type="button"
              id="btn-jump-holiday-calendar"
              onClick={() => {
                document.getElementById('section-holiday-calendar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="min-h-[40px] px-2 sm:px-3.5 py-2 rounded-lg text-[10px] sm:text-xs font-black uppercase transition-all flex items-center justify-center gap-1 sm:gap-1.5 cursor-pointer text-gray-700 bg-gray-200/70 hover:bg-gray-600 hover:text-white whitespace-nowrap touch-manipulation"
              title="Đi tới quyển lịch nghỉ ở bên dưới"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.3} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              <span>Nghỉ ({savedGlobalHolidayDates.length}) ↓</span>
            </button>
          </div>
        </div>

        {/* ============================================================ */}
        {/* CHẾ ĐỘ 1: TẠO LỊCH DẠY MỚI                                   */}
        {/* ============================================================ */}
        {activeMode === 'create' && (
          <div className="space-y-4 sm:space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
              {/* Khối điều khiển trái (trên desktop) */}
              <div className="lg:col-span-5 xl:col-span-4 space-y-4">
                <div className="bg-blue-50/70 border border-blue-100 rounded-2xl p-3.5 sm:p-4 space-y-2">
                  <label htmlFor="input-new-schedule-name" className="block text-[11px] font-black text-blue-900 uppercase tracking-wider">
                    Tên lịch dạy <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="input-new-schedule-name"
                    type="text"
                    value={newScheduleName}
                    onChange={(e) => setNewScheduleName(e.target.value)}
                    placeholder="Ví dụ: Toán 6, Toán 8 (T2 ĐS)..."
                    className="w-full min-h-[44px] px-3.5 py-2.5 border border-blue-200 rounded-xl font-bold text-gray-800 bg-white outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs text-sm"
                  />
                </div>

                {/* Phím chọn nhanh */}
                <div className="bg-slate-50 border border-gray-200/80 rounded-2xl p-3.5 space-y-2.5">
                  <span className="text-[10px] font-black text-gray-500 uppercase tracking-wider block">
                    Chọn nhanh tháng {newViewDate.getMonth() + 1}
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => addDaysByWeekdays(newViewDate, [1, 3, 5], setNewDates)}
                      className="min-h-[42px] py-2 px-3 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold transition-all active:scale-95 cursor-pointer touch-manipulation"
                    >
                      + T2, 4, 6
                    </button>
                    <button
                      type="button"
                      onClick={() => addDaysByWeekdays(newViewDate, [2, 4, 6], setNewDates)}
                      className="min-h-[42px] py-2 px-3 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold transition-all active:scale-95 cursor-pointer touch-manipulation"
                    >
                      + T3, 5, 7
                    </button>
                  </div>
                  {newDates.length > 0 && (
                    <button
                      type="button"
                      onClick={() => clearCurrentMonthDates(newViewDate, setNewDates)}
                      className="w-full min-h-[34px] py-1.5 text-center text-[11px] font-bold text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                    >
                      Xóa các ngày trong Tháng {newViewDate.getMonth() + 1}
                    </button>
                  )}
                </div>

                {/* Tóm tắt ngày đã chọn */}
                <div className="bg-slate-50 p-3.5 sm:p-4 rounded-2xl border border-gray-200/80 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-black text-gray-600 uppercase">Ngày dạy dự kiến</span>
                    <span className="px-2.5 py-0.5 bg-blue-100 text-blue-800 rounded-lg text-xs font-black">
                      {newDates.length} buổi
                    </span>
                  </div>

                  {newDates.length > 0 ? (
                    <div className="max-h-32 overflow-y-auto pr-1 flex flex-wrap gap-1.5">
                      {newDates.map(dateStr => (
                        <span 
                          key={dateStr}
                          className="inline-flex items-center gap-1 text-[10px] font-bold bg-white border border-blue-200 text-blue-800 px-2 py-1 rounded-md shadow-2xs"
                        >
                          {formatDateVN(dateStr)}
                          <button
                            type="button"
                            onClick={() => toggleNewDate(dateStr)}
                            className="text-gray-400 hover:text-red-500 font-black ml-0.5 cursor-pointer"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-gray-400 italic">
                      Chưa chọn ngày nào.
                    </p>
                  )}
                </div>

                {/* Nút hành động */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
                  <button
                    id="btn-save-new-schedule"
                    type="button"
                    onClick={handleCreateNewSchedule}
                    disabled={loading || !newScheduleName.trim()}
                    className={`w-full min-h-[48px] py-3.5 px-4 rounded-xl text-sm font-black shadow-md transition-all active:scale-95 flex items-center justify-center gap-2 touch-manipulation ${
                      newScheduleName.trim() && !loading 
                        ? 'bg-blue-600 text-white hover:bg-blue-700 cursor-pointer' 
                        : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                    }`}
                  >
                    {loading ? (
                      <span className="flex items-center gap-2">
                        <span className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></span>
                        ĐANG LƯU...
                      </span>
                    ) : (
                      <>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                        </svg>
                        LƯU LỊCH DẠY MỚI
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveMode('list')}
                    className="w-full min-h-[44px] py-2.5 px-4 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-bold text-gray-600 text-center transition-colors cursor-pointer touch-manipulation"
                  >
                    Quay lại danh sách
                  </button>
                </div>
              </div>

              {/* Lịch chọn ngày dự kiến */}
              <div className="lg:col-span-7 xl:col-span-8">
                <div className="border border-gray-200/80 rounded-2xl sm:rounded-3xl p-3 sm:p-5 md:p-6 bg-slate-50 shadow-inner">
                  <div className="flex justify-between items-center mb-3.5 sm:mb-5">
                    <button 
                      type="button"
                      onClick={() => setNewViewDate(new Date(newViewDate.getFullYear(), newViewDate.getMonth() - 1))}
                      className="w-10 h-10 sm:w-11 sm:h-11 flex items-center justify-center bg-white/80 hover:bg-white rounded-full transition-all shadow-xs border border-gray-200/60 active:scale-90 cursor-pointer touch-manipulation"
                      title="Tháng trước"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-blue-900" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M15 19l-7-7 7-7" />
                      </svg>
                    </button>
                    <div className="text-center px-2">
                      <div className="font-black text-blue-900 uppercase tracking-wider text-sm sm:text-base">
                        Tháng {newViewDate.getMonth() + 1}, {newViewDate.getFullYear()}
                      </div>
                      <span className="text-[10px] text-gray-400 font-bold uppercase">Bấm ngày để chọn buổi dạy</span>
                    </div>
                    <button 
                      type="button"
                      onClick={() => setNewViewDate(new Date(newViewDate.getFullYear(), newViewDate.getMonth() + 1))}
                      className="w-10 h-10 sm:w-11 sm:h-11 flex items-center justify-center bg-white/80 hover:bg-white rounded-full transition-all shadow-xs border border-gray-200/60 active:scale-90 cursor-pointer touch-manipulation"
                      title="Tháng sau"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-blue-900" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                  </div>
                  
                  <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center mb-2 sm:mb-3">
                    {['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'].map(d => (
                      <div key={d} className="text-[10px] font-black text-gray-400 uppercase">{d}</div>
                    ))}
                  </div>
                  
                  <div className="grid grid-cols-7 gap-1 sm:gap-2">
                    {renderCalendar(newViewDate, newDates, toggleNewDate)}
                  </div>
                  
                  <div className="mt-4 sm:mt-5 flex flex-wrap items-center justify-between gap-2.5 text-[10px] font-bold text-gray-500 uppercase pt-3.5 border-t border-gray-200">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="flex items-center gap-1.5">
                        <div className="w-3 h-3 bg-blue-600 rounded"></div> Buổi dạy
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="w-3 h-3 bg-white border border-gray-300 rounded"></div> Không học
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="w-3 h-3 bg-amber-50 border border-amber-400 rounded"></div> Hôm nay
                      </div>
                    </div>
                    <span className="text-blue-700 font-black">Đã chọn {newDates.length} ngày</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* CHẾ ĐỘ 2: DANH SÁCH & CHỈNH SỬA LỊCH HIỆN CÓ                 */}
        {/* ============================================================ */}
        {activeMode === 'list' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
            {/* Trên mobile: Chọn lịch ở đầu -> Lịch bấm ngay dưới -> Công cụ & Nút lưu */}
            {/* Trên desktop: Cột trái điều khiển (5/4) | Cột phải lịch (7/8) */}
            <div className="lg:col-span-5 xl:col-span-4 space-y-3.5 sm:space-y-4">
              {/* Khối 1: Chọn lịch & Tên lịch dạy */}
              <div className="bg-slate-50/90 border border-gray-200/80 rounded-2xl p-3.5 sm:p-4 space-y-3">
                {hasEmptyTeacherSheetRows && (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-medium text-amber-900 leading-relaxed">
                    <strong>Lưu ý:</strong> Sheet Lịch dạy giáo viên đang trả về dòng trống (thiếu tiêu đề cột). Vui lòng kiểm tra lại dòng tiêu đề (<code className="font-bold">KHỐI</code> / <code className="font-bold">TÊN NHÓM</code>, <code className="font-bold">NGÀY DẠY TRONG THÁNG</code>) trên Google Sheet.
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="select-schedule-item" className="block text-[11px] font-black text-gray-500 uppercase tracking-wider">
                        Lịch dạy
                      </label>
                      <button
                        type="button"
                        onClick={() => setActiveMode('create')}
                        className="text-[11px] font-bold text-blue-600 hover:text-blue-800 cursor-pointer"
                      >
                        + Thêm mới
                      </button>
                    </div>
                    <div className="relative">
                      <select
                        id="select-schedule-item"
                        value={currentSelectedSchedule?._id || ''}
                        onChange={(e) => setSelectedScheduleId(e.target.value)}
                        disabled={effectiveSchedules.length === 0}
                        className="w-full min-h-[44px] appearance-none px-3.5 py-2.5 pr-10 border border-gray-300 rounded-xl font-bold text-gray-800 bg-white outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-400 shadow-2xs text-sm cursor-pointer disabled:text-gray-400 disabled:cursor-not-allowed"
                      >
                        {effectiveSchedules.length === 0 ? (
                          <option value="">{loading ? 'Đang tải danh sách nhóm...' : '-- Chưa có nhóm nào trong lịch GV --'}</option>
                        ) : (
                          effectiveSchedules.map(s => {
                            const label = formatGroupDisplayName(s._displayName);
                            const holText = s._holidayDates.length > 0 ? `, ${s._holidayDates.length} nghỉ` : '';
                            return (
                              <option key={s._id} value={s._id}>
                                {label} ({s._studyDates.length} buổi{holText})
                              </option>
                            );
                          })
                        )}
                      </select>
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        className="h-4 w-4 text-gray-500 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" />
                      </svg>
                    </div>
                    {currentSelectedSchedule && currentSelectedSchedule._source === 'local' && (
                      <p className="text-[10px] font-bold text-gray-500 mt-1 px-0.5">
                        • Đang dùng lịch mới tạo trên thiết bị
                      </p>
                    )}
                  </div>

                  {selectedScheduleId && (
                    <div>
                      <label htmlFor="input-edit-schedule-name" className="block text-[11px] font-black text-gray-500 uppercase mb-1.5 tracking-wider">
                        Tên lịch dạy
                      </label>
                      <input
                        id="input-edit-schedule-name"
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="Nhập tên lịch dạy..."
                        className="w-full min-h-[44px] px-3.5 py-2.5 border border-gray-300 rounded-xl font-bold text-gray-700 bg-white outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs text-sm"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Khối 2: Tóm tắt lịch (ẩn trên mobile ở vị trí này, hiện gọn bên dưới lịch trên mobile) */}
              <div className="hidden lg:block bg-blue-50/80 p-4 rounded-2xl border border-blue-100 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black text-blue-900 uppercase">Tóm tắt lịch dạy</span>
                  <span className="text-[11px] font-black text-blue-700">
                    {currentDates.length} buổi
                    {currentHolidayDates.length > 0 && (
                      <span className="ml-1 text-gray-600">• {currentHolidayDates.length} nghỉ</span>
                    )}
                  </span>
                </div>
                {currentDates.length > 0 && (
                  <div className="max-h-24 overflow-y-auto pr-1 flex flex-wrap gap-1 pt-0.5">
                    {currentDates.slice(0, 15).map(dateStr => (
                      <span 
                        key={dateStr}
                        className="text-[9px] font-bold bg-white border border-blue-200 text-blue-800 px-1.5 py-0.5 rounded"
                      >
                        {formatDateVN(dateStr)}
                      </span>
                    ))}
                    {currentDates.length > 15 && (
                      <span className="text-[9px] text-blue-600 font-bold self-center">
                        +{currentDates.length - 15} ngày nữa
                      </span>
                    )}
                  </div>
                )}
                {currentHolidayDates.length > 0 && (
                  <div className="pt-2 border-t border-blue-100 space-y-1">
                    <span className="text-[10px] font-black text-gray-600 uppercase block">Ngày nghỉ đã lưu:</span>
                    <div className="max-h-20 overflow-y-auto flex flex-wrap gap-1">
                      {currentHolidayDates.map(d => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => {
                            setCurrentHolidayDates(prev => prev.filter(x => x !== d));
                            setCurrentDates(prev => Array.from(new Set([...prev, d])).sort());
                          }}
                          title="Bấm để chuyển lại thành ngày dạy"
                          className="text-[9px] font-bold bg-gray-600 text-white px-2 py-0.5 rounded hover:bg-emerald-600 transition-colors cursor-pointer"
                        >
                          {formatHolidayToken(d)} ↩
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Khối 3: Công cụ nhanh & Nút lưu (desktop hiển thị tại cột trái) */}
              <div className="hidden lg:block space-y-3.5">
                {selectedScheduleId && (
                  <div className="bg-slate-50 border border-gray-200/80 rounded-2xl p-3.5 space-y-3">
                    <div className="space-y-2">
                      <span className="text-[10px] font-black text-indigo-600 uppercase tracking-wider block">
                        Chọn nhanh tháng {viewDate.getMonth() + 1}
                      </span>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => addDaysByWeekdays(viewDate, [1, 3, 5], setCurrentDates)}
                          className="min-h-[40px] py-2 px-2.5 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl text-[11px] font-bold transition-all active:scale-95 cursor-pointer"
                        >
                          + T2, 4, 6
                        </button>
                        <button
                          type="button"
                          onClick={() => addDaysByWeekdays(viewDate, [2, 4, 6], setCurrentDates)}
                          className="min-h-[40px] py-2 px-2.5 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl text-[11px] font-bold transition-all active:scale-95 cursor-pointer"
                        >
                          + T3, 5, 7
                        </button>
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-gray-200/80 space-y-2">
                      <span className="text-[10px] font-black text-rose-500 uppercase tracking-wider block">
                        Xóa nhanh lịch nhóm
                      </span>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          id="btn-clear-all-study"
                          type="button"
                          disabled={loading || clearCounts.allStudy === 0}
                          onClick={() => setPendingClearAction('all_study')}
                          className={`min-h-[46px] py-2 px-2 rounded-xl text-[11px] font-bold border transition-all text-center leading-tight ${
                            !loading && clearCounts.allStudy > 0
                              ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200 cursor-pointer active:scale-95'
                              : 'bg-white text-gray-300 border-gray-100 cursor-not-allowed'
                          }`}
                        >
                          Xóa hết lịch dạy
                          <span className="block text-[9px] opacity-80 mt-0.5">({clearCounts.allStudy} buổi)</span>
                        </button>
                        <button
                          id="btn-clear-from-today"
                          type="button"
                          disabled={loading || clearCounts.fromToday === 0}
                          onClick={() => setPendingClearAction('from_today')}
                          className={`min-h-[46px] py-2 px-2 rounded-xl text-[11px] font-bold border transition-all text-center leading-tight ${
                            !loading && clearCounts.fromToday > 0
                              ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200 cursor-pointer active:scale-95'
                              : 'bg-white text-gray-300 border-gray-100 cursor-not-allowed'
                          }`}
                        >
                          Xóa từ hôm nay
                          <span className="block text-[9px] opacity-80 mt-0.5">({clearCounts.fromToday} buổi)</span>
                        </button>
                        <button
                          id="btn-clear-up-to-today"
                          type="button"
                          disabled={loading || clearCounts.upToToday === 0}
                          onClick={() => setPendingClearAction('up_to_today')}
                          className={`min-h-[46px] py-2 px-2 rounded-xl text-[11px] font-bold border transition-all text-center leading-tight ${
                            !loading && clearCounts.upToToday > 0
                              ? 'bg-orange-50 hover:bg-orange-100 text-orange-800 border-orange-200 cursor-pointer active:scale-95'
                              : 'bg-white text-gray-300 border-gray-100 cursor-not-allowed'
                          }`}
                        >
                          Xóa từ trước đến nay
                          <span className="block text-[9px] opacity-80 mt-0.5">({clearCounts.upToToday} buổi)</span>
                        </button>
                        <button
                          id="btn-clear-all-holidays"
                          type="button"
                          disabled={loading || clearCounts.allHolidays === 0}
                          onClick={() => setPendingClearAction('all_holidays')}
                          className={`min-h-[46px] py-2 px-2 rounded-xl text-[11px] font-bold border transition-all text-center leading-tight ${
                            !loading && clearCounts.allHolidays > 0
                              ? 'bg-gray-100 hover:bg-gray-200 text-gray-800 border-gray-300 cursor-pointer active:scale-95'
                              : 'bg-white text-gray-300 border-gray-100 cursor-not-allowed'
                          }`}
                        >
                          Xóa hết ngày nghỉ
                          <span className="block text-[9px] opacity-80 mt-0.5">({clearCounts.allHolidays} ngày)</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {scheduleNotice && (
                  <div
                    className={`p-3 rounded-xl border text-[11px] font-bold flex items-center justify-between gap-2 ${
                      scheduleNotice.type === 'success'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-blue-50 text-blue-800 border-blue-200'
                    }`}
                  >
                    <span>{scheduleNotice.text}</span>
                    <button
                      type="button"
                      onClick={() => setScheduleNotice(null)}
                      className="opacity-60 hover:opacity-100 px-1 cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                )}

                <div className="space-y-2.5">
                  <button
                    id="btn-update-schedule"
                    type="button"
                    onClick={handleUpdateSchedule}
                    disabled={loading || !selectedScheduleId}
                    className={`w-full min-h-[48px] py-3.5 px-4 rounded-xl text-sm font-black shadow-md transition-all active:scale-95 flex items-center justify-center gap-2 ${
                      selectedScheduleId && !loading 
                        ? 'bg-blue-700 text-white hover:bg-blue-800 cursor-pointer' 
                        : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                    }`}
                  >
                    {loading ? (
                      <span className="flex items-center gap-2">
                        <span className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></span>
                        ĐANG LƯU...
                      </span>
                    ) : (
                      <>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                        </svg>
                        CẬP NHẬT LỊCH DẠY
                      </>
                    )}
                  </button>

                  <button
                    id="btn-open-apply-students-modal"
                    type="button"
                    onClick={handleOpenApplyModal}
                    disabled={loading || !selectedScheduleId || currentDates.length === 0}
                    className={`w-full min-h-[48px] py-3.5 px-4 rounded-xl text-sm font-black shadow-md transition-all active:scale-95 flex items-center justify-center gap-2 border ${
                      selectedScheduleId && currentDates.length > 0 && !loading
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-500 shadow-emerald-100 cursor-pointer'
                        : 'bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed'
                    }`}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                    </svg>
                    ÁP DỤNG CHO HỌC SINH ({currentDates.length})
                  </button>
                </div>
              </div>
            </div>

            {/* Cột phải (Desktop) / Ngay dưới dropdown (Mobile): Lịch dạy */}
            <div className="lg:col-span-7 xl:col-span-8 space-y-3.5 sm:space-y-4">
              <div className="border border-gray-200/80 rounded-2xl sm:rounded-3xl p-3 sm:p-5 md:p-6 bg-slate-50 shadow-inner">
                <div className="flex justify-between items-center mb-3.5 sm:mb-5">
                  <button 
                    type="button"
                    onClick={() => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() - 1))}
                    className="w-10 h-10 sm:w-11 sm:h-11 flex items-center justify-center bg-white/80 hover:bg-white rounded-full transition-all shadow-xs border border-gray-200/60 active:scale-90 cursor-pointer touch-manipulation"
                    title="Tháng trước"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-blue-900" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M15 19l-7-7 7-7" />
                    </svg>
                  </button>
                  <div className="text-center px-2">
                    <div className="font-black text-blue-900 uppercase tracking-wider text-sm sm:text-base">
                      Tháng {viewDate.getMonth() + 1}, {viewDate.getFullYear()}
                    </div>
                    <span className="text-[10px] text-gray-400 font-bold uppercase">
                      Bấm ngày để thêm / bỏ buổi dạy
                    </span>
                  </div>
                  <button 
                    type="button"
                    onClick={() => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() + 1))}
                    className="w-10 h-10 sm:w-11 sm:h-11 flex items-center justify-center bg-white/80 hover:bg-white rounded-full transition-all shadow-xs border border-gray-200/60 active:scale-90 cursor-pointer touch-manipulation"
                    title="Tháng sau"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-blue-900" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                </div>
                
                <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center mb-2 sm:mb-3">
                  {['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'].map(d => (
                    <div key={d} className="text-[10px] font-black text-gray-400 uppercase">{d}</div>
                  ))}
                </div>
                
                <div className="grid grid-cols-7 gap-1 sm:gap-2">
                  {renderCalendar(viewDate, currentDates, toggleEditDate)}
                </div>
                
                <div className="mt-4 sm:mt-5 flex flex-wrap items-center justify-between gap-2.5 text-[10px] font-bold text-gray-500 uppercase pt-3.5 border-t border-gray-200">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1.5">
                      <div className="w-3 h-3 bg-blue-600 rounded"></div> Buổi dạy
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="w-3 h-3 bg-white border border-gray-300 rounded"></div> Không học
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="w-3 h-3 bg-amber-50 border border-amber-400 rounded"></div> Hôm nay
                    </div>
                  </div>
                  <span className="text-blue-700 font-black">
                    Tổng {currentDates.length} buổi dạy
                  </span>
                </div>
              </div>

              {/* Chỉ trên Mobile/Tablet (< lg): Nút lưu & công cụ thao tác nhanh ngay dưới lịch */}
              <div className="lg:hidden space-y-3.5">
                {scheduleNotice && (
                  <div
                    className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
                      scheduleNotice.type === 'success'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-blue-50 text-blue-800 border-blue-200'
                    }`}
                  >
                    <span>{scheduleNotice.text}</span>
                    <button
                      type="button"
                      onClick={() => setScheduleNotice(null)}
                      className="opacity-60 hover:opacity-100 px-1.5 py-0.5 cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                )}

                {/* Nút hành động chính */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handleUpdateSchedule}
                    disabled={loading || !selectedScheduleId}
                    className={`w-full min-h-[50px] py-3.5 px-4 rounded-xl text-sm font-black shadow-md transition-all active:scale-95 flex items-center justify-center gap-2 touch-manipulation ${
                      selectedScheduleId && !loading 
                        ? 'bg-blue-700 text-white hover:bg-blue-800 cursor-pointer' 
                        : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                    }`}
                  >
                    {loading ? (
                      <span className="flex items-center gap-2">
                        <span className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></span>
                        ĐANG LƯU...
                      </span>
                    ) : (
                      <>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                        </svg>
                        CẬP NHẬT LỊCH DẠY
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleOpenApplyModal}
                    disabled={loading || !selectedScheduleId || currentDates.length === 0}
                    className={`w-full min-h-[50px] py-3.5 px-4 rounded-xl text-sm font-black shadow-md transition-all active:scale-95 flex items-center justify-center gap-2 border touch-manipulation ${
                      selectedScheduleId && currentDates.length > 0 && !loading
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-500 cursor-pointer'
                        : 'bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed'
                    }`}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                    </svg>
                    ÁP DỤNG CHO HỌC SINH ({currentDates.length})
                  </button>
                </div>

                {/* Chọn nhanh & Xóa nhanh */}
                {selectedScheduleId && (
                  <div className="bg-slate-50 border border-gray-200/80 rounded-2xl p-3.5 space-y-3">
                    <div className="space-y-2">
                      <span className="text-[10px] font-black text-indigo-600 uppercase tracking-wider block">
                        Chọn nhanh tháng {viewDate.getMonth() + 1}
                      </span>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => addDaysByWeekdays(viewDate, [1, 3, 5], setCurrentDates)}
                          className="min-h-[44px] py-2 px-3 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold transition-all active:scale-95 cursor-pointer touch-manipulation"
                        >
                          + Thứ 2, 4, 6
                        </button>
                        <button
                          type="button"
                          onClick={() => addDaysByWeekdays(viewDate, [2, 4, 6], setCurrentDates)}
                          className="min-h-[44px] py-2 px-3 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold transition-all active:scale-95 cursor-pointer touch-manipulation"
                        >
                          + Thứ 3, 5, 7
                        </button>
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-gray-200/80 space-y-2">
                      <span className="text-[10px] font-black text-rose-500 uppercase tracking-wider block">
                        Xóa nhanh lịch nhóm
                      </span>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={loading || clearCounts.allStudy === 0}
                          onClick={() => setPendingClearAction('all_study')}
                          className={`min-h-[50px] py-2 px-2.5 rounded-xl text-xs font-bold border transition-all text-center leading-tight touch-manipulation ${
                            !loading && clearCounts.allStudy > 0
                              ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200 cursor-pointer active:scale-95'
                              : 'bg-white text-gray-300 border-gray-100 cursor-not-allowed'
                          }`}
                        >
                          Xóa hết lịch dạy
                          <span className="block text-[10px] opacity-80 mt-0.5">({clearCounts.allStudy} buổi)</span>
                        </button>
                        <button
                          type="button"
                          disabled={loading || clearCounts.fromToday === 0}
                          onClick={() => setPendingClearAction('from_today')}
                          className={`min-h-[50px] py-2 px-2.5 rounded-xl text-xs font-bold border transition-all text-center leading-tight touch-manipulation ${
                            !loading && clearCounts.fromToday > 0
                              ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200 cursor-pointer active:scale-95'
                              : 'bg-white text-gray-300 border-gray-100 cursor-not-allowed'
                          }`}
                        >
                          Xóa từ hôm nay
                          <span className="block text-[10px] opacity-80 mt-0.5">({clearCounts.fromToday} buổi)</span>
                        </button>
                        <button
                          type="button"
                          disabled={loading || clearCounts.upToToday === 0}
                          onClick={() => setPendingClearAction('up_to_today')}
                          className={`min-h-[50px] py-2 px-2.5 rounded-xl text-xs font-bold border transition-all text-center leading-tight touch-manipulation ${
                            !loading && clearCounts.upToToday > 0
                              ? 'bg-orange-50 hover:bg-orange-100 text-orange-800 border-orange-200 cursor-pointer active:scale-95'
                              : 'bg-white text-gray-300 border-gray-100 cursor-not-allowed'
                          }`}
                        >
                          Xóa từ trước đến nay
                          <span className="block text-[10px] opacity-80 mt-0.5">({clearCounts.upToToday} buổi)</span>
                        </button>
                        <button
                          type="button"
                          disabled={loading || clearCounts.allHolidays === 0}
                          onClick={() => setPendingClearAction('all_holidays')}
                          className={`min-h-[50px] py-2 px-2.5 rounded-xl text-xs font-bold border transition-all text-center leading-tight touch-manipulation ${
                            !loading && clearCounts.allHolidays > 0
                              ? 'bg-gray-100 hover:bg-gray-200 text-gray-800 border-gray-300 cursor-pointer active:scale-95'
                              : 'bg-white text-gray-300 border-gray-100 cursor-not-allowed'
                          }`}
                        >
                          Xóa hết ngày nghỉ
                          <span className="block text-[10px] opacity-80 mt-0.5">({clearCounts.allHolidays} ngày)</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Tóm tắt gọn trên mobile */}
                <div className="bg-blue-50/80 p-3.5 rounded-2xl border border-blue-100 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-black text-blue-900 uppercase">Tóm tắt lịch dạy</span>
                    <span className="text-[11px] font-black text-blue-700">
                      {currentDates.length} buổi
                      {currentHolidayDates.length > 0 && (
                        <span className="ml-1 text-gray-600">• {currentHolidayDates.length} nghỉ</span>
                      )}
                    </span>
                  </div>
                  {currentDates.length > 0 && (
                    <div className="max-h-24 overflow-y-auto pr-1 flex flex-wrap gap-1 pt-0.5">
                      {currentDates.slice(0, 15).map(dateStr => (
                        <span 
                          key={dateStr}
                          className="text-[10px] font-bold bg-white border border-blue-200 text-blue-800 px-2 py-0.5 rounded"
                        >
                          {formatDateVN(dateStr)}
                        </span>
                      ))}
                      {currentDates.length > 15 && (
                        <span className="text-[10px] text-blue-600 font-bold self-center">
                          +{currentDates.length - 15} ngày nữa
                        </span>
                      )}
                    </div>
                  )}
                  {currentHolidayDates.length > 0 && (
                    <div className="pt-2 border-t border-blue-100 space-y-1.5">
                      <span className="text-[10px] font-black text-gray-600 uppercase block">Ngày nghỉ đã lưu:</span>
                      <div className="max-h-24 overflow-y-auto flex flex-wrap gap-1.5">
                        {currentHolidayDates.map(d => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => {
                              setCurrentHolidayDates(prev => prev.filter(x => x !== d));
                              setCurrentDates(prev => Array.from(new Set([...prev, d])).sort());
                            }}
                            title="Bấm để chuyển lại thành ngày dạy"
                            className="min-h-[30px] text-[10px] font-bold bg-gray-600 text-white px-2.5 py-1 rounded-lg hover:bg-emerald-600 transition-colors cursor-pointer touch-manipulation"
                          >
                            {formatHolidayToken(d)} ↩
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

      </div>

      {/* ============================================================ */}
      {/* QUYỂN LỊCH RIÊNG: CÁC NGÀY NGHỈ (ĐÁNH DẤU MÀU XÁM & LƯU)     */}
      {/* ============================================================ */}
      <div
        id="section-holiday-calendar"
        className="bg-white p-4 sm:p-6 md:p-7 rounded-2xl shadow-lg sm:shadow-xl border border-gray-200 scroll-mt-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 sm:pb-5 border-b border-gray-100 mb-4 sm:mb-6">
          <h2 className="text-lg sm:text-xl font-black text-gray-800 uppercase flex items-center gap-2.5">
            <span className="w-2 h-7 sm:w-2.5 sm:h-8 bg-gray-600 rounded-full shrink-0"></span>
            Các ngày nghỉ
          </h2>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <span className="px-2.5 py-1 bg-gray-100 border border-gray-200 text-gray-700 rounded-lg text-[10px] sm:text-[11px] font-black uppercase whitespace-nowrap">
              Đã lưu: {savedGlobalHolidayDates.length} ngày
            </span>
            {hasUnsavedHolidayEdits && (
              <span className="px-2.5 py-1 bg-amber-100 border border-amber-300 text-amber-900 rounded-lg text-[10px] sm:text-[11px] font-black uppercase whitespace-nowrap">
                Chưa lưu thay đổi
              </span>
            )}
          </div>
        </div>

        <div className="space-y-4 sm:space-y-5">
            {holidayNotice && (
              <div
                className={`p-3 sm:p-3.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
                  holidayNotice.type === 'error'
                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                    : holidayNotice.type === 'info'
                    ? 'bg-blue-50 text-blue-800 border-blue-200'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                }`}
              >
                <span>{holidayNotice.text}</span>
                <button
                  type="button"
                  onClick={() => setHolidayNotice(null)}
                  className="text-current opacity-60 hover:opacity-100 font-black px-1.5 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
              {/* Cột trái (Desktop) / Dưới lịch (Mobile): Danh sách ngày nghỉ, Nút Lưu & Áp dụng */}
              <div className="order-2 lg:order-1 lg:col-span-5 xl:col-span-4 space-y-3.5 sm:space-y-4">
                {/* Nút hành động chính */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
                  <button
                    id="btn-save-global-holidays"
                    type="button"
                    onClick={handleSaveGlobalHolidays}
                    disabled={loading || Boolean(applyingProgress?.isApplying) || (sortedDraftHolidays.length === 0 && pendingRestoreDates.length === 0)}
                    className={`w-full min-h-[48px] py-3.5 px-4 rounded-xl text-sm font-black shadow-md transition-all active:scale-95 flex items-center justify-center gap-2 touch-manipulation ${
                      !loading && !applyingProgress?.isApplying && (sortedDraftHolidays.length > 0 || pendingRestoreDates.length > 0)
                        ? 'bg-gray-700 hover:bg-gray-800 text-white cursor-pointer'
                        : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                    }`}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                    </svg>
                    LƯU NGÀY NGHỈ ({sortedDraftHolidays.length})
                  </button>

                  <button
                    id="btn-apply-holiday-specific"
                    type="button"
                    onClick={() => handleOpenHolidayApplyModal()}
                    disabled={loading || Boolean(applyingProgress?.isApplying) || (sortedDraftHolidays.length === 0 && savedGlobalHolidayDates.length === 0)}
                    className={`w-full min-h-[48px] py-3 px-3 rounded-xl text-xs sm:text-sm font-black shadow-md transition-all active:scale-95 flex items-center justify-center gap-2 border touch-manipulation ${
                      !loading && !applyingProgress?.isApplying && (sortedDraftHolidays.length > 0 || savedGlobalHolidayDates.length > 0)
                        ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-500 cursor-pointer'
                        : 'bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed'
                    }`}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                    ÁP DỤNG CHO NHÓM / HS CỤ THỂ
                  </button>
                </div>

                {/* Ngày nghỉ đang chọn */}
                <div className="bg-gray-50 p-3.5 sm:p-4 rounded-2xl border border-gray-200 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-black text-gray-700 uppercase">Ngày nghỉ đang chọn</span>
                    <span className="px-2 py-0.5 bg-gray-600 text-white rounded-lg text-[11px] font-black">
                      {sortedDraftHolidays.length} ngày
                    </span>
                  </div>

                  {sortedDraftHolidays.length > 0 ? (
                    <div className="max-h-40 overflow-y-auto pr-1 space-y-1.5">
                      {sortedDraftHolidays.map(dateStr => {
                        const info = scheduleCoverageByDate.get(dateStr);
                        const groupCount = (info?.activeGroups.length || 0) + (info?.holidayGroups.length || 0);
                        const studentCount = (info?.activeStudents.length || 0) + (info?.holidayStudents.length || 0);
                        const alreadySaved = savedGlobalHolidaySet.has(dateStr);
                        return (
                          <div
                            key={dateStr}
                            className="flex items-center justify-between gap-2 bg-white border border-gray-200 rounded-xl px-3 py-2 shadow-2xs"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                <span className="text-xs font-black text-gray-800">{formatDateVN(dateStr)}</span>
                                <span className="text-[10px] font-mono text-gray-500">({dateStr})-Nghỉ</span>
                              </div>
                              <div className="text-[10px] text-gray-500 font-medium">
                                {groupCount} nhóm • {studentCount} HS có lịch
                                {alreadySaved && <span className="ml-1.5 text-emerald-700 font-bold">• Đã lưu</span>}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => toggleDraftHolidayDate(dateStr)}
                              title="Bỏ đánh dấu ngày nghỉ (nếu đã lưu sẽ chuyển lại thành ngày học khi bấm Lưu)"
                              className="w-8 h-8 flex items-center justify-center text-xs font-black text-gray-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer shrink-0 touch-manipulation"
                            >
                              ✕
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}

                  {pendingRestoreDates.length > 0 && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 space-y-1.5">
                      <span className="text-[10px] font-black text-emerald-800 uppercase block">
                        Sẽ khôi phục thành ngày học ({pendingRestoreDates.length}):
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {pendingRestoreDates.map(d => (
                          <span
                            key={d}
                            className="text-[10px] font-bold bg-white border border-emerald-300 text-emerald-800 px-2 py-0.5 rounded-md"
                          >
                            {formatDateVN(d)} ↩
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Danh sách ngày nghỉ đã lưu (có nút sửa thành ngày học nhanh) */}
                {savedGlobalHolidayDates.length > 0 && (
                  <div className="bg-white border border-gray-200 rounded-2xl p-3.5 sm:p-4 space-y-2.5">
                    <span className="text-[11px] font-black text-gray-600 uppercase tracking-wider block">
                      Các ngày nghỉ đã lưu ({savedGlobalHolidayDates.length})
                    </span>
                    <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
                      {savedGlobalHolidayDates.map(dateStr => {
                        const info = scheduleCoverageByDate.get(dateStr);
                        const holGroups = info?.holidayGroups.length || 0;
                        const holStudents = info?.holidayStudents.length || 0;
                        return (
                          <div
                            key={dateStr}
                            className="p-2.5 rounded-xl bg-slate-50 border border-gray-200 flex flex-col gap-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-xs font-black text-gray-800">{formatDateVN(dateStr)}</span>
                                <span className="ml-1.5 text-[10px] font-mono text-gray-500">({dateStr})-Nghỉ</span>
                              </div>
                              <span className="text-[10px] font-bold text-gray-600 bg-gray-200/80 px-2 py-0.5 rounded-md shrink-0">
                                {holGroups}N • {holStudents}HS
                              </span>
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleOpenHolidayApplyModal([dateStr])}
                                className="min-h-[36px] py-1.5 px-2 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg text-[10px] sm:text-[11px] font-black cursor-pointer transition-colors touch-manipulation"
                              >
                                Chọn nhóm / HS
                              </button>
                              <button
                                type="button"
                                onClick={() => handleQuickRestoreSingleHoliday(dateStr)}
                                className="min-h-[36px] py-1.5 px-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-[10px] sm:text-[11px] font-black cursor-pointer transition-colors touch-manipulation"
                                title="Chỉnh sửa lại ngày nghỉ này thành ngày học bình thường"
                              >
                                ↩ Thành ngày học
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Cột phải (Desktop) / Ở đầu (Mobile): Lịch đánh dấu ngày nghỉ màu xám */}
              <div className="order-1 lg:order-2 lg:col-span-7 xl:col-span-8">
                <div className="border border-gray-200 rounded-2xl sm:rounded-3xl p-3 sm:p-5 md:p-6 bg-slate-50 shadow-inner">
                  <div className="flex justify-between items-center mb-3.5 sm:mb-5">
                    <button
                      type="button"
                      onClick={() => setHolidayViewDate(new Date(holidayViewDate.getFullYear(), holidayViewDate.getMonth() - 1))}
                      className="w-10 h-10 sm:w-11 sm:h-11 flex items-center justify-center bg-white/80 hover:bg-white rounded-full transition-all shadow-xs border border-gray-200/60 active:scale-90 cursor-pointer touch-manipulation"
                      title="Tháng trước"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-gray-800" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M15 19l-7-7 7-7" />
                      </svg>
                    </button>
                    <div className="text-center px-2">
                      <div className="font-black text-gray-900 uppercase tracking-wider text-sm sm:text-base">
                        Tháng {holidayViewDate.getMonth() + 1}, {holidayViewDate.getFullYear()}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setHolidayViewDate(new Date(holidayViewDate.getFullYear(), holidayViewDate.getMonth() + 1))}
                      className="w-10 h-10 sm:w-11 sm:h-11 flex items-center justify-center bg-white/80 hover:bg-white rounded-full transition-all shadow-xs border border-gray-200/60 active:scale-90 cursor-pointer touch-manipulation"
                      title="Tháng sau"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-gray-800" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                  </div>

                  <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center mb-2 sm:mb-3">
                    {['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'].map(d => (
                      <div key={d} className="text-[10px] font-black text-gray-400 uppercase">{d}</div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-1 sm:gap-2">
                    {(() => {
                      const year = holidayViewDate.getFullYear();
                      const month = holidayViewDate.getMonth();
                      const days = daysInMonth(year, month);
                      const startDay = firstDayOfMonth(year, month);
                      const todayStr = cleanDateStr(new Date());
                      const cells = [];

                      for (let i = 0; i < startDay; i++) {
                        cells.push(<div key={`hol-pad-${i}`} className="h-12 sm:h-14 border-transparent"></div>);
                      }

                      for (let day = 1; day <= days; day++) {
                        const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                        const isMarkedHoliday = draftHolidays.has(dateStr);
                        const wasSavedHoliday = savedGlobalHolidaySet.has(dateStr);
                        const isRestorePreview = !isMarkedHoliday && wasSavedHoliday;
                        const isToday = dateStr === todayStr;
                        const info = scheduleCoverageByDate.get(dateStr);
                        const totalGroups = (info?.activeGroups.length || 0) + (info?.holidayGroups.length || 0);
                        const totalStudents = (info?.activeStudents.length || 0) + (info?.holidayStudents.length || 0);

                        cells.push(
                          <button
                            key={day}
                            type="button"
                            onClick={() => toggleDraftHolidayDate(dateStr)}
                            title={
                              isMarkedHoliday
                                ? `Ngày nghỉ: (${dateStr})-Nghỉ (${totalGroups} nhóm, ${totalStudents} HS)`
                                : `${formatDateVN(dateStr)}: ${totalGroups} nhóm, ${totalStudents} HS có lịch`
                            }
                            className={`h-12 sm:h-14 border rounded-xl flex flex-col items-center justify-center text-xs transition-all transform active:scale-95 relative cursor-pointer touch-manipulation px-0.5 ${
                              isMarkedHoliday
                                ? 'bg-gray-500 border-gray-600 text-white shadow-md font-black ring-2 ring-gray-300'
                                : isRestorePreview
                                ? 'bg-emerald-50 border-2 border-dashed border-emerald-500 text-emerald-800 font-black'
                                : totalGroups > 0 || totalStudents > 0
                                ? 'bg-white border-blue-200 hover:border-gray-400 hover:bg-gray-100 text-gray-800 font-bold'
                                : 'bg-white border-gray-200/70 hover:border-gray-300 hover:bg-gray-50 text-gray-600 font-semibold'
                            } ${isToday && !isMarkedHoliday && !isRestorePreview ? 'border-amber-400 border-2 text-amber-900 bg-amber-50/40' : ''}`}
                          >
                            <span className="text-[13px] sm:text-sm leading-none">{day}</span>
                            {isMarkedHoliday ? (
                              <span className="text-[7px] sm:text-[8px] uppercase tracking-wider font-black text-gray-100 mt-1 leading-none">Nghỉ</span>
                            ) : isRestorePreview ? (
                              <span className="text-[7px] sm:text-[8px] uppercase tracking-tight font-black text-emerald-700 mt-1 leading-none">Học lại</span>
                            ) : (totalGroups > 0 || totalStudents > 0) ? (
                              <span className="text-[6.5px] sm:text-[8px] font-bold text-blue-600 mt-1 leading-none tracking-tighter sm:tracking-normal whitespace-nowrap">
                                {totalGroups > 0 ? `${totalGroups}N` : ''}{totalGroups > 0 && totalStudents > 0 ? '•' : ''}{totalStudents > 0 ? `${totalStudents}HS` : ''}
                              </span>
                            ) : isToday ? (
                              <span className="text-[6.5px] sm:text-[7px] text-amber-600 font-bold uppercase mt-1 leading-none">Nay</span>
                            ) : null}
                          </button>
                        );
                      }

                      return cells;
                    })()}
                  </div>

                  <div className="mt-4 sm:mt-5 flex flex-wrap items-center justify-between gap-2.5 text-[10px] font-bold text-gray-500 uppercase pt-3.5 border-t border-gray-200">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="flex items-center gap-1.5">
                        <div className="w-3 h-3 bg-gray-500 rounded"></div> Ngày nghỉ
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="w-3 h-3 bg-emerald-50 border-2 border-dashed border-emerald-500 rounded"></div> Học lại
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="w-3 h-3 bg-white border border-blue-200 rounded"></div> Có lịch
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="w-3 h-3 bg-amber-50 border border-amber-400 rounded"></div> Hôm nay
                      </div>
                    </div>
                    <span className="text-gray-700 font-black">Đang đánh dấu {sortedDraftHolidays.length} ngày nghỉ</span>
                  </div>
                </div>
              </div>
            </div>
        </div>
      </div>

      {/* MODAL 1: CHỌN HỌC SINH ÁP DỤNG LỊCH DẠY */}
      {showApplyModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-blue-100 overflow-hidden my-auto">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-blue-900 to-indigo-900 p-5 sm:p-6 text-white flex justify-between items-center shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-white/10 rounded-xl flex items-center justify-center border border-white/20">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
                  </svg>
                </div>
                <div>
                  <h3 className="font-black text-lg sm:text-xl tracking-tight uppercase">
                    Áp dụng lịch dạy cho học sinh
                  </h3>
                  <p className="text-xs text-blue-200 mt-0.5 font-medium">
                    Lịch: <span className="font-black text-white underline">{editName || 'Lịch dạy'}</span> • Tổng số: <span className="font-black text-white">{currentDates.length} buổi dạy</span>
                    {scheduleWeekdaysLabel && (
                      <> • Thứ: <span className="font-black text-amber-300">{scheduleWeekdaysLabel}</span></>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowApplyModal(false)}
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
              >
                ✕
              </button>
            </div>

            {/* Dải hiển thị danh sách ngày của lịch */}
            <div className="bg-blue-50/80 px-5 py-3 border-b border-blue-100 flex items-center gap-2 overflow-x-auto text-xs shrink-0">
              <span className="font-black text-blue-900 whitespace-nowrap text-[11px] uppercase tracking-wider">
                Các ngày sẽ áp dụng:
              </span>
              <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
                {currentDates.slice(0, 12).map(d => (
                  <span key={d} className="px-2 py-0.5 bg-white border border-blue-200 rounded font-bold text-blue-800 text-[11px] whitespace-nowrap shadow-2xs">
                    {formatDateVN(d)}
                  </span>
                ))}
                {currentDates.length > 12 && (
                  <span className="text-[11px] font-black text-blue-600 bg-blue-100 px-2 py-0.5 rounded whitespace-nowrap">
                    +{currentDates.length - 12} ngày khác
                  </span>
                )}
              </div>
            </div>

            {/* Bộ lọc & Phím chọn nhanh */}
            <div className="p-4 sm:p-5 border-b border-gray-100 bg-slate-50/50 space-y-3 shrink-0">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                {/* Tìm kiếm theo tên */}
                <div className="sm:col-span-7 relative">
                  <input
                    type="text"
                    value={studentSearchTerm}
                    onChange={e => setStudentSearchTerm(e.target.value)}
                    placeholder="Tìm theo tên học sinh, SĐT, lớp (có hoặc không dấu)..."
                    className="w-full pl-10 pr-8 py-2.5 bg-white border border-gray-200 rounded-xl text-sm font-semibold text-gray-800 outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs"
                  />
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-gray-400 absolute left-3.5 top-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                  {studentSearchTerm && (
                    <button
                      type="button"
                      onClick={() => setStudentSearchTerm('')}
                      className="absolute right-3 top-3 text-gray-400 hover:text-gray-600 text-xs font-bold"
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* Hộp chọn nhóm */}
                <div className="sm:col-span-5">
                  <select
                    value={studentFilterGrade}
                    onChange={e => setStudentFilterGrade(e.target.value)}
                    className="w-full py-2.5 px-3 bg-white border border-gray-200 rounded-xl text-sm font-bold text-gray-700 outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs"
                  >
                    <option value="">-- Tất cả các nhóm --</option>
                    {studentGradesForFilter.map(g => (
                      <option key={g} value={g}>
                        Nhóm {g} ({studentList.filter(s => String(s['KHỐI'] || '').trim() === g).length} HS)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Bộ lọc học sinh có thứ học trùng với lịch muốn áp dụng (thuận tiện nối lịch học) */}
              {scheduleWeekdays.length > 0 && (
                <div className="bg-white border border-emerald-200/80 rounded-xl p-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5 shadow-2xs">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-black text-emerald-900 uppercase tracking-wide flex items-center gap-1.5">
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-emerald-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
                      </svg>
                      Lọc thứ trùng lịch:
                    </span>
                    <div className="flex items-center gap-1">
                      {scheduleWeekdays.map(wd => (
                        <span
                          key={wd}
                          className="px-2 py-0.5 bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-md font-black text-[11px]"
                        >
                          {WEEKDAY_SHORT_LABELS[wd]}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setStudentWeekdayFilter('all')}
                      className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer border ${
                        studentWeekdayFilter === 'all'
                          ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                          : 'bg-slate-50 hover:bg-slate-100 text-gray-600 border-gray-200'
                      }`}
                    >
                      Tất cả ({baseFilteredStudents.length})
                    </button>

                    <button
                      type="button"
                      onClick={() => setStudentWeekdayFilter('any')}
                      className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer border ${
                        studentWeekdayFilter === 'any'
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-emerald-50/70 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                      }`}
                    >
                      {scheduleWeekdays.length > 1
                        ? `Có thứ trùng (${weekdayFilterCounts.anyCount})`
                        : `Trùng ${scheduleWeekdaysLabel} (${weekdayFilterCounts.anyCount})`}
                    </button>

                    {scheduleWeekdays.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setStudentWeekdayFilter('all_match')}
                        className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer border ${
                          studentWeekdayFilter === 'all_match'
                            ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
                            : 'bg-teal-50/70 hover:bg-teal-100 text-teal-800 border-teal-200'
                        }`}
                      >
                        Trùng đủ {scheduleWeekdaysLabel} ({weekdayFilterCounts.allMatchCount})
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Thao tác chọn nhanh */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllFiltered}
                    className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg font-bold transition-all cursor-pointer"
                  >
                    Chọn tất cả ({filteredStudents.length})
                  </button>
                  <button
                    type="button"
                    onClick={handleDeselectAll}
                    className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-600 rounded-lg font-bold transition-all cursor-pointer"
                  >
                    Bỏ chọn tất cả
                  </button>
                </div>

                {matchingGroupName && matchingGroupCount > 0 && (
                  <button
                    type="button"
                    onClick={handleQuickSelectMatchingGroup}
                    className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg font-black transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>⚡</span>
                    <span>Chọn học sinh Nhóm {matchingGroupName} ({matchingGroupCount} HS)</span>
                  </button>
                )}
              </div>
            </div>

            {/* Bảng danh sách học sinh */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              {filteredStudents.length === 0 ? (
                <div className="text-center py-12 text-gray-400">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-12 w-12 mx-auto mb-3 text-gray-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <p className="font-bold text-sm">Không tìm thấy học sinh nào phù hợp!</p>
                  <p className="text-xs text-gray-400 mt-1">
                    {studentWeekdayFilter !== 'all' && studentFilterGrade && weekdayFilterCounts.allGroupsAnyCount > 0
                      ? `Không có học sinh trùng thứ trong Nhóm ${studentFilterGrade}, nhưng có ${weekdayFilterCounts.allGroupsAnyCount} học sinh trùng thứ ở tất cả các nhóm.`
                      : 'Vui lòng thử tìm kiếm với từ khóa khác hoặc thay đổi bộ lọc nhóm / thứ học.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 mt-4">
                    {studentFilterGrade && (
                      <button
                        type="button"
                        onClick={() => setStudentFilterGrade('')}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs transition-all cursor-pointer"
                      >
                        Tìm trên tất cả các nhóm
                      </button>
                    )}
                    {studentWeekdayFilter !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setStudentWeekdayFilter('all')}
                        className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
                      >
                        Bỏ lọc thứ trùng
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="border border-gray-200 rounded-2xl overflow-hidden shadow-2xs">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-gray-50 border-b border-gray-200 text-[11px] font-black text-gray-500 uppercase tracking-wider">
                        <th className="py-3 px-4 w-12 text-center">
                          <input
                            type="checkbox"
                            checked={filteredStudents.length > 0 && filteredStudents.every(s => s.rowIndex && selectedStudentRowIndices.has(s.rowIndex))}
                            onChange={(e) => {
                              if (e.target.checked) {
                                handleSelectAllFiltered();
                              } else {
                                setSelectedStudentRowIndices(prev => {
                                  const next = new Set(prev);
                                  filteredStudents.forEach(s => { if (s.rowIndex) next.delete(s.rowIndex); });
                                  return next;
                                });
                              }
                            }}
                            className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
                          />
                        </th>
                        <th className="py-3 px-3">Học sinh</th>
                        <th className="py-3 px-3">Nhóm (Khối)</th>
                        <th className="py-3 px-3">Lớp</th>
                        <th className="py-3 px-3">Thứ đang học</th>
                        <th className="py-3 px-3 text-right">Lịch học hiện tại</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 font-medium">
                      {filteredStudents.map(student => {
                        const isSelected = student.rowIndex ? selectedStudentRowIndices.has(student.rowIndex) : false;
                        const meta = studentScheduleMetaMap.get(student);
                        const studentWeekdays = meta?.weekdays || [];
                        const totalDates = meta?.totalDates || 0;
                        const lastDate = meta?.lastDate || '';

                        return (
                          <tr
                            key={student.rowIndex || student['STT']}
                            onClick={() => toggleSelectStudent(student.rowIndex)}
                            className={`cursor-pointer transition-colors ${
                              isSelected 
                                ? 'bg-blue-50/80 hover:bg-blue-100/70 font-semibold' 
                                : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-3 px-4 text-center" onClick={e => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectStudent(student.rowIndex)}
                                className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
                              />
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-bold text-gray-900">{student['HỌ TÊN HS']}</div>
                              <div className="text-[11px] text-gray-400 font-normal flex flex-wrap items-center gap-x-2">
                                <span>STT: {student['STT']}</span>
                                {meta?.startDate && (
                                  <span>• BĐ: {formatDateVN(meta.startDate)}</span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-bold bg-blue-100 text-blue-800">
                                {student['KHỐI']}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-gray-600 text-xs">
                              {student['TÊN LỚP'] || '—'}
                            </td>
                            <td className="py-3 px-3">
                              {studentWeekdays.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1">
                                  {studentWeekdays.map(wd => {
                                    const isMatched = scheduleWeekdaySet.has(wd);
                                    return (
                                      <span
                                        key={wd}
                                        className={`px-1.5 py-0.5 rounded text-[10px] border ${
                                          isMatched
                                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300 font-black'
                                            : 'bg-gray-100 text-gray-500 border-gray-200 font-semibold'
                                        }`}
                                        title={isMatched ? 'Trùng thứ với lịch muốn áp dụng' : 'Thứ học hiện tại của học sinh'}
                                      >
                                        {WEEKDAY_SHORT_LABELS[wd]}
                                      </span>
                                    );
                                  })}
                                  {meta?.hasAllMatch && scheduleWeekdays.length > 0 && (
                                    <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-teal-600 text-white">
                                      Khớp
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[11px] text-gray-400 italic">Chưa có</span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right">
                              <div className={`text-xs font-bold ${totalDates > 0 ? 'text-gray-700' : 'text-gray-400 italic'}`}>
                                {totalDates > 0 ? `${totalDates} buổi` : 'Chưa có lịch'}
                              </div>
                              {lastDate && (
                                <div className="text-[10px] text-gray-400 font-normal">
                                  Đến {formatDateVN(lastDate)}
                                </div>
                              )}
                              {meta && meta.startDate && meta.applicableDatesCount < currentDates.length && (
                                <div className="text-[10px] font-bold text-amber-700 mt-0.5">
                                  {meta.applicableDatesCount > 0
                                    ? `Chèn ${meta.applicableDatesCount}/${currentDates.length} buổi (từ BĐ)`
                                    : 'Không có buổi từ ngày BĐ'}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Chân Modal */}
            <div className="p-4 sm:p-5 border-t border-gray-200 bg-white flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
              <div className="text-sm text-gray-600 font-medium">
                Đã chọn: <strong className="text-blue-700 font-black text-base">{selectedStudentRowIndices.size}</strong> / {studentList.length} học sinh
              </div>

              <div className="flex items-center gap-3 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setShowApplyModal(false)}
                  className="flex-1 sm:flex-initial px-5 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl text-sm transition-all"
                >
                  Hủy bỏ
                </button>

                <button
                  type="button"
                  onClick={handleProceedToConfirm}
                  disabled={selectedStudentRowIndices.size === 0}
                  className={`flex-1 sm:flex-initial px-6 py-2.5 rounded-xl font-black text-sm uppercase tracking-wide transition-all shadow-md flex items-center justify-center gap-2 ${
                    selectedStudentRowIndices.size > 0
                      ? 'bg-blue-700 hover:bg-blue-800 text-white active:scale-95 cursor-pointer'
                      : 'bg-gray-200 text-gray-400 cursor-not-allowed'
                  }`}
                >
                  <span>Tiếp tục áp dụng lịch</span>
                  <span className="px-2 py-0.5 bg-white/20 rounded-md text-xs">
                    {selectedStudentRowIndices.size}
                  </span>
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: HỎI "XÓA HẾT LỊCH CŨ" VÀ "THÊM VÀO LỊCH CÓ SẴN" (HIỂN THỊ NỔI TRÊN CÙNG TẤT CẢ) */}
      {showConfirmModeDialog && (
        <div className="fixed inset-0 z-[9999] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.5)] border-2 border-blue-500/30 space-y-6 relative z-[10000] my-auto animate-scaleUp">
            {/* Tiêu đề */}
            <div className="text-center space-y-2">
              <div className="w-14 h-14 bg-blue-100 text-blue-700 rounded-2xl flex items-center justify-center mx-auto mb-2 shadow-inner">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-7 w-7 text-blue-800" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
              </div>
              <h3 className="text-xl font-black text-gray-900 uppercase tracking-tight">
                Chọn phương thức áp dụng lịch dạy
              </h3>
              <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">
                Bạn đang chuẩn bị áp dụng lịch dạy <strong className="text-blue-700 font-bold">"{editName || 'Lịch dạy'}"</strong> ({currentDates.length} buổi) cho <strong className="text-blue-700 font-bold">{selectedStudentRowIndices.size} học sinh</strong> đã chọn.
              </p>
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2 text-[11px] font-bold text-amber-800">
                Hệ thống tự động bỏ qua các ngày trước Ngày bắt đầu học của từng học sinh.
              </div>
            </div>

            {/* 2 Lựa chọn cụ thể theo yêu cầu */}
            <div className="space-y-3">
              {/* Nút 1: Xóa hết lịch cũ */}
              <button
                type="button"
                onClick={() => executeApplySchedule('replace')}
                disabled={applyingProgress?.isApplying}
                className="w-full text-left p-4 sm:p-5 rounded-2xl border-2 border-rose-200 hover:border-rose-500 bg-rose-50/50 hover:bg-rose-50 transition-all group flex items-start gap-4 active:scale-[0.99] shadow-sm hover:shadow-md cursor-pointer"
              >
                <div className="p-3 bg-rose-600 text-white rounded-xl group-hover:bg-rose-700 transition-colors shadow-sm shrink-0">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </div>
                <div className="flex-grow">
                  <div className="flex items-center justify-between">
                    <span className="font-black text-gray-900 text-base group-hover:text-rose-900">
                      Xóa hết lịch cũ
                    </span>
                    <span className="text-[10px] font-black uppercase px-2 py-0.5 bg-rose-200 text-rose-900 rounded-md">
                      Thay thế toàn bộ
                    </span>
                  </div>
                  <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                    Xóa toàn bộ lịch học cũ của các học sinh đã chọn và thay thế bằng các ngày từ ngày bắt đầu học trở đi trong lịch dạy này.
                  </p>
                </div>
              </button>

              {/* Nút 2: Thêm vào lịch có sẵn */}
              <button
                type="button"
                onClick={() => executeApplySchedule('merge')}
                disabled={applyingProgress?.isApplying}
                className="w-full text-left p-4 sm:p-5 rounded-2xl border-2 border-emerald-200 hover:border-emerald-500 bg-emerald-50/50 hover:bg-emerald-50 transition-all group flex items-start gap-4 active:scale-[0.99] shadow-sm hover:shadow-md cursor-pointer"
              >
                <div className="p-3 bg-emerald-600 text-white rounded-xl group-hover:bg-emerald-700 transition-colors shadow-sm shrink-0">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
                  </svg>
                </div>
                <div className="flex-grow">
                  <div className="flex items-center justify-between">
                    <span className="font-black text-gray-900 text-base group-hover:text-emerald-900">
                      Thêm vào lịch có sẵn
                    </span>
                    <span className="text-[10px] font-black uppercase px-2 py-0.5 bg-emerald-200 text-emerald-900 rounded-md">
                      Gộp bổ sung
                    </span>
                  </div>
                  <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                    Giữ nguyên các ngày học đã có trước đây của học sinh và chỉ bổ sung thêm các ngày từ ngày bắt đầu học trở đi (tự động loại bỏ ngày trùng lặp).
                  </p>
                </div>
              </button>
            </div>

            {/* Nút quay lại */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowConfirmModeDialog(false)}
                disabled={applyingProgress?.isApplying}
                className="w-full py-3.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl text-sm transition-all shadow-xs"
              >
                ← Quay lại danh sách chọn học sinh
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: ÁP DỤNG NGÀY NGHỈ / CHỈNH THÀNH NGÀY HỌC CHO TỪNG NHÓM HOẶC HỌC SINH CỤ THỂ */}
      {showHolidayApplyModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-gray-200 overflow-hidden my-auto">
            <div className="bg-gradient-to-r from-gray-800 to-slate-800 p-5 sm:p-6 text-white flex justify-between items-center shrink-0">
              <div>
                <h3 className="font-black text-lg sm:text-xl uppercase tracking-tight">
                  Áp dụng ngày nghỉ / Chỉnh thành ngày học
                </h3>
                <p className="text-xs text-gray-300 mt-0.5 font-medium">
                  Chọn ngày và chọn từng nhóm hoặc từng học sinh cụ thể để lưu dạng <code className="bg-white/10 px-1.5 py-0.5 rounded">(YYYY-MM-DD)-Nghỉ</code> hoặc khôi phục lại ngày học.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowHolidayApplyModal(false)}
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Danh sách ngày đang chọn áp dụng */}
            <div className="bg-gray-50 px-5 py-3 border-b border-gray-200 space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black text-gray-700 uppercase tracking-wider">
                  Các ngày áp dụng ({holidayTargetDates.size} ngày):
                </span>
                <div className="flex items-center gap-2 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setHolidayTargetDates(new Set(Array.from(new Set([...sortedDraftHolidays, ...savedGlobalHolidayDates])).sort()))}
                    className="text-indigo-600 hover:underline cursor-pointer"
                  >
                    Chọn tất cả
                  </button>
                  <span className="text-gray-300">|</span>
                  <button
                    type="button"
                    onClick={() => setHolidayTargetDates(new Set())}
                    className="text-gray-500 hover:underline cursor-pointer"
                  >
                    Bỏ chọn
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                {Array.from(new Set([...sortedDraftHolidays, ...savedGlobalHolidayDates])).sort().map(d => {
                  const active = holidayTargetDates.has(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        setHolidayTargetDates(prev => {
                          const next = new Set(prev);
                          if (next.has(d)) next.delete(d);
                          else next.add(d);
                          return next;
                        });
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                        active
                          ? 'bg-gray-700 text-white border-gray-800 shadow-2xs'
                          : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400'
                      }`}
                    >
                      {formatDateVN(d)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tab chuyển giữa Theo Nhóm & Theo Học sinh cụ thể */}
            <div className="px-5 pt-4 pb-2 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setHolidayModalTab('group')}
                  className={`px-4 py-2 rounded-lg text-xs font-black uppercase transition-all cursor-pointer ${
                    holidayModalTab === 'group' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500 hover:text-gray-800'
                  }`}
                >
                  Theo từng Nhóm ({selectedHolidayGroupIds.size}/{effectiveSchedules.length})
                </button>
                <button
                  type="button"
                  onClick={() => setHolidayModalTab('student')}
                  className={`px-4 py-2 rounded-lg text-xs font-black uppercase transition-all cursor-pointer ${
                    holidayModalTab === 'student' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500 hover:text-gray-800'
                  }`}
                >
                  Theo từng Học sinh ({selectedHolidayStudentRows.size}/{studentList.length})
                </button>
              </div>

              {holidayModalTab === 'group' && (
                <label className="flex items-center gap-2 text-xs font-bold text-gray-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applyHolidayToGroupStudents}
                    onChange={e => setApplyHolidayToGroupStudents(e.target.checked)}
                    className="w-4 h-4 rounded text-gray-700 cursor-pointer"
                  />
                  <span>Áp dụng cho cả học sinh thuộc nhóm đã chọn</span>
                </label>
              )}
            </div>

            {/* Nội dung lựa chọn */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {holidayModalTab === 'group' ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedHolidayGroupIds(
                            new Set(effectiveSchedules.map(s => s._id))
                          )
                        }
                        className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-lg font-bold cursor-pointer"
                      >
                        Chọn tất cả nhóm ({effectiveSchedules.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedHolidayGroupIds(new Set())}
                        className="px-3 py-1.5 bg-white border border-gray-200 hover:bg-gray-50 text-gray-600 rounded-lg font-bold cursor-pointer"
                      >
                        Bỏ chọn
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {effectiveSchedules.map(sched => {
                      const id = sched._id;
                      const name = formatGroupDisplayName(sched._displayName);
                      const checked = selectedHolidayGroupIds.has(id);
                      const parsed = { studyDates: sched._studyDates, holidayDates: sched._holidayDates };
                      const matchingStudentsCount = sched._studentCount;
                      const chosenArr = Array.from<string>(holidayTargetDates);
                      const studyHitCount = chosenArr.filter(d => parsed.studyDates.includes(d)).length;
                      const holidayHitCount = chosenArr.filter(d => parsed.holidayDates.includes(d)).length;

                      return (
                        <div
                          key={id}
                          onClick={() => {
                            setSelectedHolidayGroupIds(prev => {
                              const next = new Set(prev);
                              if (next.has(id)) next.delete(id);
                              else next.add(id);
                              return next;
                            });
                          }}
                          className={`p-4 rounded-2xl border-2 transition-all cursor-pointer flex items-start gap-3 ${
                            checked
                              ? 'bg-gray-100 border-gray-600 shadow-sm'
                              : 'bg-white border-gray-200 hover:border-gray-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {}}
                            className="w-4 h-4 mt-0.5 rounded text-gray-700 cursor-pointer"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-black text-gray-900 text-sm truncate">{name}</span>
                              <span className="text-[10px] font-bold text-gray-500 whitespace-nowrap">
                                {matchingStudentsCount} HS
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5 mt-1.5 text-[10px] font-bold">
                              <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700">
                                {parsed.studyDates.length} buổi dạy
                              </span>
                              {parsed.holidayDates.length > 0 && (
                                <span className="px-2 py-0.5 rounded bg-gray-200 text-gray-700">
                                  {parsed.holidayDates.length} nghỉ
                                </span>
                              )}
                              {studyHitCount > 0 && (
                                <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                  Có lịch {studyHitCount} ngày chọn
                                </span>
                              )}
                              {holidayHitCount > 0 && (
                                <span className="px-2 py-0.5 rounded bg-gray-600 text-white">
                                  Đang nghỉ {holidayHitCount} ngày chọn
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-7">
                      <input
                        type="text"
                        value={holidayModalSearch}
                        onChange={e => setHolidayModalSearch(e.target.value)}
                        placeholder="Tìm theo tên học sinh, SĐT, lớp..."
                        className="w-full px-3.5 py-2.5 border border-gray-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-gray-500"
                      />
                    </div>
                    <div className="sm:col-span-5">
                      <select
                        value={holidayModalGradeFilter}
                        onChange={e => setHolidayModalGradeFilter(e.target.value)}
                        className="w-full px-3 py-2.5 border border-gray-200 rounded-xl text-sm font-bold text-gray-700 outline-none focus:ring-2 focus:ring-gray-500"
                      >
                        <option value="">-- Tất cả các nhóm --</option>
                        {studentGradesForFilter.map(g => (
                          <option key={g} value={g}>
                            {String(g).startsWith('Nhóm') ? g : `Nhóm ${g}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedHolidayStudentRows(prev => {
                          const next = new Set(prev);
                          holidayModalFilteredStudents.forEach(s => {
                            if (s.rowIndex) next.add(s.rowIndex);
                          });
                          return next;
                        });
                      }}
                      className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-lg font-bold cursor-pointer"
                    >
                      Chọn tất cả đang lọc ({holidayModalFilteredStudents.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedHolidayStudentRows(new Set())}
                      className="px-3 py-1.5 bg-white border border-gray-200 hover:bg-gray-50 text-gray-600 rounded-lg font-bold cursor-pointer"
                    >
                      Bỏ chọn
                    </button>
                  </div>

                  <div className="border border-gray-200 rounded-2xl overflow-hidden">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-gray-50 border-b border-gray-200 text-[10px] font-black text-gray-500 uppercase">
                          <th className="py-2.5 px-3 w-10 text-center">#</th>
                          <th className="py-2.5 px-3">Học sinh</th>
                          <th className="py-2.5 px-3">Nhóm / Lớp</th>
                          <th className="py-2.5 px-3 text-right">Trạng thái ngày chọn</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {holidayModalFilteredStudents.map(student => {
                          const checked = student.rowIndex ? selectedHolidayStudentRows.has(student.rowIndex) : false;
                          const parsed = parseScheduleEntries(student['LỊCH HỌC']);
                          const chosenArr = Array.from<string>(holidayTargetDates);
                          const hasStudyOnChosen = chosenArr.filter(d => parsed.studyDates.includes(d)).length;
                          const hasHolidayOnChosen = chosenArr.filter(d => parsed.holidayDates.includes(d)).length;

                          return (
                            <tr
                              key={student.rowIndex || student['STT']}
                              onClick={() => {
                                if (!student.rowIndex) return;
                                setSelectedHolidayStudentRows(prev => {
                                  const next = new Set(prev);
                                  if (next.has(student.rowIndex!)) next.delete(student.rowIndex!);
                                  else next.add(student.rowIndex!);
                                  return next;
                                });
                              }}
                              className={`cursor-pointer transition-colors ${checked ? 'bg-gray-100 font-semibold' : 'hover:bg-slate-50'}`}
                            >
                              <td className="py-2.5 px-3 text-center">
                                <input type="checkbox" checked={checked} onChange={() => {}} className="w-4 h-4 rounded text-gray-700 cursor-pointer" />
                              </td>
                              <td className="py-2.5 px-3 font-bold text-gray-900">{student['HỌ TÊN HS']}</td>
                              <td className="py-2.5 px-3 text-gray-600">
                                {student['KHỐI']} {student['TÊN LỚP'] ? `• ${student['TÊN LỚP']}` : ''}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <div className="inline-flex flex-wrap gap-1 justify-end">
                                  {hasHolidayOnChosen > 0 && (
                                    <span className="px-2 py-0.5 rounded bg-gray-600 text-white text-[10px] font-black">
                                      Đang nghỉ ({hasHolidayOnChosen})
                                    </span>
                                  )}
                                  {hasStudyOnChosen > 0 && (
                                    <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold">
                                      Có lịch ({hasStudyOnChosen})
                                    </span>
                                  )}
                                  {hasHolidayOnChosen === 0 && hasStudyOnChosen === 0 && (
                                    <span className="text-[10px] text-gray-400 italic">Chưa có lịch ngày này</span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Footer Modal với 2 nút hành động: Lưu thành ngày nghỉ / Chỉnh lại thành ngày học */}
            <div className="p-4 sm:p-5 border-t border-gray-200 bg-white flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
              <div className="text-xs text-gray-600 font-semibold">
                Đã chọn: <strong className="text-gray-900">{holidayTargetDates.size} ngày</strong> •{' '}
                <strong className="text-gray-900">{selectedHolidayGroupIds.size} nhóm</strong> •{' '}
                <strong className="text-gray-900">{selectedHolidayStudentRows.size} HS</strong>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
                <button
                  type="button"
                  onClick={() => setShowHolidayApplyModal(false)}
                  className="px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl text-xs cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  onClick={() => executeTargetedHolidayAction('restore_study')}
                  disabled={holidayTargetDates.size === 0 || (selectedHolidayGroupIds.size === 0 && selectedHolidayStudentRows.size === 0)}
                  className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-200 disabled:text-gray-400 text-white font-black rounded-xl text-xs uppercase cursor-pointer shadow-sm"
                >
                  Chỉnh thành Ngày học
                </button>
                <button
                  type="button"
                  onClick={() => executeTargetedHolidayAction('mark_holiday')}
                  disabled={holidayTargetDates.size === 0 || (selectedHolidayGroupIds.size === 0 && selectedHolidayStudentRows.size === 0)}
                  className="px-4 py-2.5 bg-gray-700 hover:bg-gray-800 disabled:bg-gray-200 disabled:text-gray-400 text-white font-black rounded-xl text-xs uppercase cursor-pointer shadow-sm"
                >
                  Lưu thành Ngày nghỉ
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* OVERLAY TIẾN ĐỘ ĐỒNG BỘ DỮ LIỆU (NỔI CAO NHẤT) */}
      {applyingProgress?.isApplying && (
        <div className="fixed inset-0 z-[99999] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-md w-full p-8 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.5)] text-center space-y-5 border-2 border-blue-500/30 relative z-[100000] my-auto animate-scaleUp">
            <div className="relative w-16 h-16 mx-auto">
              <div className="animate-spin rounded-full h-16 w-16 border-4 border-blue-200 border-t-blue-700"></div>
              <div className="absolute inset-0 flex items-center justify-center font-black text-blue-800 text-xs">
                {Math.round((applyingProgress.current / applyingProgress.total) * 100)}%
              </div>
            </div>
            <div>
              <h4 className="text-lg font-black text-gray-900 uppercase">
                {applyingProgress.label || 'Đang cập nhật lịch học...'}
              </h4>
              <p className="text-sm font-semibold text-blue-800 mt-1">
                Đã xử lý {applyingProgress.current} / {applyingProgress.total} mục
              </p>
              {applyingProgress.detail && (
                <p className="text-xs font-bold text-gray-500 mt-0.5">
                  ({applyingProgress.detail})
                </p>
              )}
              <p className="text-xs text-gray-400 mt-1">
                Chế độ:{' '}
                {applyingProgress.mode === 'replace'
                  ? 'Xóa hết lịch cũ'
                  : applyingProgress.mode === 'merge'
                  ? 'Thêm vào lịch có sẵn'
                  : applyingProgress.mode === 'restore'
                  ? 'Chỉnh sửa lại thành ngày học'
                  : 'Đánh dấu ngày nghỉ (YYYY-MM-DD)-Nghỉ'}
              </p>
            </div>
            {/* Thanh tiến độ */}
            <div className="w-full bg-gray-100 rounded-full h-2.5 overflow-hidden">
              <div 
                className="bg-blue-600 h-2.5 rounded-full transition-all duration-300" 
                style={{ width: `${(applyingProgress.current / applyingProgress.total) * 100}%` }}
              ></div>
            </div>
            <p className="text-[11px] text-gray-400 italic">
              Vui lòng giữ nguyên màn hình trong khi hệ thống đồng bộ dữ liệu với Google Sheet...
            </p>
          </div>
        </div>
      )}

      {/* MODAL XEM TRƯỚC & XÁC NHẬN LƯU NGÀY NGHỈ */}
      {pendingGlobalHolidaySave && (
        <div className="fixed inset-0 z-[9999] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-gray-200 space-y-4 my-auto">
            <div className="text-center space-y-1.5">
              <h3 className="text-lg font-black text-gray-900 uppercase">Xác nhận lưu ngày nghỉ</h3>
              <p className="text-xs text-gray-500 font-medium">
                Hệ thống sẽ cập nhật <strong className="text-gray-900">{pendingGlobalHolidaySave.groupNames.length} nhóm</strong> + <strong className="text-gray-900">{pendingGlobalHolidaySave.studentCount} học sinh</strong> = <strong className="text-blue-700">{pendingGlobalHolidaySave.groupNames.length + pendingGlobalHolidaySave.studentCount} mục</strong>
              </p>
            </div>

            <div className="space-y-3 text-xs">
              {pendingGlobalHolidaySave.newlyMarkedDates.length > 0 && (
                <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 space-y-1.5">
                  <span className="font-black text-gray-700 uppercase text-[10px] block">
                    Ngày đánh dấu nghỉ mới ({pendingGlobalHolidaySave.newlyMarkedDates.length}):
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {pendingGlobalHolidaySave.newlyMarkedDates.map(d => (
                      <span key={d} className="px-2 py-0.5 rounded bg-gray-600 text-white font-bold text-[10px]">
                        {formatDateVN(d)}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {pendingGlobalHolidaySave.datesToRestore.length > 0 && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 space-y-1.5">
                  <span className="font-black text-emerald-800 uppercase text-[10px] block">
                    Ngày khôi phục thành ngày học ({pendingGlobalHolidaySave.datesToRestore.length}):
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {pendingGlobalHolidaySave.datesToRestore.map(d => (
                      <span key={d} className="px-2 py-0.5 rounded bg-white border border-emerald-300 text-emerald-800 font-bold text-[10px]">
                        {formatDateVN(d)} ↩
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {pendingGlobalHolidaySave.groupNames.length > 0 && (
                <div className="bg-blue-50/70 border border-blue-100 rounded-xl p-3 space-y-1">
                  <span className="font-black text-blue-900 uppercase text-[10px] block">
                    Nhóm lịch dạy bị ảnh hưởng ({pendingGlobalHolidaySave.groupNames.length}):
                  </span>
                  <p className="font-bold text-blue-800">
                    {pendingGlobalHolidaySave.groupNames.join(', ')}
                  </p>
                </div>
              )}

              {pendingGlobalHolidaySave.studentCountByGroup.length > 0 && (
                <div className="bg-slate-50 border border-gray-200 rounded-xl p-3 space-y-1.5">
                  <span className="font-black text-gray-700 uppercase text-[10px] block">
                    Chi tiết {pendingGlobalHolidaySave.studentCount} học sinh theo nhóm:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {pendingGlobalHolidaySave.studentCountByGroup.map(([gName, cnt]) => (
                      <span key={gName} className="px-2 py-0.5 rounded bg-white border border-gray-200 font-bold text-gray-700 text-[10px]">
                        {gName}: {cnt} HS
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={confirmSaveGlobalHolidays}
                className="w-full py-3.5 bg-gray-800 hover:bg-gray-900 text-white rounded-xl font-black text-sm shadow-md transition-all cursor-pointer active:scale-[0.99]"
              >
                Xác nhận lưu ({pendingGlobalHolidaySave.groupNames.length + pendingGlobalHolidaySave.studentCount} mục)
              </button>
              <button
                type="button"
                onClick={() => setPendingGlobalHolidaySave(null)}
                className="w-full py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-600 rounded-xl font-bold text-xs transition-all cursor-pointer"
              >
                Hủy
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL XÁC NHẬN XÓA NHANH LỊCH DẠY / NGÀY NGHỈ */}
      {pendingClearAction && (() => {
        const groupLabel = formatGroupDisplayName(editName || currentSelectedSchedule?._displayName || 'Nhóm');
        const todayLabel = formatDateVN(todayStrForClear);
        let title = '';
        let description = '';
        let remainingNote = '';
        let count = 0;

        if (pendingClearAction === 'all_study') {
          count = clearCounts.allStudy;
          title = 'Xóa hết lịch dạy';
          description = `Bạn muốn xóa toàn bộ ${count} buổi dạy của "${groupLabel}"?`;
          remainingNote = currentHolidayDates.length > 0
            ? `Các ngày nghỉ (${currentHolidayDates.length} ngày) sẽ được giữ nguyên.`
            : 'Các ngày nghỉ không bị ảnh hưởng.';
        } else if (pendingClearAction === 'from_today') {
          count = clearCounts.fromToday;
          title = 'Xóa từ hôm nay';
          description = `Bạn muốn xóa ${count} buổi dạy từ hôm nay (${todayLabel}) trở về sau của "${groupLabel}"?`;
          const keepCount = currentDates.length - count;
          remainingNote = `Giữ lại ${keepCount} buổi dạy trước hôm nay${currentHolidayDates.length > 0 ? ` và ${currentHolidayDates.length} ngày nghỉ` : ''}.`;
        } else if (pendingClearAction === 'up_to_today') {
          count = clearCounts.upToToday;
          title = 'Xóa từ trước đến nay';
          description = `Bạn muốn xóa ${count} buổi dạy từ trước đến hết hôm nay (${todayLabel}) của "${groupLabel}"?`;
          const keepCount = currentDates.length - count;
          remainingNote = `Giữ lại ${keepCount} buổi dạy trong tương lai${currentHolidayDates.length > 0 ? ` và ${currentHolidayDates.length} ngày nghỉ` : ''}.`;
        } else {
          count = clearCounts.allHolidays;
          title = 'Xóa hết ngày nghỉ';
          description = `Bạn muốn xóa toàn bộ ${count} ngày nghỉ đang lưu của "${groupLabel}"?`;
          remainingNote = `Giữ nguyên toàn bộ ${currentDates.length} buổi dạy của nhóm.`;
        }

        return (
          <div className="fixed inset-0 z-[9999] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-gray-200 space-y-5">
              <div className="text-center space-y-2">
                <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </div>
                <h3 className="text-lg font-black text-gray-900 uppercase">{title}</h3>
                <p className="text-sm text-gray-700 leading-relaxed">{description}</p>
                <p className="text-xs font-bold text-gray-500 bg-slate-50 border border-gray-200 rounded-xl px-3 py-2">
                  {remainingNote}
                </p>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => executeClearAction(pendingClearAction, true)}
                  disabled={loading}
                  className="w-full py-3.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-black text-sm shadow-md transition-all cursor-pointer active:scale-[0.99]"
                >
                  Xóa &amp; Lưu ngay ({count})
                </button>
                <button
                  type="button"
                  onClick={() => executeClearAction(pendingClearAction, false)}
                  disabled={loading}
                  className="w-full py-3 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-xl font-bold text-xs transition-all cursor-pointer"
                >
                  Chỉ xóa trên lịch (xem trước, chưa lưu)
                </button>
                <button
                  type="button"
                  onClick={() => setPendingClearAction(null)}
                  disabled={loading}
                  className="w-full py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-600 rounded-xl font-bold text-xs transition-all cursor-pointer"
                >
                  Hủy
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

export default TeacherScheduleComponent;
