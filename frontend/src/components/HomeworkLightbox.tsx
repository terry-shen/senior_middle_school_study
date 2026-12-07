import { useEffect, useState } from 'react';
import HomeworkImage from './HomeworkImage';
import { downloadHomeworkImage } from '../services/homework-api';
import type { HomeworkImage as HomeworkImageType } from '../services/homework-api';

interface Props {
  token: string;
  title: string;
  images: HomeworkImageType[];
  initialIndex: number;
  onClose: () => void;
}

export default function HomeworkLightbox({ token, title, images, initialIndex, onClose }: Props) {
  const [index, setIndex] = useState(initialIndex);
  const [saving, setSaving] = useState(false);
  const current = images[index];

  useEffect(() => setIndex(initialIndex), [initialIndex]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft') setIndex((value) => Math.max(0, value - 1));
      if (event.key === 'ArrowRight') setIndex((value) => Math.min(images.length - 1, value + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [images.length, onClose]);

  async function saveCurrent() {
    if (!current) return;
    setSaving(true);
    try {
      const { blob, filename } = await downloadHomeworkImage(token, current.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
    } finally {
      setSaving(false);
    }
  }

  if (!current) return null;

  return (
    <div className="homework-lightbox" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="homework-lightbox-panel" onClick={(event) => event.stopPropagation()}>
        <div className="homework-lightbox-head">
          <strong>{title} · 第 {index + 1}/{images.length} 页</strong>
          <button type="button" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <div className="homework-lightbox-body">
          <button type="button" className="homework-lightbox-nav" disabled={index === 0} onClick={() => setIndex(index - 1)}>‹</button>
          <HomeworkImage token={token} imageId={current.id} alt={`${title}第 ${current.sortOrder} 页`} />
          <button type="button" className="homework-lightbox-nav" disabled={index === images.length - 1} onClick={() => setIndex(index + 1)}>›</button>
        </div>
        <div className="homework-lightbox-foot">
          <span>{title} · 第 {current.sortOrder} 页</span>
          <button type="button" disabled={saving} onClick={() => void saveCurrent()}>{saving ? '保存中…' : '保存这张'}</button>
        </div>
      </div>
    </div>
  );
}
