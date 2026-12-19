
import React, { useState, useEffect, useMemo } from 'react';
import { Student, TeacherSchedule } from '../types';
import { Loader2 } from 'lucide-react';
import {
  TuitionPaymentMode,
  parseFeeTags,
  sortFeeTags,
  checkFeesIncludeMonth,
  checkFeesIncludeSemester,
  getStudentStudyMetrics,
  isMonthFeeTag,
  isSessionFeeTag,
  isSemesterFeeTag,
  getSessionNumber,
  cleanDateStr,
  parseScheduleEntries,
  serializeScheduleEntries
} from '../utils';

interface StudentFormProps {
  initialData?: Partial<Student>;
  onSubmit: (data: Partial<Student>) => void | Promise<void>;
  onDelete?: (student: Partial<Student>) => void;
  title: string;
  teacherSchedules?: TeacherSchedule[];
  existingGroups?: string[];
  students?: Student[];
}

const formatDateVN = (dateStr: string): string => {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return dateStr;
};

const StudentForm: React.FC<StudentFormProps> = ({ 
  initialData, 
  onSubmit, 
  onDelete,
  title, 
  teacherSchedules = [],
  existingGroups = [],
  students = []
}) => {
  const [formData, setFormData] = useState<Partial<Student>>({
    'HỌ TÊN HS': '',
    'KHỐI': '',
    'TÊN LỚP': '',
    'SỐ ĐIỆN THOẠI 1': '',
    'SỐ ĐIỆN THOẠI 2': '',
    'NGÀY BẮT ĐẦU': cleanDateStr(new Date()),
    'LỊCH HỌC': '',
    'ĐIỂM DANH HS': '',
    'ĐÓNG HỌC PHÍ': '',
  });

  const [isTutoring, setIsTutoring] = useState(false);
  const [isDroppedOut, setIsDroppedOut] = useState(false);
  const [isCustomGroup, setIsCustomGroup] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [scheduleNotice, setScheduleNotice] = useState<{ text: string; type: 'success' | 'info' | 'error' } | null>(null);

  const showScheduleNotice = (text: string, type: 'success' | 'info' | 'error' = 'success') => {
    setScheduleNotice({ text, type });
    setTimeout(() => {
      setScheduleNotice(prev => (prev?.text === text ? null : prev));
    }, 5000);
  };

  useEffect(() => {
    if (initialData) {
      const sanitized = { ...initialData };
      if (sanitized['NGÀY BẮT ĐẦU']) {
        sanitized['NGÀY BẮT ĐẦU'] = cleanDateStr(sanitized['NGÀY BẮT ĐẦU']);
      }
      
      const khoiValue = String(sanitized['KHỐI'] || '');
      if (khoiValue === 'Đã thôi học') {
        setIsDroppedOut(true);
        setIsTutoring(false);
        sanitized['KHỐI'] = '';
      } else if (khoiValue === 'Kèm riêng' || khoiValue === 'Nhóm kèm riêng') {
        setIsDroppedOut(false);
        setIsTutoring(true);
        sanitized['KHỐI'] = '';
      } else {
        setIsTutoring(false);
        setIsDroppedOut(false);
      }

      setFormData(prev => ({ ...prev, ...sanitized }));

      const initTags = parseFeeTags(sanitized['ĐÓNG HỌC PHÍ']);
      if (initTags.some(isSessionFeeTag) && !initTags.some(isMonthFeeTag)) {
        setFeeMode('session');
        const maxB = initTags.filter(isSessionFeeTag).reduce((m, t) => Math.max(m, getSessionNumber(t)), 0);
        setSessionFeeLimit(Math.max(20, maxB + 4));
      } else if (initTags.some(isSemesterFeeTag) && !initTags.some(isMonthFeeTag)) {
        setFeeMode('semester');
      } else {
        setFeeMode('monthly');
      }
    }
  }, [initialData]);

  const [viewDate, setViewDate] = useState(new Date());
  const [absenceViewDate, setAbsenceViewDate] = useState(new Date());
  const [feeYear, setFeeYear] = useState(new Date().getFullYear());
  const [feeMode, setFeeMode] = useState<TuitionPaymentMode>('monthly');
  const [sessionFeeLimit, setSessionFeeLimit] = useState(20);
  const [selectedTeacherSchedule, setSelectedTeacherSchedule] = useState<string>('');
  const [scheduleEditMode, setScheduleEditMode] = useState<'study' | 'holiday'>('study');

  useEffect(() => {
    if (formData['KHỐI'] && teacherSchedules.length > 0) {
      const match = teacherSchedules.find(s => 
        String(s['TÊN NHÓM'] || s['KHỐI']) === String(formData['KHỐI']) ||
        String(s['KHỐI']) === String(formData['KHỐI'])
      );
      if (match) {
        setSelectedTeacherSchedule(String(match['TÊN NHÓM'] || match['KHỐI']));
      }
    }
  }, [formData['KHỐI'], teacherSchedules]);

  const availableGroups = useMemo(() => {
    const groupsSet = new Set<string>();
    
    // 1. Chỉ lấy các nhóm thực tế đang tồn tại từ danh sách học sinh
    if (students && students.length > 0) {
      students.forEach(s => {
        const g = String(s['KHỐI'] || '').trim();
        if (g && g !== 'undefined' && g !== 'null' && g !== 'Đã thôi học' && g !== 'Kèm riêng' && g !== 'Nhóm kèm riêng') {
          groupsSet.add(g);
        }
      });
    } else if (existingGroups && existingGroups.length > 0) {
      existingGroups.forEach(g => {
        const trimmed = String(g || '').trim();
        if (trimmed && trimmed !== 'undefined' && trimmed !== 'null' && trimmed !== 'Đã thôi học' && trimmed !== 'Kèm riêng' && trimmed !== 'Nhóm kèm riêng') {
          groupsSet.add(trimmed);
        }
      });
    }

    // 2. Thêm nhóm hiện tại của học sinh đang sửa nếu có
    if (initialData?.['KHỐI']) {
      const g = String(initialData['KHỐI']).trim();
      if (g && g !== 'undefined' && g !== 'null' && g !== 'Đã thôi học' && g !== 'Kèm riêng' && g !== 'Nhóm kèm riêng') {
        groupsSet.add(g);
      }
    }

    // Tuyệt đối không lấy nhóm từ teacherSchedules (không hiện nhóm giáo viên)

    return Array.from(groupsSet).sort((a, b) => {
      const nA = parseInt(a);
      const nB = parseInt(b);
      if (!isNaN(nA) && !isNaN(nB)) return nA - nB;
      if (!isNaN(nA)) return -1;
      if (!isNaN(nB)) return 1;
      return a.localeCompare(b, 'vi');
    });
  }, [students, existingGroups, initialData]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const formStudyMetrics = useMemo(() => getStudentStudyMetrics(formData), [formData['LỊCH HỌC'], formData['ĐIỂM DANH HS']]);

  const handleCheckboxMonth = (month: number) => {
    const tagWithYear = `T${month}/${feeYear}`;
    const tagWithoutYear = `T${month}`;
    const tags = parseFeeTags(formData['ĐÓNG HỌC PHÍ']);
    const isPaid = checkFeesIncludeMonth(tags, month, feeYear);
    const newTags = isPaid
      ? tags.filter(t => t !== tagWithYear && t !== tagWithoutYear)
      : [...tags, tagWithYear];
    setFormData(prev => ({ ...prev, 'ĐÓNG HỌC PHÍ': sortFeeTags(newTags).join(' ') }));
  };

  const handleToggleSessionFee = (sessionNum: number) => {
    const tag = `B${sessionNum}`;
    const tags = parseFeeTags(formData['ĐÓNG HỌC PHÍ']);
    const newTags = tags.includes(tag) ? tags.filter(t => t !== tag) : [...tags, tag];
    setFormData(prev => ({ ...prev, 'ĐÓNG HỌC PHÍ': sortFeeTags(newTags).join(' ') }));
  };

  const handleFillStudiedSessions = () => {
    const count = formStudyMetrics.studiedCount;
    if (count <= 0) return;
    const tagSet = new Set(parseFeeTags(formData['ĐÓNG HỌC PHÍ']));
    for (let i = 1; i <= count; i++) {
      tagSet.add(`B${i}`);
    }
    setFormData(prev => ({ ...prev, 'ĐÓNG HỌC PHÍ': sortFeeTags(Array.from(tagSet)).join(' ') }));
  };

  const handleClearSessionFees = () => {
    const tags = parseFeeTags(formData['ĐÓNG HỌC PHÍ']).filter(t => !isSessionFeeTag(t));
    setFormData(prev => ({ ...prev, 'ĐÓNG HỌC PHÍ': sortFeeTags(tags).join(' ') }));
  };

  const handleToggleSemesterFee = (hk: 'HK1' | 'HK2') => {
    const tags = parseFeeTags(formData['ĐÓNG HỌC PHÍ']);
    const hasHk = checkFeesIncludeSemester(tags, hk);
    const newTags = hasHk
      ? tags.filter(t => t.toUpperCase() !== hk && !t.toUpperCase().startsWith(`${hk}/`))
      : [...tags, hk];
    setFormData(prev => ({ ...prev, 'ĐÓNG HỌC PHÍ': sortFeeTags(newTags).join(' ') }));
  };

  const handleInsertTeacherSchedule = () => {
    const startDate = formData['NGÀY BẮT ĐẦU'];

    if (!startDate) {
      alert("Vui lòng chọn NGÀY BẮT ĐẦU học của học sinh trước khi chèn lịch dạy!");
      return;
    }

    const schedKey = selectedTeacherSchedule || formData['KHỐI'];

    if (!schedKey) {
      alert("Vui lòng chọn một lịch dạy của giáo viên trong danh sách để chèn!");
      return;
    }

    const teacherSched = teacherSchedules.find(s => 
      String(s['TÊN NHÓM'] || s['KHỐI']) === String(schedKey) ||
      String(s['KHỐI']) === String(schedKey) ||
      String(s['TÊN NHÓM']) === String(schedKey)
    );
    
    if (!teacherSched) {
      alert(`Không tìm thấy lịch dạy "${schedKey}" trong hệ thống!`);
      return;
    }

    const cleanStart = cleanDateStr(startDate);
    const { studyDates: teacherDates, holidayDates: teacherHolidays } = parseScheduleEntries(teacherSched['NGÀY DẠY TRONG THÁNG']);
    const validDates = teacherDates.filter(d => d >= cleanStart);
    const validHolidays = teacherHolidays.filter(d => d >= cleanStart);
    const skippedCount = teacherDates.length - validDates.length;

    if (validDates.length === 0 && validHolidays.length === 0) {
      alert(`Lịch dạy "${schedKey}" không có buổi nào kể từ ngày bắt đầu (${cleanStart}) của học sinh!`);
      return;
    }

    const { studyDates: currentStudy, holidayDates: currentHolidays } = parseScheduleEntries(formData['LỊCH HỌC']);
    const combinedStr = serializeScheduleEntries(
      [...currentStudy, ...validDates],
      [...currentHolidays, ...validHolidays]
    );

    setFormData(prev => ({ ...prev, 'LỊCH HỌC': combinedStr }));
    const skippedNote = skippedCount > 0 ? ` (đã bỏ qua ${skippedCount} ngày trước ngày bắt đầu ${formatDateVN(cleanStart)})` : '';
    showScheduleNotice(`✓ Đã chèn ${validDates.length} buổi dạy từ lịch "${schedKey}"${skippedNote}.`, 'success');
  };

  // Chèn lịch giáo viên chọn bắt đầu từ hôm nay (và không trước ngày bắt đầu học của HS)
  const handleInsertTeacherScheduleFromToday = () => {
    const schedKey = selectedTeacherSchedule || formData['KHỐI'];

    if (!schedKey) {
      showScheduleNotice('Vui lòng chọn một lịch dạy của giáo viên trong danh sách để chèn!', 'error');
      return;
    }

    const teacherSched = teacherSchedules.find(s => 
      String(s['TÊN NHÓM'] || s['KHỐI']) === String(schedKey) ||
      String(s['KHỐI']) === String(schedKey) ||
      String(s['TÊN NHÓM']) === String(schedKey)
    );
    
    if (!teacherSched) {
      showScheduleNotice(`Không tìm thấy lịch dạy "${schedKey}" trong hệ thống!`, 'error');
      return;
    }

    const today = cleanDateStr(new Date());
    const cleanStart = cleanDateStr(formData['NGÀY BẮT ĐẦU']);
    // Bắt đầu từ hôm nay, đồng thời không chèn ngày trước ngày HS bắt đầu học
    const minDate = cleanStart && cleanStart > today ? cleanStart : today;

    const { studyDates: teacherDates, holidayDates: teacherHolidays } = parseScheduleEntries(teacherSched['NGÀY DẠY TRONG THÁNG']);
    const validDates = teacherDates.filter(d => d >= minDate);
    const validHolidays = teacherHolidays.filter(d => d >= minDate);

    if (validDates.length === 0 && validHolidays.length === 0) {
      showScheduleNotice(`Lịch dạy "${schedKey}" không có buổi nào từ ngày ${formatDateVN(minDate)} trở đi!`, 'info');
      return;
    }

    const { studyDates: currentStudy, holidayDates: currentHolidays } = parseScheduleEntries(formData['LỊCH HỌC']);
    const combinedStr = serializeScheduleEntries(
      [...currentStudy, ...validDates],
      [...currentHolidays, ...validHolidays]
    );

    setFormData(prev => ({ ...prev, 'LỊCH HỌC': combinedStr }));
    const startNote = cleanStart && cleanStart > today ? ` (theo ngày bắt đầu ${formatDateVN(cleanStart)})` : ` (${formatDateVN(today)})`;
    showScheduleNotice(`✓ Đã chèn ${validDates.length} buổi từ hôm nay${startNote} của lịch "${schedKey}".`, 'success');
  };

  // Xóa hết lịch học của học sinh từ hôm nay đến hết tương lai (giữ lại các buổi trước hôm nay)
  const handleClearScheduleFromToday = () => {
    const today = cleanDateStr(new Date());
    const { studyDates: currentStudy, holidayDates: currentHolidays } = parseScheduleEntries(formData['LỊCH HỌC']);

    const remainingStudy = currentStudy.filter(d => d < today);
    const remainingHolidays = currentHolidays.filter(d => d < today);
    const removedCount = (currentStudy.length - remainingStudy.length) + (currentHolidays.length - remainingHolidays.length);

    if (removedCount === 0) {
      showScheduleNotice(`Không có buổi học nào từ hôm nay (${formatDateVN(today)}) trở đi để xóa.`, 'info');
      return;
    }

    setFormData(prev => ({ ...prev, 'LỊCH HỌC': serializeScheduleEntries(remainingStudy, remainingHolidays) }));
    showScheduleNotice(
      `✓ Đã xóa ${removedCount} buổi từ hôm nay (${formatDateVN(today)}) về sau (giữ lại ${remainingStudy.length} buổi học trước đó).`,
      'success'
    );
  };

  const handleClearSchedule = () => {
    setFormData(prev => ({ ...prev, 'LỊCH HỌC': '' }));
    showScheduleNotice('Đã xóa toàn bộ lịch học dự kiến.', 'info');
  };

  const daysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();
  const firstDayOfMonth = (year: number, month: number) => new Date(year, month, 1).getDay();

  const toggleDate = (dateStr: string, field: 'LỊCH HỌC' | 'ĐIỂM DANH HS') => {
    if (field === 'ĐIỂM DANH HS') {
      const currentVal = (formData[field] || '').split(' ').filter(d => d).map(d => cleanDateStr(d)).filter(Boolean);
      const newVal = currentVal.includes(dateStr)
        ? currentVal.filter(d => d !== dateStr)
        : [...currentVal, dateStr].sort();
      setFormData(prev => ({ ...prev, [field]: newVal.join(' ') }));
      return;
    }

    const { studyDates, holidayDates } = parseScheduleEntries(formData['LỊCH HỌC']);
    if (scheduleEditMode === 'holiday') {
      if (holidayDates.includes(dateStr)) {
        // Chỉnh lại từ ngày nghỉ thành ngày học
        const nextHolidays = holidayDates.filter(d => d !== dateStr);
        const nextStudy = [...studyDates, dateStr];
        setFormData(prev => ({ ...prev, 'LỊCH HỌC': serializeScheduleEntries(nextStudy, nextHolidays) }));
      } else {
        // Đánh dấu thành ngày nghỉ (xám)
        const nextHolidays = [...holidayDates, dateStr];
        const nextStudy = studyDates.filter(d => d !== dateStr);
        setFormData(prev => ({ ...prev, 'LỊCH HỌC': serializeScheduleEntries(nextStudy, nextHolidays) }));
      }
      return;
    }

    // Chế độ bấm chọn ngày học: nếu ngày đang là ngày nghỉ -> chuyển lại thành ngày học
    if (holidayDates.includes(dateStr)) {
      const nextHolidays = holidayDates.filter(d => d !== dateStr);
      const nextStudy = [...studyDates, dateStr];
      setFormData(prev => ({ ...prev, 'LỊCH HỌC': serializeScheduleEntries(nextStudy, nextHolidays) }));
      return;
    }

    const nextStudy = studyDates.includes(dateStr)
      ? studyDates.filter(d => d !== dateStr)
      : [...studyDates, dateStr];
    setFormData(prev => ({ ...prev, 'LỊCH HỌC': serializeScheduleEntries(nextStudy, holidayDates) }));
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const studentName = String(formData['HỌ TÊN HS'] || '').trim();
    if (!studentName) {
      alert("Vui lòng nhập Họ và tên học sinh!");
      return;
    }
    
    const submissionData = { ...formData, 'HỌ TÊN HS': studentName };
    
    // Đảm bảo các trường ngày luôn ở định dạng YYYY-MM-DD chuẩn hoá (và giữ nguyên token (YYYY-MM-DD)-Nghỉ)
    submissionData['NGÀY BẮT ĐẦU'] = cleanDateStr(submissionData['NGÀY BẮT ĐẦU']) || cleanDateStr(new Date());
    
    if (submissionData['LỊCH HỌC']) {
      const parsed = parseScheduleEntries(submissionData['LỊCH HỌC']);
      submissionData['LỊCH HỌC'] = serializeScheduleEntries(parsed.studyDates, parsed.holidayDates);
    }
    
    if (submissionData['ĐIỂM DANH HS']) {
      submissionData['ĐIỂM DANH HS'] = submissionData['ĐIỂM DANH HS'].split(' ').filter(d => d).map(d => cleanDateStr(d)).filter(Boolean).join(' ');
    }
    
    if (isDroppedOut) {
      submissionData['KHỐI'] = "Đã thôi học";
    } else if (isTutoring) {
      submissionData['KHỐI'] = "Kèm riêng";
    } else {
      const finalKhoi = String(formData['KHỐI'] || '').trim();
      if (!finalKhoi) {
        alert("Vui lòng chọn hoặc nhập tên NHÓM (KHỐI) cho học sinh!");
        return;
      }
      submissionData['KHỐI'] = finalKhoi;
    }

    // Luôn đồng bộ TÊN NHÓM với KHỐI để tránh trống cột trên Google Sheet
    submissionData['TÊN NHÓM'] = submissionData['KHỐI'];
    
    setIsSubmitting(true);
    try {
      await onSubmit(submissionData);
    } finally {
      setIsSubmitting(false);
    }
  };

  const parsedFormSchedule = useMemo(() => parseScheduleEntries(formData['LỊCH HỌC']), [formData['LỊCH HỌC']]);
  const scheduleArray = parsedFormSchedule.studyDates;
  const holidayArray = parsedFormSchedule.holidayDates;
  const holidaySet = useMemo(() => new Set(holidayArray), [holidayArray]);
  const absenceArray = (formData['ĐIỂM DANH HS'] || '').split(' ').filter(d => d).map(d => cleanDateStr(d)).filter(d => d && !holidaySet.has(d));
  const todayStr = cleanDateStr(new Date());
  const attendedCount = scheduleArray.filter(d => d <= todayStr).length;
  const selectedCount = scheduleArray.length;
  const holidayCount = holidayArray.length;

  const renderCalendar = (field: 'LỊCH HỌC' | 'ĐIỂM DANH HS', viewDateObj: Date) => {
    const year = viewDateObj.getFullYear();
    const month = viewDateObj.getMonth();
    const days = daysInMonth(year, month);
    const startDay = firstDayOfMonth(year, month);
    const today = cleanDateStr(new Date());

    const calendarCells = [];
    for (let i = 0; i < startDay; i++) {
      calendarCells.push(<div key={`pad-${i}`} className="h-10 border-transparent"></div>);
    }

    for (let day = 1; day <= days; day++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const isHoliday = field === 'LỊCH HỌC' && holidayArray.includes(dateStr);
      const isSelected = field === 'LỊCH HỌC'
        ? scheduleArray.includes(dateStr)
        : absenceArray.includes(dateStr);
      const isToday = dateStr === today;
      
      let baseStyle = "h-10 border rounded-lg flex flex-col items-center justify-center text-xs transition-all transform active:scale-90 ";
      if (field === 'LỊCH HỌC') {
        if (isHoliday) {
          baseStyle += 'bg-gray-500 border-gray-600 text-white shadow-inner font-bold';
        } else if (isSelected) {
          baseStyle += 'bg-blue-600 border-blue-700 text-white shadow-inner font-bold';
        } else {
          baseStyle += 'bg-white border-gray-100 hover:border-blue-300 text-gray-700';
        }
      } else {
        baseStyle += isSelected 
          ? 'bg-red-500 border-red-600 text-white shadow-inner font-bold' 
          : 'bg-white border-gray-100 hover:border-red-300 text-gray-700';
      }

      calendarCells.push(
        <button
          key={day}
          type="button"
          onClick={() => toggleDate(dateStr, field)}
          title={isHoliday ? `Ngày nghỉ: (${dateStr})-Nghỉ (bấm để khôi phục ngày học)` : undefined}
          className={`${baseStyle} ${isToday && !isSelected && !isHoliday ? 'border-amber-400 border-2' : ''}`}
        >
          <span>{day}</span>
          {isHoliday ? (
            <span className="text-[7px] uppercase font-black leading-none text-gray-100">Nghỉ</span>
          ) : isSelected ? (
            <div className="w-1 h-1 bg-white rounded-full mt-0.5"></div>
          ) : null}
        </button>
      );
    }

    return calendarCells;
  };

  return (
    <div className="bg-white p-6 rounded-2xl shadow-xl border border-blue-50">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8 border-b pb-4">
        <h2 className="text-2xl font-black text-blue-900 flex items-center gap-3">
          <div className="w-2 h-8 bg-blue-600 rounded-full"></div>
          {title}
        </h2>
        {onDelete && initialData?.rowIndex && (
          <button
            type="button"
            id="btn-delete-student-top"
            onClick={() => onDelete(formData)}
            className="self-start sm:self-auto px-4 py-2.5 bg-red-50 hover:bg-red-600 text-red-600 hover:text-white border border-red-200 hover:border-red-600 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all shadow-xs active:scale-95 cursor-pointer"
            title="Xóa toàn bộ ký tự của học sinh này trên Datasheet và bỏ trống các ô"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
            Xóa học sinh
          </button>
        )}
      </div>
      
      <form className="space-y-8" onSubmit={handleFormSubmit}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
          <div className="space-y-6">
            <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest">Thông tin cơ bản</h3>
            <div className="grid grid-cols-1 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">HỌ TÊN HỌC SINH</label>
                <input 
                  name="HỌ TÊN HS" 
                  value={formData['HỌ TÊN HS']} 
                  onChange={handleChange}
                  placeholder="Nhập họ tên đầy đủ"
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium" 
                  required
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                 <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-bold text-gray-700 uppercase">
                      {isCustomGroup ? 'TẠO NHÓM MỚI (LƯU CỘT KHỐI)' : 'NHÓM (KHỐI)'}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const nextState = !isCustomGroup;
                        setIsCustomGroup(nextState);
                        if (nextState) {
                          setFormData(prev => ({ ...prev, 'KHỐI': '' }));
                        }
                      }}
                      disabled={isDroppedOut || isTutoring}
                      className="text-[10px] font-black text-blue-600 hover:text-blue-800 transition-colors flex items-center gap-1 bg-blue-50 hover:bg-blue-100 px-2 py-0.5 rounded-lg border border-blue-200 active:scale-95 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                    >
                      {isCustomGroup ? (
                        <span>↩ Chọn nhóm có sẵn</span>
                      ) : (
                        <span>+ Tạo nhóm mới</span>
                      )}
                    </button>
                  </div>

                  {isCustomGroup ? (
                    <div>
                      <input 
                        name="KHỐI" 
                        value={formData['KHỐI'] || ''} 
                        onChange={handleChange}
                        disabled={isDroppedOut || isTutoring}
                        placeholder="Gõ tên nhóm mới (VD: Nhóm 13, Toán 9A...)"
                        className={`w-full px-4 py-3 border-2 border-blue-400 bg-blue-50/20 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-bold text-blue-900 shadow-inner ${(isDroppedOut || isTutoring) ? 'bg-gray-100 text-gray-400 opacity-50' : ''}`}
                        autoFocus
                      />
                      <p className="text-[10px] text-blue-600 font-medium mt-1 flex items-center gap-1">
                        <span>💡</span>
                        <span>Tên nhóm này sẽ được lưu trực tiếp vào cột <strong>KHỐI</strong> trên Google Sheet.</span>
                      </p>
                    </div>
                  ) : (
                    <select 
                      name="KHỐI" 
                      value={formData['KHỐI']} 
                      onChange={(e) => {
                        if (e.target.value === '__CREATE_NEW_GROUP__') {
                          setIsCustomGroup(true);
                          setFormData(prev => ({ ...prev, 'KHỐI': '' }));
                        } else {
                          handleChange(e);
                        }
                      }}
                      disabled={isDroppedOut || isTutoring}
                      className={`w-full px-4 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium ${(isDroppedOut || isTutoring) ? 'bg-gray-100 text-gray-400 opacity-50' : ''}`}
                    >
                      <option value="">
                        {isDroppedOut ? 'Đã thôi học' : (isTutoring ? 'Kèm riêng' : (availableGroups.length === 0 ? '-- Chưa có nhóm (Bấm Tạo nhóm mới) --' : '-- Chọn nhóm đã có --'))}
                      </option>
                      {availableGroups.map((g) => (
                        <option key={g} value={g}>
                          {String(g).startsWith('Nhóm') ? g : `Nhóm ${g}`}
                        </option>
                      ))}
                      <option value="__CREATE_NEW_GROUP__" className="font-black text-blue-600 bg-blue-50">
                        ✨ + Tạo nhóm mới (gõ tên riêng)...
                      </option>
                    </select>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1.5 uppercase">TÊN LỚP</label>
                  <input 
                    name="TÊN LỚP" 
                    value={formData['TÊN LỚP']} 
                    onChange={handleChange}
                    placeholder="Ví dụ: 12A1"
                    className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium" 
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-amber-50 p-4 rounded-2xl border border-amber-100 flex items-center justify-between">
                  <div>
                    <label className="text-[10px] font-black text-amber-800 uppercase block">Học tập</label>
                    <span className="text-[8px] text-amber-600 font-medium leading-none">Kèm riêng</span>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input 
                      type="checkbox" 
                      checked={isTutoring}
                      onChange={(e) => {
                        setIsTutoring(e.target.checked);
                        if (e.target.checked) setIsDroppedOut(false);
                      }}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-amber-600"></div>
                  </label>
                </div>

                <div className="bg-red-50 p-4 rounded-2xl border border-red-100 flex items-center justify-between">
                  <div>
                    <label className="text-[10px] font-black text-red-800 uppercase block">Trạng thái</label>
                    <span className="text-[8px] text-red-600 font-medium leading-none">HS thôi học</span>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input 
                      type="checkbox" 
                      checked={isDroppedOut}
                      onChange={(e) => {
                        setIsDroppedOut(e.target.checked);
                        if (e.target.checked) setIsTutoring(false);
                      }}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-red-600"></div>
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">SỐ ĐIỆN THOẠI 1 (Zalo)</label>
                <input 
                  name="SỐ ĐIỆN THOẠI 1" 
                  value={formData['SỐ ĐIỆN THOẠI 1']} 
                  onChange={handleChange}
                  placeholder="09xx xxx xxx"
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium" 
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">SỐ ĐIỆN THOẠI 2</label>
                <input 
                  name="SỐ ĐIỆN THOẠI 2" 
                  value={formData['SỐ ĐIỆN THOẠI 2']} 
                  onChange={handleChange}
                  placeholder="Dự phòng"
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium" 
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">NGÀY BẮT ĐẦU HỌC</label>
                <input 
                  type="date"
                  name="NGÀY BẮT ĐẦU" 
                  value={formData['NGÀY BẮT ĐẦU']} 
                  onChange={handleChange}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium" 
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex flex-wrap justify-between items-center gap-2 w-full">
                <span className="text-sm font-bold text-gray-700 uppercase tracking-wider">LỊCH HỌC DỰ KIẾN</span>
                <div className="flex flex-wrap gap-3 text-xs">
                  <span className="text-emerald-600 font-bold">Đã dạy: {attendedCount} buổi</span>
                  <span className="text-blue-600 font-bold">Đã chọn: {selectedCount} buổi</span>
                  {holidayCount > 0 && (
                    <span className="text-gray-600 font-bold">Ngày nghỉ: {holidayCount} buổi</span>
                  )}
                </div>
              </div>

              {/* Ô chọn lịch dạy của giáo viên để chèn */}
              <div className="bg-indigo-50/70 p-3.5 rounded-2xl border border-indigo-100 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="select-teacher-schedule-insert" className="block text-xs font-black text-indigo-900 uppercase tracking-wider">
                    Chọn lịch dạy của giáo viên để chèn:
                  </label>
                  {selectedTeacherSchedule && (
                    <span className="text-[10px] font-bold text-indigo-700 bg-indigo-100 px-2 py-0.5 rounded-md">
                      Đang chọn: {selectedTeacherSchedule}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <div className="sm:col-span-7">
                    <select
                      id="select-teacher-schedule-insert"
                      value={selectedTeacherSchedule}
                      onChange={(e) => setSelectedTeacherSchedule(e.target.value)}
                      className="w-full px-3 py-2.5 border border-indigo-200 bg-white rounded-xl text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                    >
                      <option value="">-- Chọn lịch dạy để chèn --</option>
                      {teacherSchedules.map((s, idx) => {
                        const name = s['TÊN NHÓM'] || s['KHỐI'] || `Lịch ${idx + 1}`;
                        const { studyDates, holidayDates } = parseScheduleEntries(s['NGÀY DẠY TRONG THÁNG']);
                        return (
                          <option key={idx} value={name}>
                            {name} ({studyDates.length} buổi dự kiến{holidayDates.length > 0 ? `, ${holidayDates.length} nghỉ` : ''})
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div className="sm:col-span-3">
                    <button
                      type="button"
                      id="btn-insert-teacher-schedule"
                      onClick={handleInsertTeacherSchedule}
                      disabled={!selectedTeacherSchedule && !formData['KHỐI']}
                      className={`w-full py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-95 ${
                        (selectedTeacherSchedule || formData['KHỐI'])
                          ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                          : 'bg-gray-200 text-gray-400 cursor-not-allowed'
                      }`}
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                      Chèn lịch dạy
                    </button>
                  </div>

                  <div className="sm:col-span-2">
                    <button
                      type="button"
                      id="btn-clear-student-schedule"
                      onClick={handleClearSchedule}
                      className="w-full py-2.5 bg-white hover:bg-red-50 text-red-600 border border-red-200 rounded-xl text-xs font-bold uppercase transition-all flex items-center justify-center gap-1 shadow-2xs active:scale-95"
                      title="Xoá toàn bộ lịch học của học sinh"
                    >
                      Xoá hết
                    </button>
                  </div>
                </div>

                {/* Dòng 2 nút thao tác từ hôm nay */}
                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <button
                    type="button"
                    id="btn-clear-schedule-from-today"
                    onClick={handleClearScheduleFromToday}
                    className="w-full py-2.5 px-3 bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-xl text-xs font-black uppercase tracking-wide transition-all flex items-center justify-center gap-1.5 shadow-2xs active:scale-95 cursor-pointer"
                    title={`Xóa hết lịch học của học sinh từ hôm nay (${formatDateVN(todayStr)}) đến hết tương lai`}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                    <span>Xóa từ hôm nay</span>
                  </button>

                  <button
                    type="button"
                    id="btn-insert-schedule-from-today"
                    onClick={handleInsertTeacherScheduleFromToday}
                    disabled={!selectedTeacherSchedule && !formData['KHỐI']}
                    className={`w-full py-2.5 px-3 rounded-xl text-xs font-black uppercase tracking-wide transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-95 ${
                      (selectedTeacherSchedule || formData['KHỐI'])
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                        : 'bg-gray-200 text-gray-400 cursor-not-allowed'
                    }`}
                    title={`Chèn lịch giáo viên chọn bắt đầu từ hôm nay (${formatDateVN(todayStr)})`}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
                    </svg>
                    <span>Chèn từ hôm nay</span>
                  </button>
                </div>

                {scheduleNotice && (
                  <div
                    className={`px-3 py-2 rounded-xl text-[11px] font-bold border ${
                      scheduleNotice.type === 'error'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : scheduleNotice.type === 'info'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    }`}
                  >
                    {scheduleNotice.text}
                  </div>
                )}

                {selectedTeacherSchedule && (() => {
                  const target = teacherSchedules.find(s => 
                    String(s['TÊN NHÓM'] || s['KHỐI']) === String(selectedTeacherSchedule) ||
                    String(s['KHỐI']) === String(selectedTeacherSchedule)
                  );
                  if (!target) return null;
                  const { studyDates: allDates } = parseScheduleEntries(target['NGÀY DẠY TRONG THÁNG']);
                  const cleanStart = cleanDateStr(formData['NGÀY BẮT ĐẦU']);
                  const validFromStartCount = cleanStart
                    ? allDates.filter(d => d >= cleanStart).length
                    : allDates.length;
                  const minTodayDate = cleanStart && cleanStart > todayStr ? cleanStart : todayStr;
                  const validFromTodayCount = allDates.filter(d => d >= minTodayDate).length;
                  return (
                    <p className="text-[11px] text-indigo-700 font-semibold">
                      💡 Lịch "{selectedTeacherSchedule}" có {allDates.length} buổi dự kiến
                      {cleanStart ? ` (${validFromStartCount} buổi từ ngày BĐ • ${validFromTodayCount} buổi từ hôm nay)` : ` (${validFromTodayCount} buổi từ hôm nay)`}.
                    </p>
                  );
                })()}
              </div>
              <div className="border border-gray-100 rounded-2xl p-4 bg-slate-50 shadow-inner space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-200/70">
                  <span className="text-[10px] font-black text-gray-500 uppercase">Chế độ bấm lịch:</span>
                  <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-gray-200">
                    <button
                      type="button"
                      onClick={() => setScheduleEditMode('study')}
                      className={`px-2.5 py-1 rounded-md text-[10px] font-black transition-all cursor-pointer ${
                        scheduleEditMode === 'study'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      Ngày học (Xanh)
                    </button>
                    <button
                      type="button"
                      onClick={() => setScheduleEditMode('holiday')}
                      className={`px-2.5 py-1 rounded-md text-[10px] font-black transition-all cursor-pointer ${
                        scheduleEditMode === 'holiday'
                          ? 'bg-gray-600 text-white shadow-xs'
                          : 'text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      Ngày nghỉ (Xám)
                    </button>
                  </div>
                </div>
                <div className="flex justify-between items-center mb-2">
                  <button type="button" onClick={() => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() - 1))} className="p-1 hover:bg-gray-200 rounded-full"><svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M12.707 5.293a1 1 0 010 1.414L9.414 10l3.293 3.293a1 1 0 01-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clipRule="evenodd" /></svg></button>
                  <div className="font-black text-blue-900 text-[11px] uppercase">Tháng {viewDate.getMonth() + 1}, {viewDate.getFullYear()}</div>
                  <button type="button" onClick={() => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() + 1))} className="p-1 hover:bg-gray-200 rounded-full"><svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" /></svg></button>
                </div>
                <div className="grid grid-cols-7 gap-1 text-center mb-1 text-[9px] font-bold text-gray-400">
                  {['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'].map(d => <div key={d}>{d}</div>)}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {renderCalendar('LỊCH HỌC', viewDate)}
                </div>
                <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-gray-200/70 text-[10px] font-bold text-gray-500">
                  <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-blue-600 inline-block"></span>Ngày học</span>
                  <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-gray-500 inline-block"></span>Ngày nghỉ</span>
                  <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded border-2 border-amber-400 inline-block"></span>Hôm nay</span>
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-6">
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-red-500 uppercase tracking-widest flex justify-between items-center">
                <span>ĐIỂM DANH (VẮNG MẶT)</span>
                <span className="text-red-600 lowercase font-medium">Đã vắng: {absenceArray.length} buổi</span>
              </h3>
              <p className="text-[10px] text-gray-400 italic mt-1">Ghi chú: Vui lòng click vào các ngày học sinh vắng học để hệ thống lưu lại.</p>
              <div className="border border-red-50 rounded-2xl p-4 bg-red-50/30 shadow-inner">
                <div className="flex justify-between items-center mb-4">
                  <button type="button" onClick={() => setAbsenceViewDate(new Date(absenceViewDate.getFullYear(), absenceViewDate.getMonth() - 1))} className="p-1 hover:bg-red-100 rounded-full"><svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-red-700" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M12.707 5.293a1 1 0 010 1.414L9.414 10l3.293 3.293a1 1 0 01-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clipRule="evenodd" /></svg></button>
                  <div className="font-black text-red-900 text-[11px] uppercase">Tháng {absenceViewDate.getMonth() + 1}, {absenceViewDate.getFullYear()}</div>
                  <button type="button" onClick={() => setAbsenceViewDate(new Date(absenceViewDate.getFullYear(), absenceViewDate.getMonth() + 1))} className="p-1 hover:bg-red-100 rounded-full"><svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-red-700" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" /></svg></button>
                </div>
                <div className="grid grid-cols-7 gap-1 text-center mb-1 text-[9px] font-bold text-gray-400">
                  {['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'].map(d => <div key={d}>{d}</div>)}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {renderCalendar('ĐIỂM DANH HS', absenceViewDate)}
                </div>
              </div>
            </div>

            <div>
              <div className="flex flex-col justify-between items-start gap-2.5 mb-3">
                <label className="block text-xs font-black text-gray-700 uppercase tracking-widest">
                  Học phí đã đóng
                </label>

                <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-xl w-full">
                  <button
                    type="button"
                    onClick={() => setFeeMode('monthly')}
                    className={`py-1.5 px-2 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
                      feeMode === 'monthly' ? 'bg-emerald-600 text-white shadow-xs' : 'text-gray-600 hover:bg-white/80'
                    }`}
                  >
                    Theo tháng
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeeMode('session')}
                    className={`py-1.5 px-2 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
                      feeMode === 'session' ? 'bg-amber-600 text-white shadow-xs' : 'text-gray-600 hover:bg-white/80'
                    }`}
                  >
                    Theo buổi (B1..)
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeeMode('semester')}
                    className={`py-1.5 px-2 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
                      feeMode === 'semester' ? 'bg-indigo-600 text-white shadow-xs' : 'text-gray-600 hover:bg-white/80'
                    }`}
                  >
                    Học kỳ (HK1,2)
                  </button>
                </div>
              </div>

              {feeMode === 'monthly' && (
                <>
                  <div className="flex items-center gap-4 bg-emerald-50 px-4 py-2 rounded-xl border border-emerald-100 w-full mb-3">
                    <button type="button" onClick={() => setFeeYear(prev => prev - 1)} className="p-1 hover:bg-white rounded-lg shadow-sm transition-all cursor-pointer">
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-emerald-700" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M15 19l-7-7 7-7" /></svg>
                    </button>
                    <span className="text-sm font-black text-emerald-900 flex-grow text-center uppercase">Năm {feeYear}</span>
                    <button type="button" onClick={() => setFeeYear(prev => prev + 1)} className="p-1 hover:bg-white rounded-lg shadow-sm transition-all cursor-pointer">
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-emerald-700" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M9 5l7 7-7 7" /></svg>
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2 bg-emerald-50/30 p-4 rounded-2xl border border-dashed border-emerald-100">
                    {[...Array(12)].map((_, i) => {
                      const month = i + 1;
                      const currentTags = parseFeeTags(formData['ĐÓNG HỌC PHÍ']);
                      const isActive = checkFeesIncludeMonth(currentTags, month, feeYear);
                      return (
                        <button
                          key={month}
                          type="button"
                          onClick={() => handleCheckboxMonth(month)}
                          className={`py-2 rounded-xl text-[10px] font-black transition-all border-2 cursor-pointer ${
                            isActive
                              ? 'bg-emerald-600 border-emerald-700 text-white shadow-md'
                              : 'bg-white border-white text-gray-400 hover:border-emerald-200'
                          }`}
                        >
                          Tháng {month}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {feeMode === 'session' && (
                <div className="bg-amber-50/40 p-3.5 rounded-2xl border border-dashed border-amber-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-amber-950">
                      Số ngày HS đã học: <strong className="text-amber-700">{formStudyMetrics.studiedCount} buổi</strong>
                    </span>
                    <div className="flex items-center gap-1.5">
                      {formStudyMetrics.studiedCount > 0 && (
                        <button
                          type="button"
                          onClick={handleFillStudiedSessions}
                          className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[10px] font-black cursor-pointer"
                        >
                          Đủ {formStudyMetrics.studiedCount} buổi (B1→B{formStudyMetrics.studiedCount})
                        </button>
                      )}
                      {parseFeeTags(formData['ĐÓNG HỌC PHÍ']).some(isSessionFeeTag) && (
                        <button
                          type="button"
                          onClick={handleClearSessionFees}
                          className="px-2 py-1 bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-lg text-[10px] font-bold cursor-pointer"
                        >
                          Xóa buổi
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-5 gap-1.5 max-h-48 overflow-y-auto pr-0.5">
                    {Array.from({ length: Math.max(sessionFeeLimit, formStudyMetrics.studiedCount) }, (_, idx) => {
                      const num = idx + 1;
                      const tag = `B${num}`;
                      const isActive = parseFeeTags(formData['ĐÓNG HỌC PHÍ']).includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => handleToggleSessionFee(num)}
                          className={`py-2 rounded-xl text-[10px] font-black transition-all border-2 cursor-pointer ${
                            isActive
                              ? 'bg-amber-600 border-amber-700 text-white shadow-sm'
                              : 'bg-white border-white text-gray-500 hover:border-amber-200'
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => setSessionFeeLimit(prev => prev + 10)}
                    className="w-full py-1.5 rounded-xl bg-white hover:bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-black cursor-pointer"
                  >
                    + Thêm 10 buổi
                  </button>
                </div>
              )}

              {feeMode === 'semester' && (
                <div className="bg-indigo-50/40 p-4 rounded-2xl border border-dashed border-indigo-200 grid grid-cols-2 gap-3">
                  {(['HK1', 'HK2'] as const).map(hk => {
                    const isActive = checkFeesIncludeSemester(parseFeeTags(formData['ĐÓNG HỌC PHÍ']), hk);
                    return (
                      <button
                        key={hk}
                        type="button"
                        onClick={() => handleToggleSemesterFee(hk)}
                        className={`py-4 px-3 rounded-2xl text-xs font-black transition-all border-2 cursor-pointer ${
                          isActive
                            ? 'bg-indigo-600 border-indigo-700 text-white shadow-md'
                            : 'bg-white border-white text-gray-600 hover:border-indigo-200'
                        }`}
                      >
                        <div>{hk === 'HK1' ? 'Học kỳ 1' : 'Học kỳ 2'}</div>
                        <div className={`text-[10px] mt-0.5 ${isActive ? 'text-indigo-100' : 'text-gray-400'}`}>
                          Lưu: {hk}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {formData['ĐÓNG HỌC PHÍ'] && (
                <p className="mt-2 text-[10px] text-gray-500 font-mono break-all">
                  Đã chọn: <strong className="text-gray-700">{sortFeeTags(parseFeeTags(formData['ĐÓNG HỌC PHÍ'])).join(' ')}</strong>
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="pt-10 flex flex-col sm:flex-row items-center gap-4">
          {onDelete && initialData?.rowIndex && (
            <button
              type="button"
              id="btn-delete-student-bottom"
              onClick={() => onDelete(formData)}
              className="w-full sm:w-auto px-8 py-5 bg-red-50 hover:bg-red-600 text-red-600 hover:text-white border-2 border-red-200 hover:border-red-600 font-black rounded-2xl shadow-md transition-all flex items-center justify-center gap-2 active:scale-[0.98] order-2 sm:order-1 cursor-pointer"
              title="Xóa toàn bộ ký tự của học sinh này trên Datasheet và bỏ trống các ô"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
              XÓA HỌC SINH
            </button>
          )}

          <button 
            type="submit" 
            id="btn-submit-student"
            disabled={isSubmitting}
            className={`flex-1 w-full text-white font-black py-5 rounded-2xl shadow-xl transition-all transform flex items-center justify-center gap-3 active:scale-[0.98] order-1 sm:order-2 ${
              isSubmitting 
                ? 'bg-blue-400 cursor-not-allowed opacity-80' 
                : 'bg-blue-700 hover:bg-blue-800 hover:-translate-y-1 cursor-pointer'
            }`}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-6 w-6 animate-spin text-white" />
                <span>ĐANG LƯU DỮ LIỆU...</span>
              </>
            ) : (
              <>
                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" />
                </svg>
                <span>{initialData?.rowIndex ? 'LƯU CẬP NHẬT DỮ LIỆU' : 'GHI DANH HỌC SINH MỚI'}</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};

export default StudentForm;
