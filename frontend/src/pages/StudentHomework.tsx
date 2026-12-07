import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import HomeworkImage from '../components/HomeworkImage';
import type { HomeworkSubmission } from '../services/homework-api';
import { deleteHomeworkImage, listStudentHomework, uploadStudentHomework } from '../services/homework-api';
import { compressHomeworkImage, formatRemaining, recentHomeworkDates } from '../utils/homework-image';
import './Homework.css';

interface PendingFile {
  file: File;
  preview: string;
}

export default function StudentHomework() {
  const { token, user } = useAuth();
  const [items, setItems] = useState<HomeworkSubmission[]>([]);
  const [selectedDate, setSelectedDate] = useState(recentHomeworkDates()[0]);
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const dates = useMemo(() => recentHomeworkDates(), []);

  const current = items.find((item) => item.homeworkDate === selectedDate) || null;

  async function refresh() {
    if (!token) return;
    setLoading(true);
    try {
      setItems(await listStudentHomework(token));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '作业加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, [token]);

  useEffect(() => {
    return () => pending.forEach((item) => URL.revokeObjectURL(item.preview));
  }, [pending]);

  if (user?.role === 'admin') return <Navigate to="/homework/review" replace />;

  async function addFiles(files: FileList | null) {
    if (!files || !token) return;
    const remaining = 12 - (current?.images.length || 0) - pending.length;
    if (remaining <= 0) {
      setError('每个作业包最多 12 张图片');
      return;
    }
    setError('');
    const accepted = Array.from(files).slice(0, remaining);
    const next: PendingFile[] = [];
    for (const file of accepted) {
      try {
        const compressed = await compressHomeworkImage(file);
        next.push({ file: compressed, preview: URL.createObjectURL(compressed) });
      } catch (err) {
        setError(err instanceof Error ? err.message : '图片处理失败');
      }
    }
    setPending((prev) => [...prev, ...next]);
  }

  function removePending(index: number) {
    setPending((prev) => {
      URL.revokeObjectURL(prev[index].preview);
      return prev.filter((_, i) => i !== index);
    });
  }

  async function submit() {
    if (!token || pending.length === 0) return;
    setUploading(true);
    setProgress(0);
    setError('');
    try {
      await uploadStudentHomework(token, selectedDate, pending.map((item) => item.file), setProgress);
      pending.forEach((item) => URL.revokeObjectURL(item.preview));
      setPending([]);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '作业上传失败');
    } finally {
      setUploading(false);
    }
  }

  async function removeImage(imageId: number) {
    if (!token || !current || !window.confirm('确定删除这张图片吗？')) return;
    try {
      await deleteHomeworkImage(token, current.id, imageId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    }
  }

  return (
    <div className="homework-page">
      <header className="homework-header">
        <div>
          <h1>我的作业</h1>
          <p>每天一个作业包，图片只保留 7 天。</p>
        </div>
        <span className="homework-retention">7 天私有保存</span>
      </header>
      {error && <div className="homework-error">{error}</div>}
      <section className="homework-date-strip" aria-label="选择作业日期">
        {dates.map((date) => (
          <button
            key={date}
            type="button"
            className={date === selectedDate ? 'active' : ''}
            onClick={() => setSelectedDate(date)}
          >
            <strong>{date.slice(5).replace('-', '/')}</strong>
            <span>{date === dates[0] ? '今天' : '作业'}</span>
          </button>
        ))}
      </section>
      {loading ? (
        <div className="homework-empty">正在加载…</div>
      ) : current ? (
        <section className="homework-card">
          <div className="homework-card-head">
            <div>
              <h2>{current.homeworkDate} 作业</h2>
              <p>
                {current.status === 'pending' ? '等待老师批改' : '已批改，可查看批改图'}
                <span> · {formatRemaining(current.remainingMs)}</span>
              </p>
            </div>
            <span className={`homework-status ${current.status}`}>
              {current.status === 'pending' ? '待批改' : '已批改'}
            </span>
          </div>
          <div className="homework-image-grid">
            {current.images.map((image) => (
              <figure key={image.id} className="homework-image-item">
                <HomeworkImage token={token || ''} imageId={image.id} alt={`作业第 ${image.sortOrder} 页`} />
                <figcaption>第 {image.sortOrder} 页</figcaption>
                {current.status === 'pending' && (
                  <button type="button" className="homework-delete" onClick={() => void removeImage(image.id)}>
                    删除
                  </button>
                )}
              </figure>
            ))}
          </div>
        </section>
      ) : (
        <div className="homework-empty">
          <strong>这一天还没有作业</strong>
          <span>拍照或从相册选择，开始提交。</span>
        </div>
      )}

      {(!current || current.status === 'pending') && (
        <section className="homework-upload">
          <div className="homework-upload-actions">
            <button type="button" onClick={() => cameraRef.current?.click()}>拍照</button>
            <button type="button" onClick={() => galleryRef.current?.click()}>从相册选择</button>
            <span>{current?.images.length || 0}/12 张</span>
          </div>
          <input ref={cameraRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden onChange={(event) => { void addFiles(event.target.files); event.target.value = ''; }} />
          <input ref={galleryRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(event) => { void addFiles(event.target.files); event.target.value = ''; }} />
          {pending.length > 0 && (
            <div className="homework-pending-grid">
              {pending.map((item, index) => (
                <div key={item.preview} className="homework-pending-item">
                  <img src={item.preview} alt={`待上传第 ${index + 1} 张`} />
                  <button type="button" onClick={() => removePending(index)}>移除</button>
                </div>
              ))}
            </div>
          )}
          <button type="button" className="homework-submit" disabled={uploading || pending.length === 0} onClick={() => void submit()}>
            {uploading ? `上传中 ${progress}%` : `提交 ${pending.length || ''} 张照片`}
          </button>
        </section>
      )}
    </div>
  );
}
