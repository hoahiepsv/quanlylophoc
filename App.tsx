
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Student, TeacherSchedule, ModelMode, TabType } from './types';
import { apiService } from './services/apiService';
import StudentForm from './components/StudentForm';
import Statistics from './components/Statistics';
import TeacherScheduleComponent from './components/TeacherSchedule';
import Attendance from './components/Attendance';
import TuitionManagement from './components/TuitionManagement';
import StudentReportModal from './components/StudentReportModal';
import { ExternalLink, Search, X, Trash2, AlertTriangle, Loader2, RefreshCw, LogOut, CheckCircle2, Zap, Phone, FileText, Pencil, UserPlus, ArrowUp, ArrowDown, ArrowUpDown } from 'lucide-react';
import {
  removeVietnameseTones,
  normalizeSearchText,
  matchStudentSearch,
  analyzeStudentTuition,
  isSessionFeeTag,
  isSemesterFeeTag,
  formatSessionTagsCompact,
  parseScheduleEntries,
  cleanDateStr
} from './utils';

const App: React.FC = () => {
  // Authentication & Settings
  const [isLoggedIn, setIsLoggedIn] = useState(() => {
    return localStorage.getItem('QL_LOGGED_IN') === 'true';
  });
  const [rememberLogin, setRememberLogin] = useState(true);
  const [user, setUser] = useState({ username: '', password: '' });
  const [modelMode, setModelMode] = useState<ModelMode>(ModelMode.FLASH);
  const [showSettings, setShowSettings] = useState(false);
  
  // API Key State (Manual insertion for cross-browser support)
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('GEMINI_API_KEY') || '');

  // Local Cache & Data State
  const initialCache = useMemo(() => apiService.getCachedData(), []);
  const [students, setStudents] = useState<Student[]>(() => initialCache.students || []);
  const [teacherSchedules, setTeacherSchedules] = useState<TeacherSchedule[]>(() => initialCache.teacherSchedules || []);
  const [lastSyncTime, setLastSyncTime] = useState<string>(() => initialCache.lastSync || '');
  const [loading, setLoading] = useState(false);
  const [isBackgroundSyncing, setIsBackgroundSyncing] = useState(false);
  const [isPreloadReady, setIsPreloadReady] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>('list');
  const [tempSelection, setTempSelection] = useState<string>('');
  const [selectedForEdit, setSelectedForEdit] = useState<Student | null>(null);
  const [selectedStudentForReport, setSelectedStudentForReport] = useState<Student | null>(null);
  const [studentToDelete, setStudentToDelete] = useState<Student | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Filter & Sort State for List Tab
  const [listFilterGrade, setListFilterGrade] = useState<string>('');
  const [listSearchTerm, setListSearchTerm] = useState<string>('');
  type ListSortKey = 'default' | 'name' | 'group' | 'phone' | 'startDate' | 'endDate' | 'expected' | 'attended' | 'absent' | 'tuition';
  const [listSort, setListSort] = useState<{ key: ListSortKey; dir: 'asc' | 'desc' }>({ key: 'default', dir: 'asc' });

  const handleListSort = (key: Exclude<ListSortKey, 'default'>) => {
    const defaultDir: 'asc' | 'desc' =
      key === 'expected' || key === 'attended' || key === 'absent' || key === 'tuition' ? 'desc' : 'asc';
    setListSort(prev => {
      if (prev.key !== key) return { key, dir: defaultDir };
      if (prev.dir === defaultDir) return { key, dir: defaultDir === 'asc' ? 'desc' : 'asc' };
      return { key: 'default', dir: 'asc' };
    });
  };

  // Filter State for Update Tab
  const [updateSearchTerm, setUpdateSearchTerm] = useState('');
  const [updateFilterGrade, setUpdateFilterGrade] = useState('');

  // Tải trước dữ liệu ngầm ngay khi mở ứng dụng (kể cả khi đang ở màn hình đăng nhập)
  useEffect(() => {
    apiService.preloadData().then(res => {
      setIsPreloadReady(true);
      if (res.syncTime) setLastSyncTime(res.syncTime);
    }).catch(e => {
      console.warn("Preload ngầm:", e);
    });
  }, []);

  // Sync API Key to global process.env for Gemini SDK
  useEffect(() => {
    const win = window as any;
    if (!win.process) win.process = { env: {} };
    if (apiKey) {
      win.process.env.API_KEY = apiKey;
    }
  }, [apiKey]);

  const handleSaveApiKey = () => {
    localStorage.setItem('GEMINI_API_KEY', apiKey);
    alert("Đã lưu API Key vào trình duyệt!");
    setShowSettings(false);
  };

  const formatDateVN = (dateStr: string) => {
    if (!dateStr) return '';
    const clean = dateStr.split(/[T ]/)[0];
    const parts = clean.split('-');
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return clean;
  };

  const calculateStudentStats = (student: Student) => {
    const { studyDates: schedule, holidayDates } = parseScheduleEntries(student['LỊCH HỌC']);
    const holidaySet = new Set(holidayDates);
    const absences = (student['ĐIỂM DANH HS'] || '')
      .split(' ')
      .filter(d => d)
      .map(d => cleanDateStr(d))
      .filter(d => d && !holidaySet.has(d));
    const nowStr = cleanDateStr(new Date());
    
    const attended = schedule.filter(d => d <= nowStr).length;
    const vắng = absences.length;
    const expected = schedule.length;
    const endDate = schedule.length > 0 ? schedule[schedule.length - 1] : '';
    const isFinished = Boolean(endDate && nowStr > endDate);
    
    return { attended, vắng, expected, endDate, isFinished };
  };

  const getRequiredMonths = (startDateStr: string, endDateStr?: string) => {
    if (!startDateStr) return [];
    const clean = startDateStr.split(/[T ]/)[0];
    const parts = clean.split('-');
    if (parts.length < 3) return [];
    
    const year = parseInt(parts[0]);
    const month = parseInt(parts[1]);
    const start = new Date(year, month - 1, 1);
    
    const required: string[] = [];
    let curr = new Date(start.getFullYear(), start.getMonth(), 1);
    
    const today = new Date();
    const targetDate = new Date(today.getFullYear(), today.getMonth(), 1);
    let finalTarget = targetDate;
    
    if (endDateStr) {
      const endParts = endDateStr.split('-');
      if (endParts.length === 3) {
        const endMonthDate = new Date(parseInt(endParts[0]), parseInt(endParts[1]) - 1, 1);
        if (endMonthDate < targetDate) {
          finalTarget = endMonthDate;
        }
      }
    }

    while (curr <= finalTarget) {
      required.push(`T${curr.getMonth() + 1}/${curr.getFullYear()}`);
      curr.setMonth(curr.getMonth() + 1);
    }
    return required;
  };

  const getGradeColor = (grade: string | number) => {
    const gradeStr = String(grade).trim();
    if (gradeStr === 'Đã thôi học') return 'bg-gray-100 text-gray-600 border-gray-200';
    
    const colors = [
      'bg-blue-100 text-blue-800 border-blue-200',
      'bg-emerald-100 text-emerald-800 border-emerald-200',
      'bg-purple-100 text-purple-800 border-purple-200',
      'bg-amber-100 text-amber-800 border-amber-200',
      'bg-rose-100 text-rose-800 border-rose-200',
      'bg-cyan-100 text-cyan-800 border-cyan-200',
      'bg-indigo-100 text-indigo-800 border-indigo-200',
      'bg-orange-100 text-orange-800 border-orange-200',
      'bg-lime-100 text-lime-800 border-lime-200',
      'bg-teal-100 text-teal-800 border-teal-200',
    ];
    
    // Use a simple hash to pick a color based on the grade string
    let hash = 0;
    for (let i = 0; i < gradeStr.length; i++) {
        hash = gradeStr.charCodeAt(i) + ((hash << 5) - hash);
    }
    const index = Math.abs(hash) % colors.length;
    return colors[index];
  };

  const loadData = useCallback(async (force = false) => {
    // Nếu chưa có dữ liệu trong RAM/cache thì hiện loader toàn trang, ngược lại đồng bộ ngầm
    const hasData = students.length > 0;
    if (!hasData) {
      setLoading(true);
    } else {
      setIsBackgroundSyncing(true);
    }

    try {
      const result = await apiService.fetchAllData(force);
      setStudents(result.students);
      setTeacherSchedules(result.teacherSchedules);
      if (result.syncTime) setLastSyncTime(result.syncTime);
    } catch (error: any) {
      console.error("Lỗi đồng bộ dữ liệu:", error);
      if (!hasData) {
        alert(error.message || "Lỗi tải dữ liệu. Vui lòng kiểm tra Apps Script.");
        setStudents([]);
      }
    } finally {
      setLoading(false);
      setIsBackgroundSyncing(false);
    }
  }, [students.length]);

  useEffect(() => {
    if (isLoggedIn) {
      // Khi đã đăng nhập, tự động đồng bộ ngầm phiên bản mới nhất từ Google Sheets
      loadData(false);
    }
  }, [isLoggedIn, loadData]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (user.username === 'lehoahiep' && user.password === 'Lhh249111') {
      if (rememberLogin) {
        localStorage.setItem('QL_LOGGED_IN', 'true');
      } else {
        localStorage.removeItem('QL_LOGGED_IN');
      }
      setIsLoggedIn(true);

      // Nếu máy chưa có dữ liệu cache từ trước, nhanh chóng hoàn thành việc nạp từ preload
      if (students.length === 0) {
        setLoading(true);
        try {
          const res = await apiService.preloadData();
          setStudents(res.students);
          setTeacherSchedules(res.teacherSchedules);
          if (res.syncTime) setLastSyncTime(res.syncTime);
        } catch (err: any) {
          console.error("Lỗi nạp dữ liệu sau đăng nhập:", err);
        } finally {
          setLoading(false);
        }
      }
    } else {
      alert("Sai tài khoản hoặc mật khẩu!");
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('QL_LOGGED_IN');
    setIsLoggedIn(false);
  };

  const handleAddStudent = async (data: Partial<Student>) => {
    setLoading(true);
    try {
      await apiService.saveStudent('addData', data);
      alert("Đã thêm học sinh thành công!");
      
      // Cập nhật lạc quan (Optimistic) vào state và bộ nhớ đệm cục bộ ngay tức thì
      setStudents(prev => {
        const maxRow = prev.length > 0 ? Math.max(...prev.map(s => Number(s.rowIndex) || 0)) : 1;
        const newStu: Student = {
          ...data,
          rowIndex: maxRow + 1,
          'STT': maxRow,
          'HỌ TÊN HS': String(data['HỌ TÊN HS'] || ''),
          'KHỐI': String(data['KHỐI'] || ''),
          'TÊN LỚP': String(data['TÊN LỚP'] || ''),
          'SỐ ĐIỆN THOẠI 1': String(data['SỐ ĐIỆN THOẠI 1'] || ''),
          'SỐ ĐIỆN THOẠI 2': String(data['SỐ ĐIỆN THOẠI 2'] || ''),
          'NGÀY BẮT ĐẦU': String(data['NGÀY BẮT ĐẦU'] || ''),
          'LỊCH HỌC': String(data['LỊCH HỌC'] || ''),
          'ĐIỂM DANH HS': String(data['ĐIỂM DANH HS'] || ''),
          'ĐÓNG HỌC PHÍ': String(data['ĐÓNG HỌC PHÍ'] || '')
        };
        const updated = [...prev, newStu];
        apiService.setCachedData(updated);
        return updated;
      });

      setActiveTab('list');
      // Đồng bộ ngầm để xác thực với Google Sheets
      loadData(true);
    } catch (error: any) {
      console.error("Lỗi khi thêm học sinh mới:", error);
      alert("Lỗi khi lưu dữ liệu mới: " + error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleUpdateStudent = async (data: Partial<Student>) => {
    if (!selectedForEdit?.rowIndex) {
      alert("Lỗi: Không tìm thấy vị trí dòng (rowIndex) của học sinh để cập nhật!");
      return;
    }
    setLoading(true);
    try {
      await apiService.saveStudent('updateData', data, selectedForEdit.rowIndex);
      alert("Cập nhật thông tin thành công!");

      // Cập nhật lạc quan vào state và cache
      setStudents(prev => {
        const updated = prev.map(s => s.rowIndex === selectedForEdit.rowIndex ? { ...s, ...data } : s);
        apiService.setCachedData(updated);
        return updated;
      });

      setActiveTab('list');
      setSelectedForEdit(null);
      setTempSelection('');
      loadData(true);
    } catch (error: any) {
      console.error("Lỗi cập nhật học sinh:", error);
      alert("Lỗi khi lưu dữ liệu cập nhật: " + error.message);
    } finally {
      setLoading(false);
    }
  };

  // Xác nhận xóa toàn bộ thông tin học sinh và để trống ô trên Datasheet
  const handleConfirmDelete = async () => {
    if (!studentToDelete?.rowIndex) {
      alert("Không tìm thấy vị trí dòng (rowIndex) của học sinh để xóa trên Datasheet!");
      setStudentToDelete(null);
      return;
    }

    setIsDeleting(true);
    try {
      const studentName = studentToDelete['HỌ TÊN HS'] || 'học sinh';
      await apiService.clearStudent(studentToDelete.rowIndex, studentToDelete);
      alert(`Đã xóa toàn bộ thông tin của học sinh "${studentName}" và để trống các ô trên Datasheet thành công!`);
      
      setStudentToDelete(null);
      setSelectedForEdit(null);
      setTempSelection('');
      await loadData(true);
      setActiveTab('list');
    } catch (error: any) {
      console.error("Lỗi xóa học sinh:", error);
      alert("Lỗi khi xóa học sinh trên Datasheet: " + error.message);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeleteStudentRequest = (studentData?: Partial<Student>) => {
    if (studentData) {
      const fullStudent = students.find(s => 
        (studentData.rowIndex && s.rowIndex === studentData.rowIndex) ||
        (studentData['HỌ TÊN HS'] && s['HỌ TÊN HS'] === studentData['HỌ TÊN HS'])
      ) || (studentData as Student);
      setStudentToDelete(fullStudent);
      return;
    }

    if (selectedForEdit) {
      setStudentToDelete(selectedForEdit);
      return;
    }

    if (tempSelection) {
      const student = students.find(s => s['HỌ TÊN HS'] === tempSelection);
      if (student) {
        setStudentToDelete(student);
      } else {
        alert("Vui lòng chọn học sinh hợp lệ!");
      }
    }
  };

  // Sắp xếp danh sách học sinh theo Nhóm/khối và Tên (chữ cuối)
  const sortedStudents = useMemo(() => {
    if (!Array.isArray(students)) return [];
    return [...students].sort((a, b) => {
      const gradeA = String(a['KHỐI'] || '').trim();
      const gradeB = String(b['KHỐI'] || '').trim();
      
      const numA = parseInt(gradeA);
      const numB = parseInt(gradeB);

      // 1. Sắp xếp theo Nhóm/Khối
      if (!isNaN(numA) && !isNaN(numB)) {
        if (numA !== numB) return numA - numB;
      } else if (!isNaN(numA)) {
        return -1;
      } else if (!isNaN(numB)) {
        return 1;
      } else {
        if (gradeA !== gradeB) {
          // "Đã thôi học" luôn ở cuối cùng
          if (gradeA === 'Đã thôi học') return 1;
          if (gradeB === 'Đã thôi học') return -1;
          return gradeA.localeCompare(gradeB, 'vi');
        }
      }

      // 2. Nếu cùng nhóm, sắp xếp theo Tên (chữ cuối cùng của họ tên)
      const nameA = String(a['HỌ TÊN HS'] ?? '').trim();
      const nameB = String(b['HỌ TÊN HS'] ?? '').trim();
      
      const partsA = nameA.split(' ').filter(p => p);
      const partsB = nameB.split(' ').filter(p => p);
      
      const lastA = partsA[partsA.length - 1] || '';
      const lastB = partsB[partsB.length - 1] || '';

      const cmpLast = lastA.localeCompare(lastB, 'vi');
      if (cmpLast !== 0) return cmpLast;
      
      // Nếu tên giống nhau, so sánh toàn bộ họ tên
      return nameA.localeCompare(nameB, 'vi');
    });
  }, [students]);

  const filteredStudents = useMemo(() => {
    const list = sortedStudents.filter(s => {
      // Lọc theo nhóm nếu có chọn
      const matchGrade = !listFilterGrade || String(s['KHỐI']) === listFilterGrade;
      if (!matchGrade) return false;

      // Tìm kiếm không phân biệt hoa/thường, không phân biệt có dấu tiếng Việt (tên, sđt, lớp, nhóm)
      return matchStudentSearch(s, listSearchTerm);
    });

    if (listSort.key === 'default') return list;

    const factor = listSort.dir === 'asc' ? 1 : -1;
    const getLastName = (fullName: string) => {
      const parts = fullName.trim().split(/\s+/).filter(Boolean);
      return parts[parts.length - 1] || '';
    };
    const compareNames = (a: Student, b: Student) => {
      const nameA = String(a['HỌ TÊN HS'] ?? '').trim();
      const nameB = String(b['HỌ TÊN HS'] ?? '').trim();
      const cmpLast = getLastName(nameA).localeCompare(getLastName(nameB), 'vi');
      if (cmpLast !== 0) return cmpLast;
      return nameA.localeCompare(nameB, 'vi');
    };
    const compareNullableStr = (a: string, b: string) => {
      if (!a && !b) return 0;
      if (!a) return 1;
      if (!b) return -1;
      return a.localeCompare(b, 'vi', { numeric: true }) * factor;
    };

    const metaCache = new Map<Student, { stats: ReturnType<typeof calculateStudentStats>; tuition: ReturnType<typeof analyzeStudentTuition> }>();
    const getMeta = (s: Student) => {
      let cached = metaCache.get(s);
      if (!cached) {
        cached = { stats: calculateStudentStats(s), tuition: analyzeStudentTuition(s) };
        metaCache.set(s, cached);
      }
      return cached;
    };

    return [...list].sort((a, b) => {
      let cmp = 0;
      switch (listSort.key) {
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
          if (cmp === 0) {
            cmp = String(a['TÊN LỚP'] || '').localeCompare(String(b['TÊN LỚP'] || ''), 'vi', { numeric: true }) * factor;
          }
          break;
        }
        case 'phone': {
          const pA = String(a['SỐ ĐIỆN THOẠI 1'] || a['SỐ ĐIỆN THOẠI 2'] || '').trim();
          const pB = String(b['SỐ ĐIỆN THOẠI 1'] || b['SỐ ĐIỆN THOẠI 2'] || '').trim();
          cmp = compareNullableStr(pA, pB);
          break;
        }
        case 'startDate':
          cmp = compareNullableStr(cleanDateStr(a['NGÀY BẮT ĐẦU']), cleanDateStr(b['NGÀY BẮT ĐẦU']));
          break;
        case 'endDate':
          cmp = compareNullableStr(getMeta(a).stats.endDate, getMeta(b).stats.endDate);
          break;
        case 'expected':
          cmp = (getMeta(a).stats.expected - getMeta(b).stats.expected) * factor;
          break;
        case 'attended':
          cmp = (getMeta(a).stats.attended - getMeta(b).stats.attended) * factor;
          break;
        case 'absent':
          cmp = (getMeta(a).stats.vắng - getMeta(b).stats.vắng) * factor;
          break;
        case 'tuition': {
          const tA = getMeta(a).tuition;
          const tB = getMeta(b).tuition;
          if (tA.unpaidCount !== tB.unpaidCount) cmp = (tA.unpaidCount - tB.unpaidCount) * factor;
          else cmp = (tB.allTags.length - tA.allTags.length) * factor;
          break;
        }
      }
      return cmp !== 0 ? cmp : compareNames(a, b);
    });
  }, [sortedStudents, listFilterGrade, listSearchTerm, listSort]);

  const filteredForUpdate = useMemo(() => {
    return sortedStudents.filter(s => {
      const matchGrade = !updateFilterGrade || String(s['KHỐI']) === updateFilterGrade;
      if (!matchGrade) return false;

      return matchStudentSearch(s, updateSearchTerm);
    });
  }, [sortedStudents, updateFilterGrade, updateSearchTerm]);

  const gradeCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    students.forEach(s => {
      const k = String(s['KHỐI']);
      if (k && k !== 'undefined' && k !== 'null') {
        counts[k] = (counts[k] || 0) + 1;
      }
    });
    return counts;
  }, [students]);

  // Lấy danh sách các nhóm thực tế có học sinh
  const activeGrades = useMemo(() => {
    return Object.keys(gradeCounts).sort((a, b) => {
      const nA = parseInt(a);
      const nB = parseInt(b);
      if (!isNaN(nA) && !isNaN(nB)) return nA - nB;
      if (!isNaN(nA)) return -1;
      if (!isNaN(nB)) return 1;
      if (a === 'Đã thôi học') return 1;
      if (b === 'Đã thôi học') return -1;
      return a.localeCompare(b, 'vi');
    });
  }, [gradeCounts]);

  if (!isLoggedIn) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-blue-900 p-4 font-sans">
        <div className="bg-white p-8 rounded-3xl shadow-2xl w-full max-w-md border border-blue-100">
          <div className="text-center mb-6">
            <div className="w-20 h-20 bg-blue-50 border-2 border-blue-200 rounded-3xl flex items-center justify-center mx-auto mb-4 shadow-sm">
               <svg xmlns="http://www.w3.org/2000/svg" className="h-10 w-10 text-blue-700" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 11c0 3.517-1.009 6.799-2.753 9.571m-3.44-2.148l.83-4.742c.033-.183.158-.334.329-.403a7.488 7.488 0 003.32-3.209c.148-.249.12-.566-.079-.784l-2.968-3.273a.75.75 0 00-1.071.01l-2.734 3.125a.75.75 0 00.115 1.13l3.235 2.146c.191.127.285.357.234.581l-.634 2.801" />
              </svg>
            </div>
            <h1 className="text-2xl font-black text-gray-800 uppercase tracking-tight">Hệ Thống Quản Lý</h1>
            <p className="text-gray-500 text-xs mt-1">Đăng nhập tài khoản giáo viên để quản lý lớp học</p>

            {/* Trạng thái tải trước dữ liệu ngầm */}
            <div className="mt-3.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold">
              {isPreloadReady || students.length > 0 ? (
                <span className="bg-emerald-50 text-emerald-700 border border-emerald-200/80 px-3 py-0.5 rounded-full inline-flex items-center gap-1.5 shadow-xs">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                  <Zap className="w-3 h-3 text-emerald-600 fill-emerald-500" />
                  Dữ liệu đã sẵn sàng (Vào tức thì 0s)
                </span>
              ) : (
                <span className="bg-blue-50 text-blue-700 border border-blue-200 px-3 py-0.5 rounded-full inline-flex items-center gap-1.5 shadow-xs">
                  <Loader2 className="w-3 h-3 animate-spin text-blue-600" />
                  Đang nạp trước Google Sheets ngầm...
                </span>
              )}
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-gray-500 mb-1 uppercase tracking-wider">Tên đăng nhập</label>
              <input 
                type="text" 
                value={user.username}
                onChange={(e) => setUser({...user, username: e.target.value})}
                className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium text-gray-800" 
                placeholder="lehoahiep"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-500 mb-1 uppercase tracking-wider">Mật khẩu</label>
              <input 
                type="password" 
                value={user.password}
                onChange={(e) => setUser({...user, password: e.target.value})}
                className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium text-gray-800" 
                placeholder="••••••••"
              />
            </div>

            <div className="flex items-center justify-between pt-1 pb-1">
              <label className="flex items-center gap-2 cursor-pointer select-none text-xs text-gray-600 font-semibold">
                <input 
                  type="checkbox" 
                  checked={rememberLogin} 
                  onChange={(e) => setRememberLogin(e.target.checked)}
                  className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 border-gray-300 cursor-pointer"
                />
                <span>Ghi nhớ đăng nhập trên thiết bị này</span>
              </label>
            </div>

            <button 
              type="submit"
              disabled={loading}
              className="w-full bg-blue-700 hover:bg-blue-800 text-white font-black py-3.5 rounded-xl transition-all shadow-lg active:scale-95 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-75"
            >
              {loading ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>ĐANG ĐỒNG BỘ DỮ LIỆU...</span>
                </>
              ) : (
                <span>ĐĂNG NHẬP NGAY</span>
              )}
            </button>
          </form>

          <div className="mt-6 pt-4 border-t border-gray-100 text-center text-[10px] text-gray-400 italic">
            Create by Hoà Hiệp - 0983.676.470
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans">
      <header className="bg-blue-800 text-white shadow-lg sticky top-0 z-50">
        <div className="container mx-auto px-4 py-3 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-white rounded-lg flex items-center justify-center shadow-inner">
               <span className="text-blue-800 font-black text-lg">HA</span>
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight uppercase leading-none">QUẢN LÝ LỚP HỌC</h1>
              <p className="text-[9px] opacity-75 mt-0.5">Create by Hoà Hiệp - 0983.676.470</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Nút Làm mới / Đồng bộ dữ liệu thủ công */}
            <button 
              onClick={() => loadData(true)}
              title="Bấm để đồng bộ dữ liệu mới nhất từ Google Sheets"
              disabled={isBackgroundSyncing || loading}
              className="p-2 sm:px-3 sm:py-2 rounded-xl transition-all flex items-center gap-1.5 border bg-blue-900/50 hover:bg-blue-700 text-white border-blue-700 active:scale-95 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${isBackgroundSyncing ? 'animate-spin text-amber-400' : 'text-blue-200'}`} />
              <span className="text-[10px] font-bold uppercase tracking-wider hidden sm:inline">
                {isBackgroundSyncing ? 'Đang đồng bộ...' : (lastSyncTime ? `Đồng bộ: ${lastSyncTime.split(' ngày')[0]}` : 'Làm mới')}
              </span>
            </button>

            {/* Nút Cấu hình */}
            <button 
              onClick={() => setShowSettings(!showSettings)}
              className={`p-2 sm:px-3 sm:py-2 rounded-xl transition-all flex items-center gap-1.5 border cursor-pointer ${showSettings ? 'bg-white text-blue-800 border-white' : 'bg-blue-900/50 text-white border-blue-700 hover:bg-blue-700'}`}
              title="Cấu hình hệ thống"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className={`h-4 w-4 transition-transform duration-500 ${showSettings ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              <span className="text-[10px] font-black uppercase tracking-widest hidden md:inline">Cấu hình</span>
            </button>

            {/* Nút Đăng xuất */}
            <button 
              onClick={handleLogout}
              className="p-2 sm:px-3 sm:py-2 rounded-xl transition-all flex items-center gap-1.5 border bg-red-900/40 hover:bg-red-700/80 text-red-200 border-red-700/60 active:scale-95 cursor-pointer"
              title="Đăng xuất khỏi hệ thống"
            >
              <LogOut className="h-4 w-4" />
              <span className="text-[10px] font-black uppercase tracking-widest hidden md:inline">Đăng xuất</span>
            </button>
          </div>
        </div>

        {/* Collapsible Settings Area */}
        <div className={`overflow-hidden transition-all duration-500 ease-in-out bg-blue-900/40 border-t border-blue-700/30 ${showSettings ? 'max-h-40 opacity-100 py-4' : 'max-h-0 opacity-0 py-0'}`}>
          <div className="container mx-auto px-4 flex flex-wrap items-center justify-center gap-6">
            <div className="flex items-center gap-3 bg-blue-950/50 p-2.5 rounded-2xl border border-blue-700/50 shadow-inner">
               <input 
                 type="password" 
                 placeholder="Dán API Key vào đây..."
                 value={apiKey}
                 onChange={(e) => setApiKey(e.target.value)}
                 className="bg-blue-800/50 text-white text-[11px] px-4 py-2.5 rounded-xl border border-blue-600 outline-none w-64 focus:ring-1 focus:ring-blue-400 font-mono"
               />
               <button 
                  onClick={handleSaveApiKey}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-black px-5 py-3 rounded-xl transition-all shadow-lg active:scale-95 uppercase cursor-pointer"
                >
                  LƯU KEY
                </button>
            </div>

            <div className="flex items-center bg-blue-950/50 rounded-2xl p-1.5 border border-blue-700 shadow-inner">
              <span className="text-[9px] font-black uppercase text-blue-300 px-3 tracking-widest">Model:</span>
              <button 
                onClick={() => setModelMode(ModelMode.FLASH)}
                className={`px-5 py-2 rounded-xl text-[10px] font-bold transition-all cursor-pointer ${modelMode === ModelMode.FLASH ? 'bg-white text-blue-800 shadow-md' : 'text-blue-200 hover:text-white'}`}
              >
                Flash
              </button>
              <button 
                onClick={() => setModelMode(ModelMode.PRO)}
                className={`px-5 py-2 rounded-xl text-[10px] font-bold transition-all cursor-pointer ${modelMode === ModelMode.PRO ? 'bg-white text-blue-800 shadow-md' : 'text-blue-200 hover:text-white'}`}
              >
                Pro
              </button>
            </div>
          </div>
        </div>

        <nav className="container mx-auto px-4">
          <div className="flex overflow-x-auto gap-4 no-scrollbar">
            {[
              { id: 'list', label: 'Danh sách học sinh', icon: 'M4 6h16M4 10h16M4 14h16M4 18h16' },
              { id: 'attendance', label: 'Điểm danh', icon: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4' },
              { id: 'tuition', label: 'Học phí', icon: 'M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z' },
              { id: 'add', label: 'Thêm học sinh', icon: 'M12 4v16m8-8H4' },
              { id: 'update', label: 'Cập nhật thông tin', icon: 'M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z' },
              { id: 'stats', label: 'Thống kê', icon: 'M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z' },
              { id: 'teacherSchedule', label: 'Lịch dạy giáo viên', icon: 'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z' }
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id as TabType);
                  if(tab.id !== 'update') {
                    setSelectedForEdit(null);
                    setTempSelection('');
                  }
                }}
                className={`flex items-center gap-2 px-4 py-3 border-b-4 font-bold text-xs transition-all whitespace-nowrap cursor-pointer ${
                  activeTab === tab.id 
                  ? 'border-white bg-white/10 text-white' 
                  : 'border-transparent text-blue-200 hover:text-white hover:bg-white/5'
                }`}
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={tab.icon} />
                </svg>
                {tab.label}
              </button>
            ))}
          </div>
        </nav>
      </header>

      <main className="flex-grow container mx-auto px-3 sm:px-4 py-4 sm:py-6 md:py-8">
        {/* Loading overlay khi chưa có dữ liệu ban đầu */}
        {loading && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-md z-[100] flex items-center justify-center p-4">
            <div className="bg-white p-8 rounded-3xl shadow-2xl border border-blue-100 flex flex-col items-center max-w-sm text-center">
              <div className="animate-spin rounded-full h-14 w-14 border-t-4 border-b-4 border-blue-700 mb-4 shadow-md"></div>
              <h3 className="text-base font-black text-blue-900 uppercase tracking-tight">Đang tải dữ liệu Google Sheets</h3>
              <p className="text-xs text-gray-500 mt-2 leading-relaxed">
                Hệ thống đang đồng bộ danh sách học sinh và lịch dạy...
              </p>
              <div className="text-[11px] text-emerald-800 font-bold mt-4 bg-emerald-50 px-3 py-2 rounded-xl border border-emerald-200 flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-emerald-600 fill-emerald-500 shrink-0" />
                <span>Lần truy cập tiếp theo sẽ mở tức thì (0s) nhờ bộ nhớ đệm</span>
              </div>
            </div>
          </div>
        )}

        {/* Thông báo đồng bộ nền mượt mà, không chặn thao tác */}
        {isBackgroundSyncing && !loading && (
          <div className="fixed bottom-4 right-4 z-50 bg-slate-900/90 text-white text-xs font-semibold px-4 py-2.5 rounded-xl shadow-2xl backdrop-blur-md flex items-center gap-2.5 border border-slate-700">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-400" />
            <span>Đang cập nhật ngầm từ Datasheet...</span>
          </div>
        )}

        {activeTab === 'list' && (
          <div className="bg-white rounded-2xl shadow-lg sm:shadow-xl border border-blue-100/80 overflow-hidden">
            {/* HEADER & BỘ LỌC */}
            <div className="p-4 sm:p-5 md:p-6 bg-gradient-to-b from-blue-50/90 to-slate-50/70 border-b border-blue-100 space-y-3.5 sm:space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg sm:text-xl font-black text-blue-900 uppercase tracking-tight flex items-center gap-2.5">
                    <span className="w-2 h-6 sm:w-2.5 sm:h-7 bg-blue-700 rounded-full inline-block shrink-0"></span>
                    <span>Danh sách học sinh</span>
                  </h2>
                  <p className="text-xs text-blue-700 font-semibold mt-1 ml-[18px] sm:ml-5 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>
                      Hiển thị <strong className="text-blue-950 font-black">{filteredStudents.length}</strong> / {students.length} HS
                    </span>
                    {listSearchTerm && (
                      <span className="inline-flex items-center gap-1 text-amber-800 bg-amber-100/90 px-2 py-0.5 rounded-md font-bold text-[10px]">
                        Tìm: &ldquo;{listSearchTerm}&rdquo;
                      </span>
                    )}
                  </p>
                </div>

                {/* Thống kê gọn + nút thêm nhanh */}
                <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
                  <div className="flex items-center gap-1.5">
                    <div className="bg-white border border-blue-200 px-3 py-1.5 rounded-xl shadow-2xs text-center min-w-[66px]">
                      <span className="text-[9px] block text-blue-500 font-black uppercase leading-none">Tổng</span>
                      <span className="text-sm sm:text-base font-black text-blue-900 leading-tight">{students.length}</span>
                    </div>
                    {listFilterGrade && (
                      <div className="bg-blue-700 px-3 py-1.5 rounded-xl shadow-xs text-center min-w-[66px]">
                        <span className="text-[9px] block text-blue-200 font-black uppercase leading-none max-w-[90px] truncate">
                          {String(listFilterGrade).startsWith('Nhóm') ? listFilterGrade : `Nhóm ${listFilterGrade}`}
                        </span>
                        <span className="text-sm sm:text-base font-black text-white leading-tight">{gradeCounts[listFilterGrade] || 0}</span>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('add')}
                    className="min-h-[40px] px-3.5 py-2 bg-blue-700 hover:bg-blue-800 active:scale-95 text-white rounded-xl text-xs font-black uppercase flex items-center gap-1.5 shadow-sm transition-all cursor-pointer whitespace-nowrap touch-manipulation"
                  >
                    <UserPlus className="h-4 w-4 shrink-0" />
                    <span>Thêm HS</span>
                  </button>
                </div>
              </div>

              {/* Thanh tìm kiếm & bộ lọc nhóm */}
              <div className="space-y-2.5">
                <div className="relative w-full lg:max-w-lg">
                  <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-blue-600">
                    <Search className="h-4 w-4" />
                  </span>
                  <input 
                    type="text"
                    placeholder="Tìm tên, SĐT, nhóm, lớp (không cần dấu)..."
                    value={listSearchTerm}
                    onChange={(e) => setListSearchTerm(e.target.value)}
                    className="w-full min-h-[44px] pl-10 pr-10 py-2.5 bg-white border border-blue-200 hover:border-blue-400 focus:border-blue-600 rounded-xl focus:ring-2 focus:ring-blue-500/20 outline-none text-xs sm:text-sm font-bold text-gray-800 shadow-2xs placeholder:text-gray-400 placeholder:font-normal transition-all"
                  />
                  {listSearchTerm && (
                    <button
                      type="button"
                      onClick={() => setListSearchTerm('')}
                      className="absolute inset-y-0 right-0 w-10 flex items-center justify-center text-gray-400 hover:text-gray-700 cursor-pointer touch-manipulation"
                      title="Xóa từ khóa tìm kiếm"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {/* Danh sách nút chọn nhóm: vuốt ngang mượt trên mobile, tự xuống dòng gọn trên desktop */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible -mx-0.5 px-0.5 scrollbar-thin">
                  <button 
                    type="button"
                    onClick={() => setListFilterGrade('')}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl text-[11px] font-black transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 touch-manipulation ${
                      listFilterGrade === ''
                        ? 'bg-blue-700 text-white shadow-sm'
                        : 'bg-white text-blue-800 hover:bg-blue-100/70 border border-blue-200/80'
                    }`}
                  >
                    <span>Tất cả</span>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded-md leading-none ${
                      listFilterGrade === '' ? 'bg-blue-900 text-blue-100' : 'bg-blue-50 text-blue-700'
                    }`}>
                      {students.length}
                    </span>
                  </button>
                  {activeGrades.map((grade) => {
                    const isActive = listFilterGrade === grade;
                    const count = gradeCounts[grade] || 0;
                    return (
                      <button 
                        type="button"
                        key={grade}
                        onClick={() => setListFilterGrade(grade)}
                        className={`min-h-[38px] px-3 py-1.5 rounded-xl text-[11px] font-black transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 touch-manipulation ${
                          isActive
                            ? 'bg-blue-700 text-white shadow-sm'
                            : 'bg-white text-blue-800 hover:bg-blue-100/70 border border-blue-200/80'
                        }`}
                      >
                        <span>{String(grade).startsWith('Nhóm') ? grade : `Nhóm ${grade}`}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded-md leading-none ${
                          isActive ? 'bg-blue-900 text-blue-100' : 'bg-blue-50 text-blue-700'
                        }`}>
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* EMPTY STATE CHUNG CHO CẢ MOBILE & DESKTOP */}
            {filteredStudents.length === 0 && !loading ? (
              <div className="px-5 py-14 sm:py-20 text-center">
                <div className="flex flex-col items-center justify-center max-w-md mx-auto space-y-3">
                  <div className="w-14 h-14 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center border border-blue-100">
                    <Search className="w-7 h-7" />
                  </div>
                  <p className="text-sm sm:text-base font-black text-gray-800 uppercase">
                    {listSearchTerm 
                      ? `Không tìm thấy học sinh nào khớp với "${listSearchTerm}"` 
                      : (listFilterGrade ? `Không có học sinh trong ${String(listFilterGrade).startsWith('Nhóm') ? listFilterGrade : `Nhóm ${listFilterGrade}`}` : 'Chưa có dữ liệu học sinh')}
                  </p>
                  <p className="text-xs text-gray-500 max-w-sm">
                    {listSearchTerm 
                      ? 'Tìm kiếm không phân biệt chữ hoa/thường và dấu tiếng Việt. Ví dụ: gõ "hiep" để tìm "Hiệp".' 
                      : 'Vui lòng chọn nhóm khác hoặc kiểm tra lại kết nối dữ liệu.'}
                  </p>
                  {(listSearchTerm || listFilterGrade) && (
                    <button
                      type="button"
                      onClick={() => {
                        setListSearchTerm('');
                        setListFilterGrade('');
                      }}
                      className="mt-1 min-h-[42px] px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer touch-manipulation"
                    >
                      Xóa bộ lọc tìm kiếm
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                {/* Thanh chọn sắp xếp gọn trên Mobile & Tablet (< lg) */}
                <div className="lg:hidden px-3 pt-3 pb-1 bg-slate-50/60 flex items-center gap-2">
                  <div className="flex-1 flex items-center gap-2 bg-white border border-gray-200 rounded-xl px-3 min-h-[38px]">
                    <ArrowUpDown className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <select
                      value={listSort.key}
                      onChange={(e) => {
                        const val = e.target.value as ListSortKey;
                        if (val === 'default') setListSort({ key: 'default', dir: 'asc' });
                        else {
                          const defaultDir: 'asc' | 'desc' =
                            val === 'expected' || val === 'attended' || val === 'absent' || val === 'tuition' ? 'desc' : 'asc';
                          setListSort({ key: val, dir: defaultDir });
                        }
                      }}
                      className="flex-1 bg-transparent text-xs font-bold text-gray-700 outline-none cursor-pointer"
                    >
                      <option value="default">Sắp xếp: Mặc định (Nhóm, Tên)</option>
                      <option value="name">Họ tên HS (theo Tên)</option>
                      <option value="group">Nhóm / Lớp</option>
                      <option value="phone">Số điện thoại</option>
                      <option value="startDate">Ngày bắt đầu</option>
                      <option value="endDate">Ngày kết thúc</option>
                      <option value="expected">Số buổi dự kiến</option>
                      <option value="attended">Số buổi đã dạy</option>
                      <option value="absent">Số buổi vắng</option>
                      <option value="tuition">Tình trạng nợ học phí</option>
                    </select>
                  </div>
                  {listSort.key !== 'default' && (
                    <button
                      type="button"
                      onClick={() => setListSort(prev => ({ ...prev, dir: prev.dir === 'asc' ? 'desc' : 'asc' }))}
                      className="min-h-[38px] px-3 bg-blue-50 text-blue-700 border border-blue-200 rounded-xl text-xs font-black flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {listSort.dir === 'asc' ? <ArrowUp className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />}
                      <span>{listSort.dir === 'asc' ? 'Tăng' : 'Giảm'}</span>
                    </button>
                  )}
                </div>

                {/* GIAO DIỆN THẺ GỌN DỄ THAO TÁC TRÊN MOBILE & TABLET (< lg) */}
                <div className="lg:hidden p-3 sm:p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50/60">
                  {filteredStudents.map((student, idx) => {
                    const stats = calculateStudentStats(student);
                    const tuition = analyzeStudentTuition(student);
                    const nonSessionTags = tuition.allTags.filter(t => !isSessionFeeTag(t));
                    const compactSessions = formatSessionTagsCompact(tuition.sessionTags);
                    const phone = String(student['SỐ ĐIỆN THOẠI 1'] || student['SỐ ĐIỆN THOẠI 2'] || '').trim();
                    const groupLabel = String(student['KHỐI']).startsWith('Nhóm') ? student['KHỐI'] : `Nhóm ${student['KHỐI']}`;

                    return (
                      <div
                        key={student.rowIndex || idx}
                        className="bg-white rounded-2xl border border-gray-200/90 shadow-xs p-3.5 flex flex-col gap-3"
                      >
                        {/* Tên & Nhóm */}
                        <div className="flex items-start justify-between gap-2">
                          <div
                            className="min-w-0 flex-1 cursor-pointer"
                            onClick={() => setSelectedStudentForReport(student)}
                          >
                            <h3 className="text-[15px] font-black text-blue-950 leading-snug break-words">
                              {student['HỌ TÊN HS']}
                            </h3>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                              <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black uppercase border ${getGradeColor(student['KHỐI'])}`}>
                                {groupLabel}
                              </span>
                              {student['TÊN LỚP'] && (
                                <span className="text-[11px] font-semibold text-gray-500">
                                  Lớp {student['TÊN LỚP']}
                                </span>
                              )}
                            </div>
                          </div>
                          {(student['NGÀY BẮT ĐẦU'] || stats.endDate) && (
                            <span className="text-[10px] font-mono font-bold text-gray-400 bg-slate-50 border border-gray-100 px-2 py-1 rounded-lg shrink-0 text-right leading-tight">
                              {formatDateVN(student['NGÀY BẮT ĐẦU']) || '---'}
                              {stats.endDate ? (
                                <span className="block text-[9px] text-gray-400">→ {formatDateVN(stats.endDate)}</span>
                              ) : null}
                            </span>
                          )}
                        </div>

                        {/* Chỉ số buổi học */}
                        <div className="grid grid-cols-3 gap-1.5 bg-slate-50 rounded-xl p-2 border border-gray-100 text-center">
                          <div>
                            <span className="text-[9px] font-black text-gray-400 uppercase block leading-none">Dự kiến</span>
                            <span className="text-sm font-black text-blue-900 mt-1 block leading-none">{stats.expected}</span>
                          </div>
                          <div className="border-x border-gray-200/80">
                            <span className="text-[9px] font-black text-gray-400 uppercase block leading-none">Đã dạy</span>
                            <span className="text-sm font-black text-emerald-600 mt-1 block leading-none">{stats.attended}</span>
                          </div>
                          <div>
                            <span className="text-[9px] font-black text-gray-400 uppercase block leading-none">Vắng</span>
                            <span className="text-sm font-black text-red-500 mt-1 block leading-none">{stats.vắng}</span>
                          </div>
                        </div>

                        {/* Thẻ học phí */}
                        {(nonSessionTags.length > 0 || compactSessions.length > 0 || tuition.unpaidItems.length > 0 || stats.isFinished) && (
                          <div className="flex flex-wrap gap-1.5">
                            {nonSessionTags.map(f => (
                              <span
                                key={f}
                                className={`text-[10px] px-2 py-0.5 rounded-md border font-black uppercase ${
                                  isSemesterFeeTag(f)
                                    ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                }`}
                              >
                                {f}
                              </span>
                            ))}
                            {compactSessions.map((rangeLabel, rIdx) => (
                              <span
                                key={`mb-${rIdx}`}
                                title={tuition.sessionTags.join(' ')}
                                className="text-[10px] bg-amber-50 text-amber-800 px-2 py-0.5 rounded-md border border-amber-200 font-black"
                              >
                                {rangeLabel} ({tuition.paidSessionsCount}/{tuition.studiedCount})
                              </span>
                            ))}
                            {tuition.unpaidItems.length > 0 ? (
                              tuition.primaryMode === 'session' && tuition.unpaidItems.length > 4 ? (
                                <span className="text-[10px] bg-red-50 text-red-700 px-2 py-0.5 rounded-md border border-red-200 font-black">
                                  Thiếu {tuition.unpaidLabels}
                                </span>
                              ) : (
                                tuition.unpaidItems.map(m => (
                                  <span key={m} className="text-[10px] bg-red-50 text-red-700 px-2 py-0.5 rounded-md border border-red-200 font-black uppercase">
                                    Nợ {m}
                                  </span>
                                ))
                              )
                            ) : stats.isFinished ? (
                              <span className="text-[10px] bg-blue-50 text-blue-800 px-2 py-0.5 rounded-md border border-blue-200 font-black uppercase">
                                Đã kết thúc
                              </span>
                            ) : null}
                          </div>
                        )}

                        {/* Hàng nút thao tác dễ chạm */}
                        <div className={`grid ${phone ? 'grid-cols-3' : 'grid-cols-2'} gap-2 pt-1 border-t border-gray-100 mt-auto`}>
                          {phone && (
                            <a
                              href={`tel:${phone}`}
                              className="min-h-[40px] px-2 py-2 bg-emerald-50 hover:bg-emerald-100 active:scale-95 text-emerald-700 border border-emerald-200 rounded-xl text-[11px] font-black flex items-center justify-center gap-1 transition-all touch-manipulation"
                            >
                              <Phone className="h-3.5 w-3.5 shrink-0" />
                              <span>Gọi PH</span>
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedStudentForReport(student)}
                            className="min-h-[40px] px-2 py-2 bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-700 border border-slate-200 rounded-xl text-[11px] font-black flex items-center justify-center gap-1 transition-all cursor-pointer touch-manipulation"
                          >
                            <FileText className="h-3.5 w-3.5 shrink-0" />
                            <span>Báo cáo</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => { 
                              setTempSelection(student['HỌ TÊN HS']);
                              setSelectedForEdit(student); 
                              setActiveTab('update'); 
                            }}
                            className="min-h-[40px] px-2 py-2 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white rounded-xl text-[11px] font-black flex items-center justify-center gap-1 shadow-xs transition-all cursor-pointer touch-manipulation"
                          >
                            <Pencil className="h-3.5 w-3.5 shrink-0" />
                            <span>SỬA</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* BẢNG GỌN GÀNG TRÊN MÁY TÍNH (>= lg) */}
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 text-gray-500 text-[11px] uppercase font-black border-b border-gray-200/80 select-none">
                      <tr>
                        {([
                          { key: 'name', label: 'Họ tên HS', align: 'left', cls: 'px-4 py-3.5' },
                          { key: 'group', label: 'Nhóm / Lớp', align: 'left', cls: 'px-3 py-3.5' },
                          { key: 'phone', label: 'SĐT', align: 'left', cls: 'px-3 py-3.5' },
                          { key: 'startDate', label: 'Ngày BĐ', align: 'center', cls: 'px-3 py-3.5' },
                          { key: 'endDate', label: 'Ngày KT', align: 'center', cls: 'px-3 py-3.5' },
                          { key: 'expected', label: 'Dự kiến', align: 'center', cls: 'px-2.5 py-3.5' },
                          { key: 'attended', label: 'Đã dạy', align: 'center', cls: 'px-2.5 py-3.5' },
                          { key: 'absent', label: 'Vắng', align: 'center', cls: 'px-2.5 py-3.5' },
                          { key: 'tuition', label: 'Học phí', align: 'right', cls: 'px-3 py-3.5' }
                        ] as const).map(col => {
                          const isActive = listSort.key === col.key;
                          const justify = col.align === 'center' ? 'justify-center' : col.align === 'right' ? 'justify-end' : 'justify-start';
                          return (
                            <th
                              key={col.key}
                              onClick={() => handleListSort(col.key)}
                              title={`Bấm để sắp xếp theo ${col.label}`}
                              className={`${col.cls} cursor-pointer group/th transition-colors whitespace-nowrap hover:bg-blue-50/70 hover:text-blue-700 ${
                                isActive ? 'bg-blue-50/80 text-blue-700' : ''
                              }`}
                            >
                              <div className={`flex items-center gap-1 ${justify}`}>
                                <span>{col.label}</span>
                                {isActive ? (
                                  listSort.dir === 'asc' ? (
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
                        <th className="px-4 py-3.5 text-center whitespace-nowrap">Hành động</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-sm">
                      {filteredStudents.map((student, idx) => {
                        const stats = calculateStudentStats(student);
                        return (
                          <tr key={student.rowIndex || idx} className="hover:bg-blue-50/50 transition-colors group">
                            <td 
                              className="px-4 py-3.5 font-bold text-gray-800 group-hover:text-blue-700 transition-colors cursor-pointer"
                              onClick={() => setSelectedStudentForReport(student)}
                              title="Bấm để xem báo cáo học tập"
                            >
                              <div className="flex items-center gap-1.5">
                                <span>{student['HỌ TÊN HS']}</span>
                                <ExternalLink className="h-3 w-3 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                              </div>
                            </td>
                            <td className="px-3 py-3.5 whitespace-nowrap">
                              <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black mr-1.5 uppercase border ${getGradeColor(student['KHỐI'])}`}>
                                {String(student['KHỐI']).startsWith('Nhóm') ? student['KHỐI'] : `Nhóm ${student['KHỐI']}`}
                              </span>
                              <span className="text-xs font-medium text-gray-600">{student['TÊN LỚP']}</span>
                            </td>
                            <td className="px-3 py-3.5 whitespace-nowrap">
                              <a 
                                href={`tel:${student['SỐ ĐIỆN THOẠI 1']}`} 
                                className="inline-block text-xs font-bold text-blue-700 hover:underline hover:text-blue-800 transition-all"
                              >
                                {student['SỐ ĐIỆN THOẠI 1']}
                              </a>
                            </td>
                            <td className="px-3 py-3.5 text-xs font-mono font-bold text-gray-500 text-center whitespace-nowrap">{formatDateVN(student['NGÀY BẮT ĐẦU'])}</td>
                            <td className="px-3 py-3.5 text-xs font-mono font-bold text-gray-400 text-center whitespace-nowrap">{formatDateVN(stats.endDate)}</td>
                            <td className="px-2.5 py-3.5 text-center">
                              <span className="text-blue-900 font-black text-xs">{stats.expected}</span>
                            </td>
                            <td className="px-2.5 py-3.5 text-center">
                              <span className="text-emerald-600 font-black text-xs">{stats.attended}</span>
                            </td>
                            <td className="px-2.5 py-3.5 text-center">
                              <span className="text-red-500 font-black text-xs">{stats.vắng}</span>
                            </td>
                            <td className="px-3 py-3.5 text-right">
                              {(() => {
                                const tuition = analyzeStudentTuition(student);
                                const nonSessionTags = tuition.allTags.filter(t => !isSessionFeeTag(t));
                                const compactSessions = formatSessionTagsCompact(tuition.sessionTags);

                                return (
                                  <div className="flex flex-col items-end gap-1">
                                    <div className="flex flex-wrap gap-1 justify-end">
                                      {nonSessionTags.map(f => (
                                        <span
                                          key={f}
                                          className={`text-[9px] px-2 py-0.5 rounded-md border font-black uppercase tracking-tight ${
                                            isSemesterFeeTag(f)
                                              ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
                                              : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                          }`}
                                        >
                                          {f}
                                        </span>
                                      ))}
                                      {compactSessions.map((rangeLabel, rIdx) => (
                                        <span
                                          key={`b-${rIdx}`}
                                          title={tuition.sessionTags.join(' ')}
                                          className="text-[9px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded-md border border-amber-200 font-black tracking-tight"
                                        >
                                          {rangeLabel} ({tuition.paidSessionsCount}/{tuition.studiedCount} buổi)
                                        </span>
                                      ))}
                                    </div>
                                    {tuition.unpaidItems.length > 0 ? (
                                      <div className="flex flex-wrap gap-1 justify-end">
                                        {tuition.primaryMode === 'session' && tuition.unpaidItems.length > 4 ? (
                                          <span className="text-[9px] bg-red-50 text-red-700 px-2 py-0.5 rounded-md border border-red-200 font-black tracking-tight">
                                            Thiếu {tuition.unpaidLabels}
                                          </span>
                                        ) : (
                                          tuition.unpaidItems.map(m => (
                                            <span key={m} className="text-[9px] bg-red-50 text-red-700 px-2 py-0.5 rounded-md border border-red-200 font-black uppercase tracking-tight">
                                              Nợ {m}
                                            </span>
                                          ))
                                        )}
                                      </div>
                                    ) : stats.isFinished ? (
                                      <span className="text-[9px] bg-blue-50 text-blue-800 px-2 py-0.5 rounded-md border border-blue-200 font-black uppercase tracking-tight">Đã kết thúc</span>
                                    ) : null}
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="px-4 py-3.5 text-center whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedStudentForReport(student)}
                                  title="Xem báo cáo học sinh"
                                  className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition-all cursor-pointer"
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                </button>
                                <button 
                                  type="button"
                                  onClick={() => { 
                                    setTempSelection(student['HỌ TÊN HS']);
                                    setSelectedForEdit(student); 
                                    setActiveTab('update'); 
                                  }}
                                  className="bg-blue-600 text-white hover:bg-blue-700 px-3.5 py-2 rounded-xl text-[11px] font-black transition-all shadow-xs active:scale-95 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Pencil className="h-3 w-3" />
                                  <span>SỬA</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === 'attendance' && (
          <Attendance students={students} onRefresh={loadData} />
        )}

        {activeTab === 'tuition' && (
          <TuitionManagement students={students} onRefresh={loadData} />
        )}

        {activeTab === 'add' && (
          <div className="max-w-5xl mx-auto">
            <StudentForm 
              title="Ghi danh học sinh mới" 
              onSubmit={handleAddStudent}
              teacherSchedules={teacherSchedules}
              existingGroups={activeGrades}
              students={students}
            />
          </div>
        )}

        {activeTab === 'update' && (
          <div className="max-w-5xl mx-auto space-y-8">
            <div className="bg-white p-8 rounded-2xl shadow-xl border border-blue-50">
               <h3 className="font-black text-blue-900 mb-6 flex items-center gap-3 uppercase tracking-tight">
                 <div className="p-2 bg-blue-100 rounded-lg">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 text-blue-700" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                 </div>
                 TRÌNH QUẢN LÝ CẬP NHẬT
               </h3>
               
               {/* Search and Filters for Update Tab */}
               <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                 <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-gray-400">
                      <Search className="h-4 w-4" />
                    </span>
                    <input 
                      type="text"
                      placeholder="Tìm theo tên học sinh, SĐT, nhóm, lớp (có hoặc không dấu)..."
                      value={updateSearchTerm}
                      onChange={(e) => setUpdateSearchTerm(e.target.value)}
                      className="w-full pl-11 pr-10 py-4 border border-gray-100 bg-slate-50/50 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none shadow-sm font-bold text-sm text-gray-700 transition-all"
                    />
                    {updateSearchTerm && (
                      <button
                        type="button"
                        onClick={() => setUpdateSearchTerm('')}
                        className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-gray-400 hover:text-gray-700 cursor-pointer"
                        title="Xoá tìm kiếm"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                 <div className="relative">
                   <select 
                     value={updateFilterGrade}
                     onChange={(e) => setUpdateFilterGrade(e.target.value)}
                     className="w-full px-4 py-4 border border-gray-100 bg-slate-50/50 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none shadow-sm font-black text-[11px] text-blue-800 uppercase tracking-widest transition-all"
                   >
                     <option value="">Lọc theo Nhóm</option>
                     {activeGrades.map((grade) => (
                       <option key={grade} value={grade}>{String(grade).startsWith('Nhóm') ? grade : `Nhóm ${grade}`}</option>
                     ))}
                   </select>
                 </div>
               </div>

               <div className="flex flex-col md:flex-row gap-4">
                 <select 
                    className="flex-grow p-4 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none shadow-md font-bold text-gray-700 bg-white"
                    onChange={(e) => {
                      setTempSelection(e.target.value);
                      setSelectedForEdit(null); // Reset form visibility when selection changes
                    }}
                    value={tempSelection}
                 >
                    <option value="">-- Kết quả tìm thấy: {filteredForUpdate.length} học sinh --</option>
                    {filteredForUpdate.map((s, idx) => (
                      <option key={idx} value={s['HỌ TÊN HS']}>
                        {s['HỌ TÊN HS']} ({String(s['KHỐI']).startsWith('Nhóm') ? s['KHỐI'] : `Nhóm ${s['KHỐI']}`} - Lớp {s['TÊN LỚP']})
                      </option>
                    ))}
                 </select>
                 <button
                  onClick={() => {
                    const student = students.find(s => s['HỌ TÊN HS'] === tempSelection);
                    if(student) setSelectedForEdit(student);
                    else alert("Vui lòng chọn học sinh hợp lệ!");
                  }}
                  disabled={!tempSelection}
                  className={`px-8 py-4 rounded-xl font-black shadow-lg transition-all active:scale-95 flex items-center justify-center gap-2 cursor-pointer ${
                    tempSelection 
                    ? 'bg-blue-700 text-white hover:bg-blue-800' 
                    : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                  }`}
                 >
                   MỞ BIỂU MẪU CẬP NHẬT
                 </button>

                 <button
                  type="button"
                  id="btn-delete-student-update-tab"
                  onClick={() => {
                    const student = students.find(s => s['HỌ TÊN HS'] === tempSelection) || selectedForEdit;
                    if (student) {
                      handleDeleteStudentRequest(student);
                    } else {
                      alert("Vui lòng chọn học sinh cần xóa trong danh sách!");
                    }
                  }}
                  disabled={!tempSelection && !selectedForEdit}
                  className={`px-6 py-4 rounded-xl font-black shadow-lg transition-all active:scale-95 flex items-center justify-center gap-2 cursor-pointer ${
                    tempSelection || selectedForEdit
                    ? 'bg-red-600 hover:bg-red-700 text-white shadow-red-200' 
                    : 'bg-gray-100 text-gray-300 cursor-not-allowed'
                  }`}
                  title="Xóa học sinh này và bỏ trống các ô trong Datasheet"
                 >
                   <Trash2 className="h-5 w-5" />
                   XÓA HỌC SINH
                 </button>
               </div>
            </div>

            {selectedForEdit && (
              <div className="animate-slideUp">
                <StudentForm 
                  title={`Hiệu chỉnh: ${selectedForEdit['HỌ TÊN HS']}`} 
                  initialData={selectedForEdit}
                  onSubmit={handleUpdateStudent}
                  onDelete={handleDeleteStudentRequest}
                  teacherSchedules={teacherSchedules}
                  existingGroups={activeGrades}
                  students={students}
                />
              </div>
            )}
          </div>
        )}

        {activeTab === 'stats' && (
          <Statistics students={sortedStudents} />
        )}

        {activeTab === 'teacherSchedule' && (
          <TeacherScheduleComponent onRefresh={loadData} students={students} />
        )}
      </main>

      <footer className="bg-white border-t border-gray-100 py-10 mt-auto">
        <div className="container mx-auto px-4 flex flex-col md:flex-row justify-between items-center gap-6">
          <div className="flex items-center gap-3">
             <div className="w-10 h-10 bg-blue-800 rounded-xl flex items-center justify-center shadow-lg">
               <span className="text-white font-black text-lg">HA</span>
             </div>
             <div>
              <span className="text-[10px] text-gray-400 font-black uppercase tracking-[0.2em] block">Hệ Thống Quản Lý</span>
              <span className="text-sm text-blue-900 font-black">LÊ HOÀ HIỆP © 2024</span>
             </div>
          </div>
          <div className="text-xs md:text-sm font-black text-gray-400 italic">
            Create by Hoà Hiệp - 0983.676.470
          </div>
        </div>
      </footer>

      {/* Modal xác nhận xóa học sinh & bỏ trống ô Datasheet */}
      {studentToDelete && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl border border-red-100 animate-scaleUp">
            <div className="flex items-center gap-3.5 mb-5 text-red-600">
              <div className="p-3 bg-red-100 rounded-2xl">
                <Trash2 className="h-7 w-7 text-red-600" />
              </div>
              <div>
                <h3 className="text-xl font-black text-gray-900 tracking-tight">XÁC NHẬN XÓA HỌC SINH</h3>
                <p className="text-xs text-red-600 font-bold uppercase tracking-wider">Hành động này không thể hoàn tác</p>
              </div>
            </div>

            <div className="bg-slate-50 rounded-2xl p-4 border border-gray-100 mb-5 space-y-2.5">
              <div className="flex justify-between items-center text-sm">
                <span className="text-gray-500 font-bold">Họ và tên:</span>
                <span className="font-black text-blue-900 text-base">{studentToDelete['HỌ TÊN HS']}</span>
              </div>
              <div className="flex justify-between items-center text-sm">
                <span className="text-gray-500 font-bold">Nhóm / Lớp:</span>
                <span className="font-bold text-gray-800">
                  {String(studentToDelete['KHỐI']).startsWith('Nhóm') ? studentToDelete['KHỐI'] : `Nhóm ${studentToDelete['KHỐI']}`} - Lớp {studentToDelete['TÊN LỚP']}
                </span>
              </div>
              {studentToDelete['SỐ ĐIỆN THOẠI 1'] && (
                <div className="flex justify-between items-center text-sm">
                  <span className="text-gray-500 font-bold">Số điện thoại:</span>
                  <span className="font-mono font-bold text-gray-700">{studentToDelete['SỐ ĐIỆN THOẠI 1']}</span>
                </div>
              )}
              <div className="flex justify-between items-center text-xs pt-2 border-t border-gray-200/60">
                <span className="text-gray-400 font-semibold">Vị trí Datasheet:</span>
                <span className="font-mono font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                  Dòng {studentToDelete.rowIndex || 'N/A'}
                </span>
              </div>
            </div>

            <div className="p-3.5 bg-amber-50 rounded-2xl border border-amber-200 mb-6 flex gap-3 items-start">
              <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
              <p className="text-xs text-amber-900 leading-relaxed font-semibold">
                Ứng dụng sẽ xóa toàn bộ ký tự thông tin của học sinh này ở tất cả các ô trong Datasheet (Google Sheets) và bỏ trống các ô đó theo đúng yêu cầu.
              </p>
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setStudentToDelete(null)}
                disabled={isDeleting}
                className="px-5 py-3 rounded-xl font-bold text-sm text-gray-600 hover:text-gray-800 hover:bg-gray-100 transition-all cursor-pointer"
              >
                HỦY BỎ
              </button>
              <button
                type="button"
                id="btn-confirm-delete-student"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="px-6 py-3 bg-red-600 hover:bg-red-700 disabled:bg-red-400 text-white font-black text-sm rounded-xl shadow-lg shadow-red-200 transition-all flex items-center gap-2 cursor-pointer active:scale-95"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    ĐANG XÓA...
                  </>
                ) : (
                  <>
                    <Trash2 className="h-4 w-4" />
                    XÁC NHẬN XÓA
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedStudentForReport && (
        <StudentReportModal 
          student={selectedStudentForReport}
          modelMode={modelMode}
          onClose={() => setSelectedStudentForReport(null)}
        />
      )}
    </div>
  );
};

export default App;
