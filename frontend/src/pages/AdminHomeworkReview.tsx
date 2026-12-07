import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import HomeworkImage from '../components/HomeworkImage';
import HomeworkLightbox from '../components/HomeworkLightbox';
import type { AdminHomeworkList, HomeworkImage as HomeworkImageData, HomeworkSubmission } from '../services/homework-api';
import { getAdminHomework, gradeHomework, listAdminHomework } from '../services/homework-api';
import { compressHomeworkImage, formatRemaining, recentHomeworkDates } from '../utils/homework-image';
import './Homework.css';

interface StudentOption { id: number; studentId: string; name: string }
interface GradeFile { file: File; preview: string }

export default function AdminHomeworkReview() {
  const { token } = useAuth();
  const [data, setData] = useState<AdminHomeworkList | null>(null);
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [filters, setFilters] = useState({ date: '', studentId: '', status: '' });
  const [selected, setSelected] = useState<HomeworkSubmission | null>(null);
  const [gradeFiles, setGradeFiles] = useState<GradeFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [grading, setGrading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [lightbox, setLightbox] = useState<{ title: string; images: HomeworkImageData[]; index: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dates = useMemo(() => recentHomeworkDates(), []);
  const groups = selected
    ? [
        { title: '原图', images: selected.images.filter((image) => image.kind === 'original') },
        ...(selected.gradedCount > 0
          ? [{ title: selected.needsRegrade ? '上次批改' : '批改图', images: selected.images.filter((image) => image.kind === 'graded') }]
          : []),
      ]
    : [];

  async function load() {
    if (!token) return;
    setLoading(true);
    try {
      const result = await listAdminHomework(token, {
        date: filters.date || undefined,
        studentId: filters.studentId ? Number(filters.studentId) : undefined,
        status: filters.status || undefined,
        limit: 50,
      });
      setData(result);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '作业列表加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [token, filters.date, filters.studentId, filters.status]);

  useEffect(() => {
    if (!token) return;
    fetch('/api/students?limit=100', { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => res.json())
      .then((body) => setStudents(body.students || []))
      .catch(() => setStudents([]));
  }, [token]);

  useEffect(() => {
    return () => gradeFiles.forEach((item) => URL.revokeObjectURL(item.preview));
  }, [gradeFiles]);

  async function openSubmission(id: number) {
    if (!token) return;
    try {
      setSelected(await getAdminHomework(token, id));
      gradeFiles.forEach((item) => URL.revokeObjectURL(item.preview));
      setGradeFiles([]);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '作业详情加载失败');
    }
  }

  async function addGradeFiles(files: FileList | null) {
    if (!files) return;
    setError('');
    const next: GradeFile[] = [];
    for (const file of Array.from(files).slice(0, 12)) {
      try {
        const compressed = await compressHomeworkImage(file);
        next.push({ file: compressed, preview: URL.createObjectURL(compressed) });
      } catch (err) {
        setError(err instanceof Error ? err.message : '图片处理失败');
      }
    }
    setGradeFiles((prev) => [...prev, ...next]);
  }

  async function submitGrade() {
    if (!token || !selected || gradeFiles.length === 0) return;
    if (!window.confirm('确认回传批改图？只会替换批改图，原图会继续保留到 7 天到期。')) return;
    setGrading(true);
    setProgress(0);
    try {
      const updated = await gradeHomework(token, selected.id, selected.contentVersion, gradeFiles.map((item) => item.file), setProgress);
      gradeFiles.forEach((item) => URL.revokeObjectURL(item.preview));
      setGradeFiles([]);
      setSelected(updated);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '批改图回传失败');
    } finally {
      setGrading(false);
    }
  }

  return (
    <div className="homework-page admin-homework">
      <header className="homework-header">
        <div>
          <h1>作业批改</h1>
          <p>逐张下载原图，本地批改后整组回传。图片保留 7 天。</p>
        </div>
        <span className="homework-retention">无 ZIP 打包</span>
      </header>
      {error && <div className="homework-error">{error}</div>}
      <section className="homework-summary">
        <div><strong>{data?.summary.pending ?? 0}</strong><span>待批改</span></div>
        <div><strong>{data?.summary.needsRegrade ?? 0}</strong><span>待重新批改</span></div>
        <div className={data?.summary.nearExpiry ? 'warning' : ''}><strong>{data?.summary.nearExpiry ?? 0}</strong><span>48 小时内到期</span></div>
        <div><strong>{data?.total ?? 0}</strong><span>未过期作业</span></div>
      </section>
      <section className="homework-filters">
        <select value={filters.date} onChange={(event) => setFilters({ ...filters, date: event.target.value })}>
          <option value="">全部日期</option>
          {dates.map((date) => <option key={date} value={date}>{date}</option>)}
        </select>
        <select value={filters.studentId} onChange={(event) => setFilters({ ...filters, studentId: event.target.value })}>
          <option value="">全部学生</option>
          {students.map((student) => <option key={student.id} value={student.id}>{student.studentId} {student.name}</option>)}
        </select>
        <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}>
          <option value="">全部状态</option>
          <option value="pending">待批改</option>
          <option value="needs_regrade">待重新批改</option>
          <option value="graded">已批改</option>
        </select>
      </section>
      <section className="homework-list">
        {loading ? <div className="homework-empty">正在加载…</div> : !data || data.items.length === 0 ? (
          <div className="homework-empty">没有符合条件的作业</div>
        ) : data.items.map((item) => (
          <button key={item.id} type="button" className={`homework-row ${item.needsRegrade ? 'needs-regrade' : item.status}`} onClick={() => void openSubmission(item.id)}>
            <div>
              <strong>{item.student?.name} · {item.student?.studentNo}</strong>
              <span>
                {item.homeworkDate} · 原图 {item.originalCount} 张 · 批改图 {item.gradedCount} 张
                {item.needsRegrade ? ` · 新增 ${item.newOriginalCount} 页` : ''} · {formatRemaining(item.remainingMs)}
              </span>
            </div>
            <div>
              {(item.status === 'pending' || item.needsRegrade) && item.remainingMs < 48 * 3600_000 && <em>即将到期</em>}
              <span className={`homework-status ${item.needsRegrade ? 'needs-regrade' : item.status}`}>
                {item.status === 'pending' ? '待批改' : item.needsRegrade ? '待重新批改' : '已批改'}
              </span>
            </div>
          </button>
        ))}
      </section>
      {selected && (
        <section className="homework-detail">
          <div className="homework-card-head">
            <div>
              <h2>{selected.student?.name} · {selected.homeworkDate}</h2>
              <p>
                {selected.student?.studentNo} · 提交 {new Date(selected.submittedAt).toLocaleString()} · 原图 {selected.originalCount} 张 · 批改图 {selected.gradedCount} 张
                {selected.needsRegrade ? ` · 新增 ${selected.newOriginalCount} 页` : ''} · {formatRemaining(selected.remainingMs)}
              </p>
            </div>
            <span className={`homework-status ${selected.needsRegrade ? 'needs-regrade' : selected.status}`}>
              {selected.status === 'pending' ? '待批改' : selected.needsRegrade ? '待重新批改' : '已批改'}
            </span>
          </div>
          {groups.map((group) => (
            <div key={group.title} className="homework-group">
              <h3>{group.title}<span>{group.images.length} 张</span></h3>
              <div className="homework-image-grid">
                {group.images.map((image, index) => (
                  <figure
                    key={image.id}
                    className="homework-image-item"
                    onClick={() => setLightbox({ title: group.title, images: group.images, index })}
                  >
                    <HomeworkImage token={token || ''} imageId={image.id} alt={`${group.title}第 ${image.sortOrder} 页`} />
                    <figcaption>第 {image.sortOrder} 页</figcaption>
                  </figure>
                ))}
              </div>
            </div>
          ))}
          <div className="homework-grade">
            <div className="homework-grade-head">
              <div>
                <strong>{selected.status === 'pending' ? '回传批改图' : selected.needsRegrade ? '重新批改新增页' : '重新上传批改图'}</strong>
                <span>只替换批改图，原图保留到 7 天到期；到期时间不变。</span>
              </div>
              <button type="button" onClick={() => fileRef.current?.click()}>选择批改图</button>
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(event) => { void addGradeFiles(event.target.files); event.target.value = ''; }} />
            </div>
            {gradeFiles.length > 0 && (
              <div className="homework-pending-grid">
                {gradeFiles.map((item, index) => (
                  <div key={item.preview} className="homework-pending-item">
                    <img src={item.preview} alt={`批改图第 ${index + 1} 张`} />
                    <button type="button" onClick={() => setGradeFiles((prev) => prev.filter((_, i) => i !== index))}>移除</button>
                  </div>
                ))}
              </div>
            )}
            <button type="button" className="homework-submit" disabled={grading || gradeFiles.length === 0} onClick={() => void submitGrade()}>
              {grading ? `上传中 ${progress}%` : `确认回传 ${gradeFiles.length || ''} 张批改图`}
            </button>
          </div>
        </section>
      )}

      {lightbox && token && (
        <HomeworkLightbox
          token={token}
          title={lightbox.title}
          images={lightbox.images}
          initialIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
