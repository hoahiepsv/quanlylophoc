import React, { useMemo, useRef, useState, useEffect } from 'react';
import html2canvas from 'html2canvas';
import { saveAs } from 'file-saver';
import {
  X,
  Image as ImageIcon,
  Search,
  Filter,
  CheckSquare,
  Square,
  Eye,
  EyeOff,
  Download,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Users
} from 'lucide-react';
import { Student } from '../types';
import {
  analyzeStudentTuition,
  cleanDateStr,
  formatSessionTagsCompact,
  isSemesterFeeTag,
  isSessionFeeTag,
  matchStudentSearch,
  removeVietnameseTones
} from '../utils';

interface TuitionJpegExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  students: Student[];
  initialSelectedRowIndexes?: number[];
  initialFilterGrade?: string;
  onExportComplete?: (count: number) => void;
}

type JpegFilterStatus = 'all' | 'debt' | 'paid' | 'has_history';

const formatDateVN = (dateStr: unknown): string => {
  const clean = cleanDateStr(dateStr);
  if (!clean) return 'Chưa có';
  const parts = clean.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return clean;
};

const makeSafeFileName = (name: string): string => {
  return removeVietnameseTones(name)
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'HocSinh';
};

/**
 * Mẫu phiếu báo cáo học phí xuất ảnh JPEG (dùng inline hex/rgb để tương thích tuyệt đối với html2canvas trên Tailwind v4)
 */
