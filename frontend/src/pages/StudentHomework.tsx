import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import HomeworkImage from '../components/HomeworkImage';
import HomeworkLightbox from '../components/HomeworkLightbox';
import type { HomeworkImage as HomeworkImageData, HomeworkSubmission } from '../services/homework-api';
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
  const [lightbox, setLightbox] = useState<{ title: string; images: HomeworkImageData[]; index: number } | null>(null);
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

  const originalImages = current?.images.filter((image) => image.kind === 'original') || [];
  const gradedImages = current?.images.filter((image) => image.kind === 'graded') || [];
  const groups = [
    { title: '原图', images: originalImages },
    ...(gradedImages.length > 0
      ? [{ title: current?.needsRegrade ? '上次批改' : '批改图', images: gradedImages }]
      : []),
  ];

  async function addFiles(files: FileList | null) {
    if (!files || !token) return;
    const remaining = 12 - originalImages.length - pending.length;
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
                {current.status === 'pending'
                  ? '等待老师批改'
                  : current.needsRegrade
                    ? `待重新批改 · 新增 ${current.newOriginalCount} 页 · 上次批改图 ${current.gradedCount} 张`
                    : `已批改 · 原图 ${current.originalCount} 张 · 批改图 ${current.gradedCount} 张`}
                <span> · {formatRemaining(current.remainingMs)}</span>
              </p>
            </div>
            <span className={`homework-status ${current.needsRegrade ? 'needs-regrade' : current.status}`}>
              {current.status === 'pending' ? '待批改' : current.needsRegrade ? '待重新批改' : '已批改'}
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
                    {(current.status === 'pending' ||
                      (image.kind === 'original' &&
                        current.gradedAt !== null &&
                        new Date(image.createdAt).getTime() > new Date(current.gradedAt).getTime())) && (
                      <button type="button" className="homework-delete" onClick={(event) => { event.stopPropagation(); void removeImage(image.id); }}>
                        删除
                      </button>
                    )}
                  </figure>
                ))}
              </div>
            </div>
          ))}
        </section>
      ) : (
        <div className="homework-empty">
          <strong>这一天还没有作业</strong>
          <span>拍照或从相册选择，开始提交。</span>
        </div>
      )}

      {!loading && (
        <section className="homework-upload">
          {current?.status === 'graded' && (
            <p className="homework-append-hint">
              {current.needsRegrade ? '已追加新页，等待老师重新批改。' : '发现漏交？可以继续追加新页，老师会重新批改。'}
            </p>
          )}
          <div className="homework-upload-actions">
            <button type="button" onClick={() => cameraRef.current?.click()}>拍照</button>
            <button type="button" onClick={() => galleryRef.current?.click()}>从相册选择</button>
            <span>{originalImages.length}/12 张原图</span>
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