const TuitionReceiptCard: React.FC<{
  student: Student;
  showDebt: boolean;
  today: Date;
}> = ({ student, showDebt, today }) => {
  const tuition = analyzeStudentTuition(student, today);
  const nonSessionTags = tuition.allTags.filter(t => !isSessionFeeTag(t));
  const compactSessionTags = formatSessionTagsCompact(tuition.sessionTags);
  const hasPaidHistory = nonSessionTags.length > 0 || compactSessionTags.length > 0;
  const unpaidTags =
    tuition.primaryMode === 'monthly'
      ? tuition.missingMonths
      : tuition.primaryMode === 'semester'
      ? tuition.unpaidItems
      : tuition.missingSessionTags;
  const compactUnpaidSessions =
    tuition.primaryMode === 'session' ? formatSessionTagsCompact(unpaidTags) : [];

  const phone = String(student['SỐ ĐIỆN THOẠI 1'] || student['SỐ ĐIỆN THOẠI 2'] || '').trim() || 'Chưa cập nhật';
  const groupText = String(student['KHỐI'] || '').trim();
  const groupLabel = groupText ? (groupText.startsWith('Nhóm') ? groupText : `Nhóm ${groupText}`) : 'Chưa phân nhóm';
  const className = String(student['TÊN LỚP'] || '').trim() || 'Chưa có';
  const startDate = formatDateVN(student['NGÀY BẮT ĐẦU']);
  const exportDateStr = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(
    2,
    '0'
  )}/${today.getFullYear()}`;

  return (
    <div
      style={{
        width: '720px',
        backgroundColor: '#ffffff',
        color: '#0f172a',
        fontFamily: 'Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        border: '1px solid #cbd5e1',
        borderRadius: '20px',
        overflow: 'hidden',
        boxSizing: 'border-box'
      }}
    >
      {/* Header band */}
      <div
        style={{
          background: 'linear-gradient(135deg, #1e3a8a 0%, #1d4ed8 100%)',
          color: '#ffffff',
          padding: '26px 32px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '16px'
        }}
      >
        <div>
          <div
            style={{
              fontSize: '11px',
              fontWeight: 800,
              letterSpacing: '0.14em',
              textTransform: 'uppercase',
              color: '#bfdbfe',
              marginBottom: '4px'
            }}
          >
            Phiếu thông báo học phí
          </div>
          <div style={{ fontSize: '26px', fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.2 }}>
            BÁO CÁO HỌC PHÍ HỌC SINH
          </div>
        </div>
        <div
          style={{
            backgroundColor: 'rgba(255,255,255,0.16)',
            border: '1px solid rgba(255,255,255,0.28)',
            borderRadius: '12px',
            padding: '10px 14px',
            textAlign: 'right',
            flexShrink: 0
          }}
        >
          <div style={{ fontSize: '10px', fontWeight: 700, color: '#dbeafe', textTransform: 'uppercase' }}>
            Ngày xuất
          </div>
          <div style={{ fontSize: '15px', fontWeight: 900, color: '#ffffff', marginTop: '2px' }}>{exportDateStr}</div>
        </div>
      </div>

      {/* Body */}
      <div style={{ padding: '26px 32px' }}>
        {/* Student name banner */}
        <div
          style={{
            backgroundColor: '#f8fafc',
            border: '1px solid #e2e8f0',
            borderLeft: '5px solid #1d4ed8',
            borderRadius: '14px',
            padding: '16px 20px',
            marginBottom: '20px'
          }}
        >
          <div
            style={{
              fontSize: '11px',
              fontWeight: 800,
              color: '#64748b',
              textTransform: 'uppercase',
              letterSpacing: '0.08em'
            }}
          >
            Họ và tên học sinh
          </div>
          <div style={{ fontSize: '24px', fontWeight: 900, color: '#1e3a8a', marginTop: '4px' }}>
            {student['HỌ TÊN HS']}
          </div>
        </div>

        {/* Info grid: Lớp / Nhóm / SĐT / Ngày bắt đầu */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '12px',
            marginBottom: '20px'
          }}
        >
          <div
            style={{
              backgroundColor: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
              padding: '12px 16px'
            }}
          >
            <div style={{ fontSize: '11px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
              Lớp / Nhóm
            </div>
            <div style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>
              {className} <span style={{ color: '#2563eb', fontWeight: 700, fontSize: '13px' }}>({groupLabel})</span>
            </div>
          </div>

          <div
            style={{
              backgroundColor: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
              padding: '12px 16px'
            }}
          >
            <div style={{ fontSize: '11px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
              Số điện thoại
            </div>
            <div
              style={{
                fontSize: '16px',
                fontWeight: 800,
                color: '#0f172a',
                marginTop: '4px',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace'
              }}
            >
              {phone}
            </div>
          </div>

          <div
            style={{
              backgroundColor: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
              padding: '12px 16px',
              gridColumn: '1 / -1',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}
          >
            <div>
              <div style={{ fontSize: '11px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
                Ngày bắt đầu học
              </div>
              <div style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>{startDate}</div>
            </div>
            <div
              style={{
                backgroundColor: '#eff6ff',
                color: '#1e40af',
                border: '1px solid #bfdbfe',
                borderRadius: '10px',
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: 800
              }}
            >
              Đã đóng: {tuition.allTags.length} mục
            </div>
          </div>
        </div>

        {/* Paid History */}
        <div
          style={{
            backgroundColor: '#f0fdf4',
            border: '1px solid #bbf7d0',
            borderRadius: '14px',
            padding: '16px 20px',
            marginBottom: showDebt ? '16px' : '0'
          }}
        >
          <div
            style={{
              fontSize: '12px',
              fontWeight: 900,
              color: '#166534',
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
              marginBottom: '10px'
            }}
          >
            Lịch sử đã đóng học phí
          </div>
          {hasPaidHistory ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {nonSessionTags.map(tag => {
                const isSem = isSemesterFeeTag(tag);
                return (
                  <span
                    key={tag}
                    style={{
                      display: 'inline-block',
                      padding: '6px 12px',
                      borderRadius: '8px',
                      fontSize: '13px',
                      fontWeight: 800,
                      backgroundColor: isSem ? '#e0e7ff' : '#dcfce7',
                      color: isSem ? '#3730a3' : '#166534',
                      border: `1px solid ${isSem ? '#a5b4fc' : '#86efac'}`
                    }}
                  >
                    {tag}
                  </span>
                );
              })}
              {compactSessionTags.map((label, idx) => (
                <span
                  key={`s-${idx}`}
                  style={{
                    display: 'inline-block',
                    padding: '6px 12px',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 800,
                    backgroundColor: '#fef3c7',
                    color: '#92400e',
                    border: '1px solid #fcd34d'
                  }}
                >
                  {label}
                </span>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: '13px', fontWeight: 600, color: '#64748b', fontStyle: 'italic' }}>
              Chưa có lịch sử đóng học phí
            </div>
          )}
        </div>

        {/* Debt Section (Only rendered when showDebt is true) */}
        {showDebt && (
          <div
            style={{
              backgroundColor: unpaidTags.length > 0 ? '#fff1f2' : '#f8fafc',
              border: `1px solid ${unpaidTags.length > 0 ? '#fecdd3' : '#e2e8f0'}`,
              borderRadius: '14px',
              padding: '16px 20px'
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: unpaidTags.length > 0 ? '10px' : '0'
              }}
            >
              <div
                style={{
                  fontSize: '12px',
                  fontWeight: 900,
                  color: unpaidTags.length > 0 ? '#9f1239' : '#334155',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em'
                }}
              >
                Tình trạng nợ học phí (đến hiện tại)
              </div>
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 800,
                  color: unpaidTags.length > 0 ? '#be123c' : '#059669'
                }}
              >
                {unpaidTags.length > 0 ? `Còn nợ ${unpaidTags.length} mục` : 'Đã hoàn thành ✓'}
              </span>
            </div>

            {unpaidTags.length > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {tuition.primaryMode === 'session'
                  ? compactUnpaidSessions.map((label, idx) => (
                      <span
                        key={`u-s-${idx}`}
                        style={{
                          display: 'inline-block',
                          padding: '6px 12px',
                          borderRadius: '8px',
                          fontSize: '13px',
                          fontWeight: 800,
                          backgroundColor: '#ffe4e6',
                          color: '#9f1239',
                          border: '1px solid #fda4af'
                        }}
                      >
                        Thiếu {label}
                      </span>
                    ))
                  : unpaidTags.map(tag => (
                      <span
                        key={`u-${tag}`}
                        style={{
                          display: 'inline-block',
                          padding: '6px 12px',
                          borderRadius: '8px',
                          fontSize: '13px',
                          fontWeight: 800,
                          backgroundColor: '#ffe4e6',
                          color: '#9f1239',
                          border: '1px solid #fda4af'
                        }}
                      >
                        Nợ {tag}
                      </span>
                    ))}
              </div>
            ) : null}
          </div>
        )}

        {/* Footer */}
        <div
          style={{
            marginTop: '22px',
            paddingTop: '14px',
            borderTop: '1px dashed #cbd5e1',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '11px',
            color: '#64748b',
            fontWeight: 600
          }}
        >
          <span>Ghi nhận nợ phí áp dụng sau khi đủ 1 tháng kể từ ngày bắt đầu học.</span>
          <span style={{ fontWeight: 800, color: '#1e3a8a' }}>Xuất ngày {exportDateStr}</span>
        </div>
      </div>
    </div>
  );
};

const TuitionJpegExportModal: React.FC<TuitionJpegExportModalProps> = ({
  isOpen,
  onClose,
  students,
  initialSelectedRowIndexes = [],
  initialFilterGrade = '',
  onExportComplete
}) => {
  const today = useMemo(() => new Date(), []);
  const [filterGrade, setFilterGrade] = useState<string>(initialFilterGrade);
  const [filterStatus, setFilterStatus] = useState<JpegFilterStatus>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [includeDroppedOut, setIncludeDroppedOut] = useState<boolean>(false);
  const [showDebt, setShowDebt] = useState<boolean>(true);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set(initialSelectedRowIndexes));
  const [previewStudent, setPreviewStudent] = useState<Student | null>(null);

  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<{ current: number; total: number; name: string } | null>(null);
  const [renderingStudent, setRenderingStudent] = useState<Student | null>(null);
  const captureRef = useRef<HTMLDivElement>(null);

  // Sync initial selection & group whenever modal opens
  useEffect(() => {
    if (isOpen) {
      setSelectedIds(new Set(initialSelectedRowIndexes));
      setFilterGrade(initialFilterGrade);
      setPreviewStudent(null);
      setExportProgress(null);
    }
  }, [isOpen, initialSelectedRowIndexes, initialFilterGrade]);

  const activeGrades = useMemo(() => {
    const grades = new Set<string>();
    students.forEach(s => {
      const g = String(s['KHỐI'] || '').trim();
      if (g && g !== 'undefined' && g !== 'null' && g !== 'Đã thôi học') grades.add(g);
    });
    return Array.from(grades).sort((a, b) => {
      const nA = parseInt(a, 10);
      const nB = parseInt(b, 10);
      if (!isNaN(nA) && !isNaN(nB)) return nA - nB;
      if (!isNaN(nA)) return -1;
      if (!isNaN(nB)) return 1;
      return a.localeCompare(b, 'vi');
    });
  }, [students]);

  const analysisMap = useMemo(() => {
    const map = new Map<Student, ReturnType<typeof analyzeStudentTuition>>();
    students.forEach(s => {
      map.set(s, analyzeStudentTuition(s, today));
    });
    return map;
  }, [students, today]);

  const baseList = useMemo(() => {
    return students.filter(s => {
      const isDropped = String(s['KHỐI'] || '').trim() === 'Đã thôi học';
      if (!includeDroppedOut && isDropped) return false;
      if (filterGrade && String(s['KHỐI'] || '').trim() !== filterGrade) return false;
      return matchStudentSearch(s, searchTerm);
    });
  }, [students, includeDroppedOut, filterGrade, searchTerm]);

  const statusCounts = useMemo(() => {
    let debt = 0;
    let paid = 0;
    let hasHistory = 0;
    baseList.forEach(s => {
      const info = analysisMap.get(s)!;
      if (info.unpaidCount > 0) debt++;
      else paid++;
      if (info.allTags.length > 0) hasHistory++;
    });
    return { all: baseList.length, debt, paid, hasHistory };
  }, [baseList, analysisMap]);

  const filteredList = useMemo(() => {
    return baseList
      .filter(s => {
        const info = analysisMap.get(s)!;
        if (filterStatus === 'debt') return info.unpaidCount > 0;
        if (filterStatus === 'paid') return info.unpaidCount === 0;
        if (filterStatus === 'has_history') return info.allTags.length > 0;
        return true;
      })
      .sort((a, b) => {
        const gradeA = String(a['KHỐI'] || '').trim();
        const gradeB = String(b['KHỐI'] || '').trim();
        const nA = parseInt(gradeA, 10);
        const nB = parseInt(gradeB, 10);
        if (!isNaN(nA) && !isNaN(nB) && nA !== nB) return nA - nB;
        if (!isNaN(nA) && isNaN(nB)) return -1;
        if (isNaN(nA) && !isNaN(nB)) return 1;
        if (gradeA !== gradeB) return gradeA.localeCompare(gradeB, 'vi');
        const nameA = String(a['HỌ TÊN HS'] || '').trim();
        const nameB = String(b['HỌ TÊN HS'] || '').trim();
        const lastA = nameA.split(/\s+/).filter(Boolean).pop() || '';
        const lastB = nameB.split(/\s+/).filter(Boolean).pop() || '';
        const cmpLast = lastA.localeCompare(lastB, 'vi');
        return cmpLast !== 0 ? cmpLast : nameA.localeCompare(nameB, 'vi');
      });
  }, [baseList, filterStatus, analysisMap]);

  if (!isOpen) return null;

  const getStudentKey = (s: Student, idx: number): number => (typeof s.rowIndex === 'number' ? s.rowIndex : -(idx + 1));

  const toggleOne = (id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allFilteredKeys = filteredList.map((s, i) => getStudentKey(s, i));
  const isAllFilteredSelected = allFilteredKeys.length > 0 && allFilteredKeys.every(id => selectedIds.has(id));

  const handleToggleSelectAll = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (isAllFilteredSelected) {
        allFilteredKeys.forEach(id => next.delete(id));
      } else {
        allFilteredKeys.forEach(id => next.add(id));
      }
      return next;
    });
  };

  const selectedStudentsToExport = students.filter((s, i) => selectedIds.has(getStudentKey(s, i)));

  const waitFrames = () =>
    new Promise<void>(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });

  const handleExportJpegs = async () => {
    if (selectedStudentsToExport.length === 0 || isExporting) return;
    setIsExporting(true);
    const dateStamp = `${String(today.getDate()).padStart(2, '0')}-${String(today.getMonth() + 1).padStart(
      2,
      '0'
    )}-${today.getFullYear()}`;
    let exportedCount = 0;

    try {
      for (let i = 0; i < selectedStudentsToExport.length; i++) {
        const student = selectedStudentsToExport[i];
        setExportProgress({
          current: i + 1,
          total: selectedStudentsToExport.length,
          name: student['HỌ TÊN HS']
        });
        setRenderingStudent(student);
        await waitFrames();

        if (!captureRef.current) continue;
        const canvas = await html2canvas(captureRef.current, {
          scale: 2.5,
          backgroundColor: '#ffffff',
          useCORS: true,
          logging: false
        });

        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
        if (blob) {
          const safeName = makeSafeFileName(student['HỌ TÊN HS']);
          const classSlug = student['TÊN LỚP'] ? `_${makeSafeFileName(String(student['TÊN LỚP']))}` : '';
          saveAs(blob, `HocPhi_${safeName}${classSlug}_${dateStamp}.jpg`);
          exportedCount++;
        }

        // Nghỉ ngắn giữa các file để trình duyệt tải đủ nhiều file không bị chặn
        if (i < selectedStudentsToExport.length - 1) {
          await new Promise(r => setTimeout(r, 320));
        }
      }

      onExportComplete?.(exportedCount);
      onClose();
    } catch (err) {
      console.error('Lỗi xuất JPEG học phí:', err);
    } finally {
      setRenderingStudent(null);
      setExportProgress(null);
      setIsExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-[160] flex items-center justify-center p-2.5 sm:p-4">
      <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl border border-blue-100 overflow-hidden animate-slideUp">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-gradient-to-r from-amber-50 to-orange-50 border-b border-amber-100 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 bg-amber-600 text-white rounded-xl flex items-center justify-center shadow-sm shrink-0">
              <ImageIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-lg font-black text-amber-950 uppercase leading-tight truncate">
                Xuất báo cáo JPEG Học phí
              </h3>
              <p className="text-[11px] font-semibold text-amber-800/80 truncate">
                Mỗi học sinh 1 file ảnh • Đủ Họ tên, Lớp, SĐT, Ngày bắt đầu, Lịch sử đóng
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-full text-gray-500 hover:bg-white hover:text-gray-800 cursor-pointer disabled:opacity-50 shrink-0"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Toggle Hiện / Ẩn nợ + bộ lọc */}
        <div className="px-4 sm:px-6 py-3 border-b border-gray-100 space-y-2.5 bg-white shrink-0">
          {/* Hàng 1: Nút gạt ngang Hiện / Ẩn nợ + Tìm kiếm */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 justify-between">
            <button
              type="button"
              onClick={() => setShowDebt(prev => !prev)}
              className={`min-h-[42px] px-3.5 rounded-xl border flex items-center justify-between sm:justify-start gap-3 transition-all cursor-pointer select-none ${
                showDebt
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
              role="switch"
              aria-checked={showDebt}
            >
              <div className="flex items-center gap-2 text-xs font-black">
                {showDebt ? <Eye className="w-4 h-4 text-rose-600" /> : <EyeOff className="w-4 h-4 text-slate-500" />}
                <span>{showDebt ? 'Đang HIỆN nợ phí trong ảnh' : 'Đang ẨN nợ phí trong ảnh'}</span>
              </div>
              <span
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${
                  showDebt ? 'bg-rose-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transform transition-transform mt-[2px] ${
                    showDebt ? 'translate-x-[22px]' : 'translate-x-[2px]'
                  }`}
                />
              </span>
            </button>

            <div className="relative flex-1 sm:max-w-xs">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Tìm tên, SĐT, lớp..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full min-h-[42px] pl-9 pr-8 bg-slate-50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-800 outline-none focus:ring-2 focus:ring-amber-500"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Hàng 2: Lọc theo nhóm + trạng thái + gồm HS thôi học */}
          <div className="flex flex-col md:flex-row md:items-center gap-2">
            <div className="flex items-center gap-2 bg-slate-50 border border-gray-200 rounded-xl px-3 min-h-[40px] shrink-0">
              <Filter className="w-3.5 h-3.5 text-blue-700 shrink-0" />
              <select
                value={filterGrade}
                onChange={e => setFilterGrade(e.target.value)}
                className="bg-transparent text-xs font-black text-blue-900 outline-none cursor-pointer flex-1"
              >
                <option value="">Tất cả nhóm</option>
                {activeGrades.map(g => (
                  <option key={g} value={g}>
                    {g.startsWith('Nhóm') ? g : `Nhóm ${g}`}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 md:pb-0">
              {([
                { key: 'all', label: `Tất cả (${statusCounts.all})`, activeCls: 'bg-blue-700 text-white' },
                { key: 'debt', label: `Còn nợ (${statusCounts.debt})`, activeCls: 'bg-rose-600 text-white' },
                { key: 'paid', label: `Đã đóng đủ (${statusCounts.paid})`, activeCls: 'bg-emerald-600 text-white' },
                { key: 'has_history', label: `Có lịch sử (${statusCounts.hasHistory})`, activeCls: 'bg-amber-600 text-white' }
              ] as const).map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setFilterStatus(opt.key)}
                  className={`min-h-[36px] px-3 rounded-xl text-[11px] font-black whitespace-nowrap transition-all cursor-pointer shrink-0 border ${
                    filterStatus === opt.key
                      ? `${opt.activeCls} border-transparent shadow-xs`
                      : 'bg-white text-gray-600 border-gray-200 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <label className="flex items-center gap-1.5 text-[11px] font-bold text-gray-600 cursor-pointer select-none md:ml-auto whitespace-nowrap">
              <input
                type="checkbox"
                checked={includeDroppedOut}
                onChange={e => setIncludeDroppedOut(e.target.checked)}
                className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500"
              />
              <span>Gồm thôi học</span>
            </label>
          </div>

          {/* Hàng 3: Chọn tất cả & đếm */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleToggleSelectAll}
                className="min-h-[36px] px-3 bg-slate-100 hover:bg-slate-200 text-gray-800 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                {isAllFilteredSelected ? (
                  <>
                    <CheckSquare className="w-4 h-4 text-amber-600" />
                    <span>Bỏ chọn tất cả</span>
                  </>
                ) : (
                  <>
                    <Square className="w-4 h-4 text-gray-400" />
                    <span>Chọn tất cả ({filteredList.length})</span>
                  </>
                )}
              </button>

              {selectedStudentsToExport.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-xs font-bold text-gray-500 hover:text-gray-800 underline px-1 cursor-pointer"
                >
                  Bỏ chọn hết
                </button>
              )}
            </div>

            <div className="text-xs font-black text-amber-900 bg-amber-100/80 border border-amber-200 px-3 py-1 rounded-xl flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" />
              Đã chọn: {selectedStudentsToExport.length} học sinh
            </div>
          </div>
        </div>

        {/* Nội dung chính: danh sách stick chọn + xem trước */}
        <div className="flex-1 overflow-y-auto bg-slate-50/70 p-3 sm:p-4">
          {previewStudent ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewStudent(null)}
                  className="min-h-[38px] px-3 bg-white border border-gray-200 rounded-xl text-xs font-black text-gray-700 hover:bg-gray-100 cursor-pointer"
                >
                  ← Quay lại danh sách
                </button>
                <span className="text-[11px] font-bold text-gray-500">
                  Xem trước mẫu JPEG ({showDebt ? 'Có hiện nợ' : 'Đã ẩn nợ'})
                </span>
              </div>
              <div className="overflow-x-auto pb-2 flex justify-center">
                <div className="origin-top scale-[0.48] sm:scale-[0.72] md:scale-[0.88] lg:scale-95 -mb-[260px] sm:-mb-[120px] md:-mb-[50px] lg:-mb-[20px]">
                  <TuitionReceiptCard student={previewStudent} showDebt={showDebt} today={today} />
                </div>
              </div>
            </div>
          ) : filteredList.length === 0 ? (
            <div className="py-12 text-center text-gray-400">
              <AlertCircle className="w-9 h-9 mx-auto mb-2 text-gray-300" />
              <p className="text-sm font-black text-gray-600 uppercase">Không có học sinh phù hợp</p>
              <p className="text-xs mt-1">Thử đổi bộ lọc nhóm hoặc trạng thái học phí</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {filteredList.map((student, idx) => {
                const key = getStudentKey(student, idx);
                const checked = selectedIds.has(key);
                const info = analysisMap.get(student)!;
                const isDebt = info.unpaidCount > 0;
                const groupLabel = String(student['KHỐI'] || '').startsWith('Nhóm')
                  ? student['KHỐI']
                  : `Nhóm ${student['KHỐI']}`;

                return (
                  <div
                    key={key}
                    onClick={() => toggleOne(key)}
                    className={`rounded-2xl border p-3 flex items-start gap-2.5 cursor-pointer transition-all select-none ${
                      checked
                        ? 'bg-amber-50/70 border-amber-400 ring-1 ring-amber-200'
                        : 'bg-white border-gray-200 hover:border-amber-200'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {}}
                      className="w-5 h-5 mt-0.5 rounded text-amber-600 focus:ring-amber-500 pointer-events-none shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-black text-xs sm:text-sm text-gray-900 truncate">
                            {student['HỌ TÊN HS']}
                          </div>
                          <div className="text-[10px] sm:text-[11px] font-semibold text-gray-500 mt-0.5 truncate">
                            {groupLabel}
                            {student['TÊN LỚP'] ? ` • Lớp ${student['TÊN LỚP']}` : ''}
                            {student['SỐ ĐIỆN THOẠI 1'] ? ` • ${student['SỐ ĐIỆN THOẠI 1']}` : ''}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 px-2 py-0.5 rounded-lg text-[10px] font-black border ${
                            isDebt
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          {isDebt ? `Nợ ${info.unpaidCount}` : 'Đủ ✓'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-1.5">
                        <span className="text-[10px] text-gray-400 font-semibold truncate">
                          BĐ: {formatDateVN(student['NGÀY BẮT ĐẦU'])} • Đã đóng: {info.allTags.length} mục
                        </span>
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setPreviewStudent(student);
                          }}
                          className="text-[10px] font-black text-blue-700 hover:underline shrink-0 cursor-pointer"
                        >
                          Xem trước
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer hành động */}
        <div className="px-4 sm:px-6 py-3 bg-white border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          <div className="text-xs font-bold text-gray-600 flex items-center gap-2 min-w-0">
            {isExporting && exportProgress ? (
              <>
                <Loader2 className="w-4 h-4 text-amber-600 animate-spin shrink-0" />
                <span className="truncate">
                  Đang xuất {exportProgress.current}/{exportProgress.total}:{' '}
                  <strong className="text-gray-900">{exportProgress.name}</strong>
                </span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="truncate">
                  {selectedStudentsToExport.length > 0
                    ? `Sẽ tải ${selectedStudentsToExport.length} file JPEG (${showDebt ? 'hiện nợ' : 'ẩn nợ'})`
                    : 'Hãy tích chọn ít nhất 1 học sinh để xuất ảnh'}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isExporting}
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl border border-gray-200 text-gray-600 text-xs font-black hover:bg-gray-100 cursor-pointer disabled:opacity-50"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={selectedStudentsToExport.length === 0 || isExporting}
              onClick={handleExportJpegs}
              className={`flex-1 sm:flex-none min-h-[42px] px-5 rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-md transition-all ${
                selectedStudentsToExport.length > 0 && !isExporting
                  ? 'bg-amber-600 hover:bg-amber-700 text-white cursor-pointer active:scale-95'
                  : 'bg-gray-100 text-gray-400 cursor-not-allowed'
              }`}
            >
              {isExporting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang xuất...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Xuất {selectedStudentsToExport.length || ''} file JPEG</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Vùng render ẩn để chụp html2canvas chuẩn kích thước 720px */}
      {renderingStudent && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-9999px',
            top: 0,
            pointerEvents: 'none',
            zIndex: -1
          }}
        >
          <div ref={captureRef}>
            <TuitionReceiptCard student={renderingStudent} showDebt={showDebt} today={today} />
          </div>
        </div>
      )}
    </div>
  );
};

export default TuitionJpegExportModal;
